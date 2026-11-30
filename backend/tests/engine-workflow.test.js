const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const request = require("supertest");
const Driver = require("../models/Driver");
const RideRequest = require("../models/RideRequest");
const Group = require("../models/Group");
const Offer = require("../models/Offer");
const Trip = require("../models/Trip");
const { DriverRegistry } = require("../registry/driverRegistry");
const { EngineService } = require("../services/engineService");
const { createApp } = require("../app");

let replicaSet;

test.before(async () => {
  process.env.JWT_SECRET = "test-secret-with-enough-entropy";
  process.env.NODE_ENV = "test";
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await replicaSet.waitUntilRunning();
  await mongoose.connect(replicaSet.getUri());
});

test.after(async () => {
  await mongoose.disconnect();
  await replicaSet.stop();
});

test("engine routes passenger and driver API workflows through grouping, ETA, batch assignment, and trip lifecycle", async () => {
  const registry = new DriverRegistry();
  const engine = new EngineService({ registry });
  assert.equal(typeof engine.etaProvider.estimate, "function");
  assert.equal(engine.cfg.graphEtaProvider, engine.etaProvider);
  const graphEdge = engine.etaProvider.graph.getAllEdges()[0];
  const graphEta = engine.etaProvider.estimate(
    engine.etaProvider.graph.getNode(graphEdge.from),
    engine.etaProvider.graph.getNode(graphEdge.to)
  );
  assert.equal(graphEta.found, true);
  assert.ok(graphEta.etaSec > 0);
  const app = createApp({ engineService: engine });
  const passengers = await Promise.all(Array.from({ length: 6 }, (_, index) =>
    request(app).post("/api/auth/register").send({
      name: `Workflow Passenger ${index}`,
      email: `workflow-passenger-${index}@example.test`,
      password: "Workflow-Pass-123!",
      role: "passenger"
    })
  ));
  const passengerTokens = passengers.map(response => {
    assert.equal(response.status, 201);
    return response.body.token;
  });

  const compatibleDrop = { lat: 28.6139, lng: 77.225 };
  const incompatibleDrop = { lat: 28.595, lng: 77.209 };
  const requests = [];
  for (let index = 0; index < 6; index++) {
    const dropoff = index < 3 ? compatibleDrop : incompatibleDrop;
    const response = await request(app).post("/api/requests")
      .set("Authorization", `Bearer ${passengerTokens[index]}`)
      .set("Idempotency-Key", `workflow-request-${index}`)
      .send({
        pickup: { lat: 28.6139, lng: 77.209 },
        dropoff,
        passengers: 1,
        share: true,
        fallbackChoice: "wait"
      });
    assert.equal(response.status, 201);
    requests.push(response.body);
  }

  await engine.processPending();
  const groupsWithoutDrivers = await Group.find({ state: "offering" });
  assert.equal(groupsWithoutDrivers.length, 2);
  assert.equal(await Offer.countDocuments({}), 0);

  const driverResponses = await Promise.all([0, 1].map(index =>
    request(app).post("/api/auth/register").send({
      name: `Workflow Driver ${index}`,
      email: `workflow-driver-${index}@example.test`,
      password: "Workflow-Driver-123!",
      role: "driver",
      vehicleNumber: `WF-${index}`,
      capacity: 4
    })
  ));
  const driverTokens = driverResponses.map(response => {
    assert.equal(response.status, 201);
    return response.body.token;
  });
  const drivers = await Driver.find({ vehicleNumber: { $in: ["WF-0", "WF-1"] } }).sort({ vehicleNumber: 1 });
  for (let index = 0; index < drivers.length; index++) {
    const location = await request(app).put("/api/drivers/location")
      .set("Authorization", `Bearer ${driverTokens[index]}`)
      .send({ lat: 28.6139, lng: 77.209 });
    assert.equal(location.status, 200);
  }
  await Driver.updateMany(
    { _id: { $in: drivers.map(driver => driver._id) } },
    { $set: { status: "available" } }
  );

  let claimedGroups = [];
  for (let attempt = 0; attempt < 40; attempt++) {
    await engine.processPending();
    claimedGroups = await Group.find({ state: "claimed" });
    if (claimedGroups.length === 2) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(claimedGroups.length, 2);
  assert.equal(new Set(claimedGroups.map(group => String(group.driver))).size, 2);
  assert.equal(new Set(claimedGroups.flatMap(group => group.requests.map(String))).size, 6);

  const allOffers = await Offer.find({ state: "pending" }).sort({ createdAt: 1 });
  assert.equal(allOffers.length, 2);
  const rejected = allOffers[0];
  const rejectedDriverIndex = drivers.findIndex(driver => String(driver._id) === String(rejected.driver));
  const rejectResponse = await request(app).post(`/api/drivers/offers/${rejected._id}/reject`)
    .set("Authorization", `Bearer ${driverTokens[rejectedDriverIndex]}`);
  assert.equal(rejectResponse.status, 200);
  assert.equal((await Offer.findById(rejected._id)).state, "rejected");
  assert.equal((await Driver.findById(rejected.driver)).status, "available");
  assert.equal((await Group.findById(rejected.group)).state, "offering");

  const acceptedOffer = allOffers[1];
  const acceptedDriverIndex = drivers.findIndex(driver => String(driver._id) === String(acceptedOffer.driver));
  const accepted = await request(app).post(`/api/drivers/offers/${acceptedOffer._id}/accept`)
    .set("Authorization", `Bearer ${driverTokens[acceptedDriverIndex]}`);
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.state, "accepted");
  const repeatedAcceptance = await request(app).post(`/api/drivers/offers/${acceptedOffer._id}/accept`)
    .set("Authorization", `Bearer ${driverTokens[acceptedDriverIndex]}`);
  assert.equal(repeatedAcceptance.status, 409);

  const started = await request(app).post(`/api/drivers/trips/${acceptedOffer.group}/start`)
    .set("Authorization", `Bearer ${driverTokens[acceptedDriverIndex]}`);
  assert.equal(started.status, 200);
  const trip = started.body;
  assert.equal(trip.state, "started");
  assert.ok(trip.waypoints.length > 0);
  assert.ok(trip.totalDistanceKm > 0);
  await Trip.updateOne({ _id: trip._id }, { $set: { expectedEndAt: new Date(Date.now() - 1) } });
  const completed = await request(app).post(`/api/drivers/trips/${trip._id}/complete`)
    .set("Authorization", `Bearer ${driverTokens[acceptedDriverIndex]}`);
  assert.equal(completed.status, 200);
  assert.equal((await Trip.findById(trip._id)).state, "completed");
  assert.equal((await Group.findById(trip.group)).state, "completed");
  assert.equal(await RideRequest.countDocuments({ _id: { $in: trip.requests }, state: "completed" }), trip.requests.length);
  assert.equal((await Driver.findById(trip.driver)).status, "available");

  const completedRequestIndex = requests.findIndex(item =>
    trip.requests.some(requestId => String(requestId) === String(item._id))
  );
  const passengerStatus = await request(app).get(`/api/requests/${requests[completedRequestIndex]._id}`)
    .set("Authorization", `Bearer ${passengerTokens[completedRequestIndex]}`);
  assert.equal(passengerStatus.status, 200);
  assert.equal(passengerStatus.body.state, "completed");

  const thirdDriver = await request(app).post("/api/auth/register").send({
    name: "Workflow Driver 2",
    email: "workflow-driver-2@example.test",
    password: "Workflow-Driver-123!",
    role: "driver",
    vehicleNumber: "WF-2",
    capacity: 4
  });
  assert.equal(thirdDriver.status, 201);
  const thirdToken = thirdDriver.body.token;
  assert.equal((await request(app).put("/api/drivers/location")
    .set("Authorization", `Bearer ${thirdToken}`)
    .send({ lat: 28.6139, lng: 77.209 })).status, 200);
  assert.equal((await request(app).put("/api/drivers/availability")
    .set("Authorization", `Bearer ${thirdToken}`)
    .send({ status: "available" })).status, 200);
  await engine.processPending();
  const retryOffer = await Offer.findOne({ group: rejected.group, state: "pending" });
  assert.ok(retryOffer);
  await Offer.updateOne({ _id: retryOffer._id }, { $set: { expiresAt: new Date(Date.now() - 1) } });
  assert.equal(await engine.expireOffers(new Date()), 1);
  assert.equal((await Offer.findById(retryOffer._id)).state, "expired");
  assert.equal((await Driver.findById(retryOffer.driver)).status, "available");
  assert.equal((await Group.findById(rejected.group)).state, "offering");

  const replacementDriver = await request(app).post("/api/auth/register").send({
    name: "Workflow Driver 3",
    email: "workflow-driver-3@example.test",
    password: "Workflow-Driver-123!",
    role: "driver",
    vehicleNumber: "WF-3",
    capacity: 4
  });
  assert.equal(replacementDriver.status, 201);
  const replacementToken = replacementDriver.body.token;
  assert.equal((await request(app).put("/api/drivers/location")
    .set("Authorization", `Bearer ${replacementToken}`)
    .send({ lat: 28.6139, lng: 77.209 })).status, 200);
  assert.equal((await request(app).put("/api/drivers/availability")
    .set("Authorization", `Bearer ${replacementToken}`)
    .send({ status: "available" })).status, 200);
  await engine.processPending();
  const replacementOffer = await Offer.findOne({ group: rejected.group, state: "pending" });
  assert.ok(replacementOffer);
  assert.equal((await request(app).post(`/api/drivers/offers/${replacementOffer._id}/accept`)
    .set("Authorization", `Bearer ${replacementToken}`)).status, 200);
  const secondTrip = await request(app).post(`/api/drivers/trips/${rejected.group}/start`)
    .set("Authorization", `Bearer ${replacementToken}`);
  assert.equal(secondTrip.status, 200);
  const cancelledTrip = await request(app).post(`/api/drivers/trips/${secondTrip.body._id}/cancel`)
    .set("Authorization", `Bearer ${replacementToken}`)
    .send({ reason: "workflow_test" });
  assert.equal(cancelledTrip.status, 200);
  assert.equal(cancelledTrip.body.state, "cancelled");
  assert.equal(await RideRequest.countDocuments({ _id: { $in: secondTrip.body.requests }, state: "cancelled" }), secondTrip.body.requests.length);

  const metrics = await request(app).get("/api/metrics")
    .set("Authorization", `Bearer ${driverTokens[acceptedDriverIndex]}`);
  assert.equal(metrics.status, 200);
  assert.equal(metrics.body.completedTrips, 1);
  assert.equal(metrics.body.dispatchedGroups, 1);
  engine.stopScheduler();
  assert.equal(drivers.length, 2);
});
