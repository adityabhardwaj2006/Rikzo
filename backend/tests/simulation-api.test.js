const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const path = require("node:path");
const request = require("supertest");
const { buildRoadGraph } = require("../../src/routing/osm-import");
const { createGraphEta } = require("../../src/routing/graph-eta");
const { createCoordinateSnapper } = require("../../src/routing/coordinate-snapper");
const { createApp } = require("../app");
const { SimulationRunService } = require("../services/simulationRunService");
const { distanceKm } = require("../utilities/coordinates");

const graphPath = path.resolve(__dirname, "../../data/osm/delhi-bounded.osm.gz");
const { graph } = buildRoadGraph(graphPath);
const graphEtaProvider = createGraphEta(graph, { maxDistanceKm: 1 });
const userLocation = { lat: 28.6139, lng: 77.209 };
const body = {
  userLocation,
  driverCount: 10,
  passengerCount: 15,
  radiusKm: 3,
  seed: 42
};

function createSimulationApp(options = {}) {
  const service = new SimulationRunService({
    graphEtaProvider,
    ...options
  });
  return { app: createApp({ simulationRunService: service }), service };
}

test("start creates isolated snapped entities, assignments, and Dijkstra road routes", async () => {
  const { app } = createSimulationApp();
  const response = await request(app).post("/api/simulation/start").send(body);

  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.match(response.body.simulationId, /^sim_/);
  assert.equal(response.body.drivers.length, body.driverCount);
  assert.equal(response.body.passengers.length, body.passengerCount);
  assert.ok(response.body.assignments.length > 1);
  assert.equal(response.body.routes.length, response.body.assignments.length);
  assert.ok(response.body.createdAt);
  assert.ok(response.body.updatedAt);
  assert.ok(response.body.expiresAt);
  assert.equal(mongoose.connection.readyState, 0);

  const snapper = createCoordinateSnapper(graph, { maxDistanceKm: 1 });
  for (const driver of response.body.drivers) {
    assert.ok(["available", "offline", "on_trip"].includes(driver.status));
    assert.ok(Number.isInteger(driver.capacity) && driver.capacity >= 1);
    assert.ok(Number.isFinite(driver.headingDeg));
    assert.ok(Number.isFinite(driver.speedKmh));
    assert.ok(driver.lastHeartbeatAt);
    assert.ok(distanceKm(userLocation, driver.location) <= body.radiusKm);
    const snapped = snapper.snap(driver.location);
    assert.ok(snapped.found);
    assert.deepEqual(driver.location, snapped.snappedLocation);
  }
  for (const passenger of response.body.passengers) {
    assert.ok([1, 2].includes(passenger.passengerCount));
    assert.ok(typeof passenger.sharePreference === "boolean");
    for (const location of [passenger.pickup, passenger.destination]) {
      assert.ok(distanceKm(userLocation, location) <= body.radiusKm);
      const snapped = snapper.snap(location);
      assert.ok(snapped.found);
      assert.deepEqual(location, snapped.snappedLocation);
    }
  }

  const routeNodes = new Set(graph.getAllNodes().map(node => `${node.lat},${node.lng}`));
  for (const route of response.body.routes) {
    assert.ok(route.coordinates.length > 1);
    assert.ok(route.coordinates.every(point => routeNodes.has(`${point.lat},${point.lng}`)));
    assert.ok(route.distanceKm > 0);
    assert.ok(route.etaSec > 0);
    const assignment = response.body.assignments.find(item => item.routeId === route.id);
    assert.ok(assignment);
    assert.equal(assignment.driverId, route.driverId);
    assert.equal(assignment.etaSec, route.etaSec);
  }
});

test("start generates complete road routes in central, western, and northern Delhi", async () => {
  const { app } = createSimulationApp();
  const locations = [
    { name: "Connaught Place", userLocation: { lat: 28.6317695, lng: 77.2193804 } },
    { name: "Mandi House", userLocation: { lat: 28.6256122, lng: 77.2341966 } },
    { name: "Mohan Garden", userLocation: { lat: 28.6296564, lng: 77.0380083 } },
    { name: "northern graph edge", userLocation: { lat: 28.85, lng: 77.15 } }
  ];
  const roadCoordinates = new Set(
    graph.getAllNodes().map(node => `${node.lat},${node.lng}`)
  );

  for (const { name, userLocation: location } of locations) {
    const response = await request(app)
      .post("/api/simulation/start")
      .send({ ...body, userLocation: location });

    assert.equal(response.status, 201, `${name}: ${response.body.error}`);
    assert.equal(response.body.drivers.length, body.driverCount);
    assert.equal(response.body.passengers.length, body.passengerCount);
    assert.ok(response.body.assignments.length > 0);
    assert.equal(response.body.routes.length, response.body.assignments.length);
    for (const route of response.body.routes) {
      assert.ok(route.coordinates.length > 1);
      assert.ok(route.coordinates.every(point =>
        roadCoordinates.has(`${point.lat},${point.lng}`)
      ));
      assert.ok(route.distanceKm > 0);
      assert.ok(route.etaSec > 0);
    }
  }
});

test("start rejects invalid coordinates and reports a missing OSM graph", async () => {
  const { app } = createSimulationApp();
  const invalid = await request(app)
    .post("/api/simulation/start")
    .send({ ...body, userLocation: { lat: "28.6139", lng: 77.209 } });
  assert.equal(invalid.status, 400);
  assert.match(invalid.body.error, /valid numeric lat and lng/);

  const outsideCoverage = await request(app)
    .post("/api/simulation/start")
    .send({ ...body, userLocation: { lat: 29, lng: 77 } });
  assert.equal(outsideCoverage.status, 422);
  assert.equal(
    outsideCoverage.body.error,
    "Selected location is outside loaded OSM road network coverage"
  );

  const noGraph = createSimulationApp({
    graphEtaProvider: null,
    roadGraphPath: "/missing/rikzo-test.osm.gz"
  });
  const unavailable = await request(noGraph.app)
    .post("/api/simulation/start")
    .send(body);
  assert.equal(unavailable.status, 503);
  assert.match(unavailable.body.error, /OSM road graph is unavailable/);
});

test("restart replaces the same population and GET returns the current snapshot", async () => {
  const { app } = createSimulationApp();
  const started = await request(app).post("/api/simulation/start").send(body);
  assert.equal(started.status, 201);

  const snapshot = await request(app).get(`/api/simulation/${started.body.simulationId}`);
  assert.equal(snapshot.status, 200);
  assert.equal(snapshot.body.simulationId, started.body.simulationId);
  assert.equal(snapshot.body.drivers.length, body.driverCount);
  assert.equal(snapshot.body.passengers.length, body.passengerCount);

  const restarted = await request(app)
    .post(`/api/simulation/${started.body.simulationId}/restart`)
    .send();
  assert.equal(restarted.status, 200);
  assert.equal(restarted.body.simulationId, started.body.simulationId);
  assert.equal(restarted.body.createdAt, started.body.createdAt);
  assert.equal(restarted.body.drivers.length, body.driverCount);
  assert.equal(restarted.body.passengers.length, body.passengerCount);
  assert.equal(new Set(restarted.body.drivers.map(driver => driver.id)).size, body.driverCount);
  assert.equal(new Set(restarted.body.passengers.map(passenger => passenger.id)).size, body.passengerCount);

  const afterRestart = await request(app).get(`/api/simulation/${started.body.simulationId}`);
  assert.equal(afterRestart.status, 200);
  assert.deepEqual(afterRestart.body.drivers, restarted.body.drivers);
  assert.deepEqual(afterRestart.body.passengers, restarted.body.passengers);
});

test("GET and restart return a clear 404 for missing or expired simulations", async () => {
  const { app, service } = createSimulationApp();
  const missing = await request(app).get("/api/simulation/sim_missing");
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error, "Simulation not found or expired");

  const missingRestart = await request(app)
    .post("/api/simulation/sim_missing/restart")
    .send();
  assert.equal(missingRestart.status, 404);

  const started = await request(app).post("/api/simulation/start").send({
    ...body,
    driverCount: 1,
    passengerCount: 0
  });
  assert.equal(started.status, 201);
  service.simulations.get(started.body.simulationId).expiresAtMs = Date.now() - 1;
  const expired = await request(app).get(`/api/simulation/${started.body.simulationId}`);
  assert.equal(expired.status, 404);
  assert.equal(expired.body.error, "Simulation not found or expired");
});
