const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const request = require("supertest");
const { createApp } = require("../app");
const { SimulationRunService } = require("../services/simulationRunService");
const { buildRoadGraph } = require("../../src/routing/osm-import");
const { createGraphEta } = require("../../src/routing/graph-eta");
const path = require("node:path");

const graphPath = path.resolve(__dirname, "../../data/osm/delhi-bounded.osm.gz");

test("simulation start creates snapped in-memory entities and restart replaces them", async () => {
  const { graph } = buildRoadGraph(graphPath);
  const simulationRunService = new SimulationRunService({
    graphEtaProvider: createGraphEta(graph, { maxDistanceKm: 1 })
  });
  const app = createApp({ simulationRunService });
  const body = {
    userLocation: { lat: 28.6139, lng: 77.209 },
    driverCount: 8,
    passengerCount: 10,
    radiusKm: 3,
    seed: 42
  };

  const started = await request(app).post("/api/simulation/start").send(body);
  assert.equal(started.status, 201);
  assert.equal(started.body.success, true);
  assert.match(started.body.simulationId, /^sim_/);
  assert.equal(started.body.drivers.length, body.driverCount);
  assert.equal(started.body.passengers.length, body.passengerCount);
  assert.ok(started.body.assignments.length > 0);
  assert.equal(started.body.routes.length, started.body.assignments.length);
  assert.ok(started.body.drivers.every(driver =>
    ["available", "on_trip"].includes(driver.status) &&
    driver.lastHeartbeatAt &&
    driver.location.lat !== undefined &&
    driver.location.lng !== undefined
  ));
  assert.ok(started.body.passengers.every(passenger =>
    [1, 2].includes(passenger.passengerCount) &&
    typeof passenger.sharePreference === "boolean" &&
    passenger.pickup.lat !== undefined &&
    passenger.destination.lng !== undefined
  ));

  for (const route of started.body.routes) {
    assert.ok(route.coordinates.length > 1);
    assert.ok(route.distanceKm > 0);
    assert.ok(route.etaSec > 0);
    assert.ok(started.body.assignments.some(assignment =>
      assignment.routeId === route.id &&
      assignment.driverId === route.driverId
    ));
  }

  const restarted = await request(app)
    .post(`/api/simulation/${started.body.simulationId}/restart`)
    .send();
  assert.equal(restarted.status, 200);
  assert.equal(restarted.body.simulationId, started.body.simulationId);
  assert.equal(restarted.body.drivers.length, body.driverCount);
  assert.equal(restarted.body.passengers.length, body.passengerCount);
  assert.equal(new Set(restarted.body.drivers.map(driver => driver.id)).size, body.driverCount);
  assert.equal(new Set(restarted.body.passengers.map(passenger => passenger.id)).size, body.passengerCount);
  assert.deepEqual(
    restarted.body.drivers.map(driver => driver.location),
    started.body.drivers.map(driver => driver.location)
  );
  assert.equal(mongoose.connection.readyState, 0);
});

test("simulation API validates inputs and returns not found for unknown restarts", async () => {
  const app = createApp({
    simulationRunService: new SimulationRunService()
  });
  const invalid = await request(app)
    .post("/api/simulation/start")
    .send({ userLocation: { lat: "28.6139", lng: 77.209 } });
  assert.equal(invalid.status, 400);

  const missing = await request(app)
    .post("/api/simulation/sim_missing/restart")
    .send();
  assert.equal(missing.status, 404);
});
