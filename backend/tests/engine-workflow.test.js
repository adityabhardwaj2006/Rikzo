const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const request = require("supertest");
const User = require("../models/User");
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

test("development enables automatic dispatch by default but supports the manual override", () => {
  const previousNodeEnv = process.env.NODE_ENV;
  const previousAutoDispatch = process.env.RIKZO_AUTO_DISPATCH_ENABLED;
  try {
    process.env.NODE_ENV = "development";
    delete process.env.RIKZO_AUTO_DISPATCH_ENABLED;
    assert.equal(new EngineService({ registry: new DriverRegistry() }).autoDispatchEnabled, true);

    process.env.RIKZO_AUTO_DISPATCH_ENABLED = "false";
    assert.equal(new EngineService({ registry: new DriverRegistry() }).autoDispatchEnabled, false);
  } finally {
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
    if (previousAutoDispatch === undefined) delete process.env.RIKZO_AUTO_DISPATCH_ENABLED;
    else process.env.RIKZO_AUTO_DISPATCH_ENABLED = previousAutoDispatch;
  }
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

  const estimate = await request(app).post("/api/requests/estimate")
    .set("Authorization", `Bearer ${passengerTokens[0]}`)
    .send({
      pickup: { lat: 28.6139, lng: 77.209 },
      dropoff: { lat: 28.6139, lng: 77.225 },
      passengers: 1,
      promoCode: "BOOKNEW"
    });
  assert.equal(estimate.status, 200);
  assert.ok(estimate.body.distanceKm > 0);
  assert.ok(estimate.body.estimatedDurationSec > 0);
  assert.equal(estimate.body.fareSummary.currency, "INR");
  assert.equal(estimate.body.fareSummary.promoCode, "BOOKNEW");
  assert.ok(estimate.body.fareSummary.totalFare > 0);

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

test("shared requests seed nearby riders and drivers and start a matched trip", async () => {
  await RideRequest.updateMany({ state: "pending" }, { $set: { state: "cancelled" } });
  await Group.updateMany({ state: "offering" }, { $set: { state: "dissolved" } });
  await Offer.updateMany({ state: "pending" }, { $set: { state: "cancelled" } });
  await Driver.updateMany(
    {},
    { $set: { status: "offline", reservationGroupId: null } }
  );
  const engine = new EngineService({
    registry: new DriverRegistry(),
    simulationEnabled: true,
    autoDispatchEnabled: true
  });
  const app = createApp({ engineService: engine });
  const passenger = await request(app).post("/api/auth/register").send({
    name: "Simulation Workflow Passenger",
    email: "simulation-workflow-passenger@example.test",
    password: "Simulation-Pass-123!",
    role: "passenger"
  });
  assert.equal(passenger.status, 201);
  const created = await request(app).post("/api/requests")
    .set("Authorization", `Bearer ${passenger.body.token}`)
    .set("Idempotency-Key", "simulation-workflow-request")
    .send({
      pickup: { lat: 28.6139, lng: 77.209 },
      dropoff: { lat: 28.595, lng: 77.225 },
      passengers: 1,
      share: true,
      promoCode: "booknew",
      fallbackChoice: "wait"
    });
  assert.equal(created.status, 201);

  let sourceRequest;
  for (let attempt = 0; attempt < 40; attempt++) {
    sourceRequest = await RideRequest.findById(created.body._id);
    if (sourceRequest.state === "started") break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(sourceRequest.state, "started");
  assert.ok(sourceRequest.trip);

  const simulatedRequests = await RideRequest.find({
    simulationSourceRequest: sourceRequest._id,
    isSimulation: true
  });
  assert.ok(simulatedRequests.length >= 5 && simulatedRequests.length <= 8);
  assert.ok(simulatedRequests.every(requestDoc => requestDoc.share));
  const simulatedDrivers = await Driver.find({
    simulationSourceRequest: sourceRequest._id,
    isSimulation: true
  });
  assert.ok(simulatedDrivers.length >= 3 && simulatedDrivers.length <= 4);
  assert.ok(simulatedDrivers.every(driver =>
    ["available", "reserved", "on_trip"].includes(driver.status)
  ));

  const group = await Group.findById(sourceRequest.group);
  assert.equal(group.state, "trip");
  assert.ok(group.requests.some(id => String(id) === String(sourceRequest._id)));
  const trip = await Trip.findById(sourceRequest.trip);
  assert.equal(trip.state, "started");
  assert.equal(trip.waypoints.length, group.requests.length * 2);
  assert.equal((await Offer.findOne({ group: group._id })).state, "accepted");

  const matchingStatus = await request(app)
    .get(`/api/requests/${sourceRequest._id}/matching`)
    .set("Authorization", `Bearer ${passenger.body.token}`);
  assert.equal(matchingStatus.status, 200);
  assert.equal(matchingStatus.body.phase, "trip_in_progress");
  assert.equal(matchingStatus.body.simulation.dummyRidersCreated, simulatedRequests.length);
  engine.stopScheduler();
});

test("manual dispatch offers a real driver without persisted simulation fallback", async () => {
  await RideRequest.updateMany({ state: "pending" }, { $set: { state: "cancelled" } });
  await Group.updateMany({ state: "offering" }, { $set: { state: "dissolved" } });
  await Offer.updateMany({ state: "pending" }, { $set: { state: "cancelled" } });
  await Driver.updateMany(
    { isSimulation: { $ne: true } },
    { $set: { status: "offline", reservationGroupId: null } }
  );
  await Driver.updateMany(
    { isSimulation: true },
    { $set: { status: "offline", reservationGroupId: null } }
  );
  const socketEvents = [];
  const io = {
    to(room) {
      return {
        emit(event, payload) {
          socketEvents.push({ room, event, payload });
        }
      };
    }
  };
  const engine = new EngineService({
    registry: new DriverRegistry(),
    io,
    simulationEnabled: true,
    autoDispatchEnabled: false
  });
  const app = createApp({ engineService: engine });
  const driverResponse = await request(app).post("/api/auth/register").send({
    name: "Priority Real Driver",
    email: "priority-real-driver@example.test",
    password: "Priority-Driver-123!",
    role: "driver",
    vehicleNumber: "PRIORITY-REAL",
    capacity: 4
  });
  assert.equal(driverResponse.status, 201);
  const driverToken = driverResponse.body.token;
  const driverId = await Driver.findOne({ vehicleNumber: "PRIORITY-REAL" }).then(driver => driver._id);
  assert.equal((await request(app).put("/api/drivers/location")
    .set("Authorization", `Bearer ${driverToken}`)
    .send({ lat: 28.6139, lng: 77.209 })).status, 200);
  assert.equal((await request(app).put("/api/drivers/availability")
    .set("Authorization", `Bearer ${driverToken}`)
    .send({ status: "available" })).status, 200);

  const passengerResponse = await request(app).post("/api/auth/register").send({
    name: "Priority Workflow Passenger",
    email: "priority-workflow-passenger@example.test",
    password: "Priority-Pass-123!",
    role: "passenger"
  });
  assert.equal(passengerResponse.status, 201);
  const created = await request(app).post("/api/requests")
    .set("Authorization", `Bearer ${passengerResponse.body.token}`)
    .set("Idempotency-Key", "priority-workflow-request")
    .send({
      pickup: { lat: 28.6139, lng: 77.209 },
      dropoff: { lat: 28.595, lng: 77.225 },
      passengers: 1,
      share: false
    });
  assert.equal(created.status, 201);
  const sourceRequest = await RideRequest.findById(created.body._id);
  await engine.seedSimulationPopulation(sourceRequest);
  assert.equal((await RideRequest.findById(sourceRequest._id)).state, "pending");

  const matchingStatus = await request(app).get(`/api/requests/${sourceRequest._id}/matching`)
    .set("Authorization", `Bearer ${passengerResponse.body.token}`);
  assert.equal(matchingStatus.status, 200);
  assert.equal(matchingStatus.body.phase, "awaiting_driver_dispatch");
  assert.equal(matchingStatus.body.simulation.dummyRidersCreated, 0);
  assert.equal(matchingStatus.body.simulation.availableNearbySimulatedDrivers, 0);
  assert.equal(matchingStatus.body.matchingAttempts, 0);

  const otherPassenger = await request(app).post("/api/auth/register").send({
    name: "Other Passenger",
    email: "other-priority-workflow-passenger@example.test",
    password: "Priority-Pass-123!",
    role: "passenger"
  });
  assert.equal(otherPassenger.status, 201);
  const hiddenMatchingStatus = await request(app)
    .get(`/api/requests/${sourceRequest._id}/matching`)
    .set("Authorization", `Bearer ${otherPassenger.body.token}`);
  assert.equal(hiddenMatchingStatus.status, 404);

  const dispatch = await request(app).post("/api/drivers/groups/form")
    .set("Authorization", `Bearer ${driverToken}`);
  assert.equal(dispatch.status, 200);
  assert.equal(dispatch.body.offersCreated, 1);
  const group = await Group.findOne({ requests: sourceRequest._id });
  assert.ok(group);
  const createdOffer = await Offer.findOne({ group: group._id });
  assert.equal(createdOffer.state, "pending");
  const offeredMatchingStatus = await request(app)
    .get(`/api/requests/${sourceRequest._id}/matching`)
    .set("Authorization", `Bearer ${passengerResponse.body.token}`);
  assert.equal(offeredMatchingStatus.body.phase, "driver_offer_pending");
  assert.equal(offeredMatchingStatus.body.matchingAttempts, 0);
  assert.equal(offeredMatchingStatus.body.group.id, String(group._id));
  const assignedDriver = await Driver.findById(createdOffer.driver);
  assert.equal(assignedDriver.isSimulation, false);
  assert.equal(String(assignedDriver._id), String(driverId));
  assert.ok(socketEvents.some(event => event.event === "offer:received"));

  assert.equal((await request(app).post(`/api/drivers/offers/${createdOffer._id}/accept`)
    .set("Authorization", `Bearer ${driverToken}`)).status, 200);
  const started = await request(app).post(`/api/drivers/trips/${group._id}/start`)
    .set("Authorization", `Bearer ${driverToken}`);
  assert.equal(started.status, 200);
  assert.equal(started.body.state, "started");
  const inProgressStatus = await request(app)
    .get(`/api/requests/${sourceRequest._id}/matching`)
    .set("Authorization", `Bearer ${passengerResponse.body.token}`);
  assert.equal(inProgressStatus.body.phase, "trip_in_progress");
});

test("express direct and full-capacity requests dispatch immediately", async () => {
  await RideRequest.updateMany({ state: "pending" }, { $set: { state: "cancelled" } });
  await Group.updateMany(
    { state: { $in: ["forming", "formed", "offering"] } },
    { $set: { state: "dissolved" } }
  );
  await Offer.updateMany({ state: "pending" }, { $set: { state: "cancelled" } });
  await Driver.updateMany(
    { isSimulation: { $ne: true } },
    { $set: { status: "offline", reservationGroupId: null } }
  );

  const engine = new EngineService({
    registry: new DriverRegistry(),
    simulationEnabled: false,
    autoDispatchEnabled: true
  });
  const app = createApp({ engineService: engine });
  const drivers = [];
  for (let index = 0; index < 2; index++) {
    const response = await request(app).post("/api/auth/register").send({
      name: `Immediate Driver ${index}`,
      email: `immediate-driver-${index}@example.test`,
      password: "Immediate-Driver-123!",
      role: "driver",
      vehicleNumber: `IMMEDIATE-${index}`,
      capacity: 4
    });
    assert.equal(response.status, 201);
    drivers.push(response.body);
    await request(app).put("/api/drivers/location")
      .set("Authorization", `Bearer ${response.body.token}`)
      .send({ lat: 28.6139, lng: 77.209 });
    await request(app).put("/api/drivers/availability")
      .set("Authorization", `Bearer ${response.body.token}`)
      .send({ status: "available" });
  }

  const cases = [
    { name: "express", passengers: 1, share: false },
    { name: "full-capacity", passengers: 4, share: true }
  ];
  for (let index = 0; index < cases.length; index++) {
    const passenger = await request(app).post("/api/auth/register").send({
      name: `Immediate Passenger ${index}`,
      email: `immediate-passenger-${index}@example.test`,
      password: "Immediate-Pass-123!",
      role: "passenger"
    });
    assert.equal(passenger.status, 201);
    const startedAt = Date.now();
    const created = await request(app).post("/api/requests")
      .set("Authorization", `Bearer ${passenger.body.token}`)
      .set("Idempotency-Key", `immediate-request-${index}`)
      .send({
        pickup: { lat: 28.6139, lng: 77.209 },
        dropoff: { lat: 28.595, lng: 77.225 },
        passengers: cases[index].passengers,
        share: cases[index].share
      });
    assert.equal(created.status, 201);

    let offer;
    let group;
    for (let attempt = 0; attempt < 20; attempt++) {
      const requestDoc = await RideRequest.findById(created.body._id);
      group = requestDoc.group ? await Group.findById(requestDoc.group) : null;
      offer = group ? await Offer.findOne({ group: group._id, state: "pending" }) : null;
      if (offer) break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }

    assert.ok(offer, `${cases[index].name} did not receive an offer`);
    assert.ok(Date.now() - startedAt < 1000, `${cases[index].name} dispatch took too long`);
    assert.equal(group.state, "claimed");
    assert.equal(group.seatsOccupied, 4);

    const matching = await request(app)
      .get(`/api/requests/${created.body._id}/matching`)
      .set("Authorization", `Bearer ${passenger.body.token}`);
    assert.equal(matching.status, 200);
    assert.equal(matching.body.phase, "driver_offer_pending");
    assert.equal(matching.body.group.seatsOccupied, 4);

    const driverOffers = await request(app)
      .get("/api/drivers/offers")
      .set("Authorization", `Bearer ${drivers[index].token}`);
    assert.equal(driverOffers.status, 200);
    assert.ok(driverOffers.body.some(item => String(item._id) === String(offer._id)));
  }
});

test("groups three unique nearby passengers and keeps a duplicate booking separate", async () => {
  const passengers = await User.create(Array.from({ length: 3 }, (_, index) => ({
    name: `Nearby Pair Passenger ${index + 1}`,
    email: `nearby-pair-${index + 1}@example.test`,
    passwordHash: "unused",
    role: "passenger"
  })));
  const requestPassengers = [...passengers, passengers[0]];
  const requests = await RideRequest.create(requestPassengers.map((passenger, index) => ({
    passenger: passenger._id,
    pickup: { lat: 28.6139, lng: 77.209 },
    dropoff: { lat: 28.6239, lng: 77.209 },
    passengers: 1,
    share: true,
    fallbackChoice: "wait",
    idempotencyKey: `nearby-pair-request-${index}`
  })));
  const engine = new EngineService({ registry: new DriverRegistry() });

  await engine.formPendingGroups(Date.now());

  const duplicatePassengerRequestIds = [requests[0]._id, requests[3]._id].map(String);
  const group = await Group.findOne({ requests: { $in: duplicatePassengerRequestIds } });
  assert.ok(group);
  assert.equal(group.state, "offering");
  assert.equal(group.requests.length, 3);
  const groupedRequestIds = group.requests.map(String);
  assert.equal(
    duplicatePassengerRequestIds.filter(requestId => groupedRequestIds.includes(requestId)).length,
    1
  );
  const ungroupedDuplicateRequestId = duplicatePassengerRequestIds.find(
    requestId => !groupedRequestIds.includes(requestId)
  );
  assert.equal(
    await RideRequest.countDocuments({
      _id: { $in: group.requests },
      state: "grouped",
      group: group._id
    }),
    3
  );
  assert.equal((await RideRequest.findById(ungroupedDuplicateRequestId)).state, "pending");
});
