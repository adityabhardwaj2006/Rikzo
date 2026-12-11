const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { makeDrivers } = require("../../src/synthetic");
const { createCoordinateSnapper } = require("../../src/routing/coordinate-snapper");
const { buildRoadGraph } = require("../../src/routing/osm-import");
const { createGraphEta } = require("../../src/routing/graph-eta");
const { SimulationRunService, generatePopulation, normalizeConfig } =
  require("../services/simulationRunService");
const { createSimulatedDrivers, createSimulatedRiders } =
  require("../services/simulationService");
const { formSourceAnchoredGroup } = require("../services/engineService");
const { distanceKm } = require("../utilities/coordinates");
const { formGroup, groupCompatible } = require("../../src/grouping");
const { createSimulatorConfig } = require("../../src/simulator-config");

const graphPath = path.resolve(__dirname, "../../data/osm/delhi-bounded.osm.gz");
const { graph } = buildRoadGraph(graphPath);
const graphEtaProvider = createGraphEta(graph, { maxDistanceKm: 1 });
const center = { lat: 28.6139, lng: 77.209 };

test("simulation adapters preserve generated driver fields, statuses, and snapped locations", () => {
  const config = normalizeConfig({
    userLocation: center,
    driverCount: 10,
    passengerCount: 0,
    radiusKm: 3,
    seed: 2
  });
  const generated = generatePopulation("sim_test", config, graphEtaProvider, 0);
  const sourceDrivers = makeDrivers({
    n: config.driverCount,
    seed: config.seed,
    center,
    radiusKm: config.radiusKm
  });
  const snapper = createCoordinateSnapper(graph, { maxDistanceKm: 1 });

  assert.ok(!generated.failure);
  assert.equal(generated.drivers.length, config.driverCount);
  assert.ok(sourceDrivers.some(driver => driver.status === "offline"));
  generated.drivers.forEach((driver, index) => {
    assert.equal(driver.status, sourceDrivers[index].status);
    assert.ok(["available", "offline", "on_trip"].includes(driver.status));
    assert.ok(Number.isInteger(driver.capacity) && driver.capacity >= 1);
    assert.ok(Number.isFinite(driver.headingDeg));
    assert.ok(Number.isFinite(driver.speedKmh));
    assert.ok(distanceKm(center, driver.location) <= config.radiusKm);
    const snapped = snapper.snap(driver.location);
    assert.ok(snapped.found);
    assert.deepEqual(driver.location, snapped.snappedLocation);
  });
});

test("simulation rejects passenger journeys without a Dijkstra road route", async () => {
  const unreachableProvider = {
    graph,
    estimate: () => ({ found: false })
  };
  const service = new SimulationRunService({ graphEtaProvider: unreachableProvider });

  await assert.rejects(
    service.start({
      userLocation: center,
      driverCount: 0,
      passengerCount: 1,
      radiusKm: 3,
      seed: 0
    }),
    error => error.statusCode === 422 &&
      error.message.includes("valid Dijkstra road routes")
  );
});

test("simulation rejects a population that cannot be snapped to accessible OSM nodes", async () => {
  const emptyGraphProvider = {
    graph: {
      getAllNodes: () => [],
      getAllEdges: () => []
    },
    estimate: () => ({ found: false })
  };
  const service = new SimulationRunService({ graphEtaProvider: emptyGraphProvider });

  await assert.rejects(
    service.start({
      userLocation: center,
      driverCount: 1,
      passengerCount: 0,
      radiusKm: 3,
      seed: 1
    }),
    error => error.statusCode === 422 &&
      error.message.includes("no accessible road nodes")
  );
});

test("simulation rejects assignments without complete Dijkstra road routes", async () => {
  const routeFailureProvider = {
    graph,
    estimate(from, to, options) {
      if (options?.includeRoute && !("id" in from)) return { found: false };
      return graphEtaProvider.estimate(from, to, options);
    }
  };
  const service = new SimulationRunService({ graphEtaProvider: routeFailureProvider });

  await assert.rejects(
    service.start({
      userLocation: center,
      driverCount: 8,
      passengerCount: 10,
      radiusKm: 3,
      seed: 42
    }),
    error => error.statusCode === 422 &&
      error.message.includes("No valid Dijkstra road routes")
  );
});

test("shared request simulation creates nearby compatible riders and drivers", () => {
  const source = {
    _id: "507f1f77bcf86cd799439011",
    pickup: center,
    dropoff: { lat: 28.595, lng: 77.225 },
    passengers: 1,
    share: true
  };
  const riderCounts = new Set();

  for (let seed = 0; seed < 100; seed++) {
    const requestedAt = 1000;
    const riders = createSimulatedRiders(source, seed, requestedAt);
    riderCounts.add(riders.length);
    assert.ok(riders.length >= 5 && riders.length <= 8);

    const sourceRider = {
      ...source,
      id: "source",
      requestedAt
    };
    const pool = [
      sourceRider,
      ...riders.map((rider, index) => ({
        ...rider,
        id: `simulated-${index}`,
        requestedAt
      }))
    ];
    assert.ok(riders.every(rider => groupCompatible([sourceRider, {
      ...rider,
      id: "simulated",
      requestedAt
    }])));
    const group = formGroup(pool, requestedAt, createSimulatorConfig());
    assert.ok(group);

    const driverLocations = createSimulatedDrivers(source, seed);
    assert.ok(driverLocations.length >= 3 && driverLocations.length <= 4);
    const distances = driverLocations.map(location => distanceKm(source.pickup, location));
    assert.ok(distances.slice(0, 2).every(distance => distance >= 0.2 && distance <= 0.9));
    assert.ok(distances.slice(2).every(distance => distance >= 1.25 && distance <= 3.5));
  }

  assert.deepEqual([...riderCounts].sort(), [5, 6, 7, 8]);
  assert.deepEqual(createSimulatedRiders({ ...source, share: false }, 42, 1000), []);
});

test("source-anchored matching always includes the initiating rider", () => {
  const source = {
    _id: "507f1f77bcf86cd799439011",
    pickup: center,
    dropoff: { lat: 28.595, lng: 77.225 },
    passengers: 1,
    share: true,
    createdAt: new Date(1000),
    simulationSeededAt: new Date(1000)
  };
  const riders = createSimulatedRiders(source, 42, 1000);
  const requests = [
    source,
    ...riders.map((rider, index) => ({
      ...rider,
      _id: `507f1f77bcf86cd7994390${String(index).padStart(2, "0")}`,
      simulationSourceRequest: source._id
    }))
  ];

  const group = formSourceAnchoredGroup(
    source,
    requests,
    1000,
    { ...createSimulatorConfig(), minGroupPassengers: 4 }
  );

  assert.ok(group);
  assert.ok(group.some(rider => rider.id === String(source._id)));
  assert.ok(group.every(rider =>
    rider.id === String(source._id) ||
    requests.some(request =>
      String(request._id) === rider.id &&
      String(request.simulationSourceRequest) === String(source._id)
    )
  ));
});
