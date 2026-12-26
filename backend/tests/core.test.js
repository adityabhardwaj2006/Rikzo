const test = require("node:test");
const assert = require("node:assert/strict");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const mongoose = require("mongoose");
const request = require("supertest");
const { createApp } = require("../app");
const { DriverRegistry } = require("../registry/driverRegistry");
const { assertCoordinates } = require("../utilities/coordinates");
const User = require("../models/User");
const Driver = require("../models/Driver");
const RideRequest = require("../models/RideRequest");
const Group = require("../models/Group");
const Offer = require("../models/Offer");
const Trip = require("../models/Trip");
const { reserveOffer, rejectOffer, dissolveGroup, recoverOrphans, synchronizePassengerGroupLeases, advancePersistentTrip } = require("../services/assignmentService");
const { canJoinRoom } = require("../sockets/socketServer");
const { updateDriverLocation } = require("../services/locationService");
const { EngineService } = require("../services/engineService");
const { calculateFareSummaries } = require("../services/fareService");

let mongo;

test.before(async () => {
  process.env.JWT_SECRET = "test-secret-with-enough-entropy";
  process.env.NODE_ENV = "test";
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongo.waitUntilRunning();
  await mongoose.connect(mongo.getUri());
});

test.after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test("health reports HTTP and MongoDB status", async () => {
  const app = createApp();
  const apiHealth = await request(app).get("/api/health");
  assert.equal(apiHealth.status, 200);
  assert.deepEqual(apiHealth.body, { http: "running", mongodb: "connected" });

  const legacyHealth = await request(app).get("/health");
  assert.equal(legacyHealth.status, 200);
  assert.deepEqual(legacyHealth.body, { http: "running", mongodb: "connected" });
});

test("startup restores a passenger lease to its active group", async () => {
  const passenger = await User.create({
    name: "Lease Recovery Passenger",
    email: "lease-recovery-passenger@example.test",
    passwordHash: "unused",
    role: "passenger"
  });
  const requestDoc = await RideRequest.create({
    passenger: passenger._id,
    pickup: { lat: 28.6139, lng: 77.209 },
    dropoff: { lat: 28.5355, lng: 77.391 },
    passengers: 1,
    idempotencyKey: "lease-recovery-request"
  });
  const group = await Group.create({
    requests: [requestDoc._id],
    state: "forming",
    pickup: requestDoc.pickup,
    dropoff: requestDoc.dropoff
  });
  const staleGroup = await Group.create({
    requests: [],
    state: "completed",
    pickup: requestDoc.pickup,
    dropoff: requestDoc.dropoff
  });
  await User.updateOne({ _id: passenger._id }, { $set: { activeGroupId: staleGroup._id } });

  assert.ok(await synchronizePassengerGroupLeases() >= 1);
  assert.equal(String((await User.findById(passenger._id)).activeGroupId), String(group._id));
});

test("trip advancement tolerates a persisted timestamp ahead of the server clock", async () => {
  const passenger = await User.create({
    name: "Clock Regression Passenger",
    email: "clock-regression-passenger@example.test",
    passwordHash: "unused",
    role: "passenger"
  });
  const requestDoc = await RideRequest.create({
    passenger: passenger._id,
    pickup: { lat: 28.6139, lng: 77.209 },
    dropoff: { lat: 28.5355, lng: 77.391 },
    passengers: 1,
    state: "started",
    idempotencyKey: "clock-regression-request"
  });
  const group = await Group.create({
    requests: [requestDoc._id],
    state: "trip",
    pickup: requestDoc.pickup,
    dropoff: requestDoc.dropoff,
    route: {
      pickupOrderIds: [String(requestDoc._id)],
      orderIds: [String(requestDoc._id)],
      totalDistance: 1
    }
  });
  const driverUser = await User.create({
    name: "Clock Regression Driver",
    email: "clock-regression-driver@example.test",
    passwordHash: "unused",
    role: "driver"
  });
  const driver = await Driver.create({
    user: driverUser._id,
    vehicleNumber: "DL-CLOCK-1",
    capacity: 4,
    status: "on_trip",
    location: { lat: 28.6139, lng: 77.209, heartbeatAt: new Date() }
  });
  const futureUpdateAt = new Date(Date.now() + 60_000);
  const trip = await Trip.create({
    group: group._id,
    driver: driver._id,
    requests: [requestDoc._id],
    state: "started",
    startedAt: new Date(Date.now() - 1_000),
    expectedEndAt: new Date(Date.now() + 120_000),
    lastUpdatedAt: futureUpdateAt,
    startLocation: requestDoc.pickup,
    lastLocation: requestDoc.pickup,
    waypoints: [requestDoc.pickup, requestDoc.dropoff],
    totalDistanceKm: 1,
    speedKmh: 25,
    estimatedDurationMs: 120_000,
    passengerCount: 1,
    emptyDistanceKm: 0
  });
  await RideRequest.updateOne({ _id: requestDoc._id }, { $set: { group: group._id, trip: trip._id } });

  const result = await advancePersistentTrip(trip._id, driver._id, Date.now());

  assert.equal(result.status, "started");
  assert.equal((await Trip.findById(trip._id)).lastUpdatedAt.getTime(), futureUpdateAt.getTime());
});

test("rejects invalid coordinates", () => {
  assert.throws(() => assertCoordinates(91, 0), /Invalid coordinates/);
  assert.throws(() => assertCoordinates(20, 181), /Invalid coordinates/);
});

test("fare summaries allocate distance by seats and apply BOOKNEW per booking", () => {
  const previousBaseFare = process.env.RIKZO_BASE_FARE_INR;
  const previousPerKmFare = process.env.RIKZO_PER_KM_FARE_INR;
  process.env.RIKZO_BASE_FARE_INR = "25";
  process.env.RIKZO_PER_KM_FARE_INR = "12";
  try {
    const [discounted, standard] = calculateFareSummaries([
      { _id: "booking-1", passengers: 1, promoCode: "BOOKNEW" },
      { _id: "booking-2", passengers: 1, promoCode: null }
    ], 2);
    assert.deepEqual(
      { base: discounted.baseFare, distance: discounted.distanceFare, discount: discounted.discountAmount, total: discounted.totalFare },
      { base: 25, distance: 12, discount: 7.4, total: 29.6 }
    );
    assert.equal(standard.totalFare, 37);
  } finally {
    if (previousBaseFare === undefined) delete process.env.RIKZO_BASE_FARE_INR;
    else process.env.RIKZO_BASE_FARE_INR = previousBaseFare;
    if (previousPerKmFare === undefined) delete process.env.RIKZO_PER_KM_FARE_INR;
    else process.env.RIKZO_PER_KM_FARE_INR = previousPerKmFare;
  }
});

test("registry rejects impossible location jumps", () => {
  const registry = new DriverRegistry();
  registry.upsert({ _id: "507f1f77bcf86cd799439011", location: { lat: 28.6139, lng: 77.2090, heartbeatAt: new Date(Date.now() - 1000) }, status: "available", capacity: 4, chargePercent: 100 });
  assert.throws(
    () => registry.updateLocation("507f1f77bcf86cd799439011", 29.6139, 77.2090, Date.now()),
    /Impossible location jump/
  );
});

test("durable driver locations reject impossible jumps, throttling, and stale writes", async () => {
  const user = await User.create({
    name: "Location Driver", email: "location-driver@example.com",
    passwordHash: "unused", role: "driver"
  });
  let driver = await Driver.create({ user: user._id, vehicleNumber: "DL-LOC-1", capacity: 4 });
  const now = Date.now();
  driver = await updateDriverLocation(driver, 28.6139, 77.209, now);
  await assert.rejects(
    () => updateDriverLocation(driver, 29.6139, 77.209, now + 1000),
    error => error.statusCode === 400
  );
  await assert.rejects(
    () => updateDriverLocation(driver, 28.6139, 77.209, now + 500, 1000),
    error => error.statusCode === 429
  );

  await updateDriverLocation(driver, 28.614, 77.209, now + 2000);
  await assert.rejects(
    () => updateDriverLocation(driver, 28.6141, 77.209, now + 3000),
    error => error.statusCode === 409
  );
});

test("assignment rejects a driver whose durable location changed after registry refresh", async () => {
  const passenger = await User.create({
    name: "Snapshot Rider", email: "snapshot-rider@example.com",
    passwordHash: "unused", role: "passenger"
  });
  const driverUser = await User.create({
    name: "Snapshot Driver", email: "snapshot-driver@example.com",
    passwordHash: "unused", role: "driver"
  });
  const requestDoc = await RideRequest.create({
    passenger: passenger._id, pickup: { lat: 28.61, lng: 77.20 },
    dropoff: { lat: 28.53, lng: 77.39 }, passengers: 1,
    idempotencyKey: "snapshot-rider-request"
  });
  const group = await Group.create({
    requests: [requestDoc._id], state: "offering", pickup: requestDoc.pickup, dropoff: requestDoc.dropoff
  });
  const originalHeartbeat = new Date(Date.now() - 1000);
  const driver = await Driver.create({
    user: driverUser._id, vehicleNumber: "DL-SNAPSHOT-1", capacity: 4,
    status: "available", location: { lat: 28.6139, lng: 77.209, heartbeatAt: originalHeartbeat }
  });
  const registry = new DriverRegistry();
  registry.upsert(driver);
  const engine = new EngineService({ registry });
  await Driver.updateOne(
    { _id: driver._id },
    { $set: { "location.lat": 28.7, "location.heartbeatAt": new Date() } }
  );

  await assert.rejects(
    () => engine.claimAndOffer(group, driver._id),
    error => error.statusCode === 409
  );
  assert.equal((await Group.findById(group._id)).state, "offering");
  assert.equal((await Driver.findById(driver._id)).status, "available");
});

test("register and login passenger; create request with idempotency", async () => {
  const app = createApp();
  const registered = await request(app).post("/api/auth/register").send({
    name: "Test Rider", email: "rider@example.com", password: "Password123!", role: "passenger"
  });
  assert.equal(registered.status, 201);

  const login = await request(app).post("/api/auth/login").send({
    email: "rider@example.com", password: "Password123!"
  });
  assert.equal(login.status, 200);
  const token = login.body.token;

  const body = {
    pickup: { lat: 28.6139, lng: 77.2090 },
    dropoff: { lat: 28.5355, lng: 77.3910 },
    passengers: 1,
    share: false
  };
  const first = await request(app).post("/api/requests")
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", "idem-one")
    .send(body);
  assert.equal(first.status, 201);

  const second = await request(app).post("/api/requests")
    .set("Authorization", `Bearer ${token}`)
    .set("Idempotency-Key", "idem-one")
    .send(body);
  assert.equal(second.status, 200);
  assert.equal(String(second.body._id), String(first.body._id));

  const missingKey = await request(app).post("/api/requests")
    .set("Authorization", `Bearer ${token}`)
    .send(body);
  assert.equal(missingKey.status, 400);
});

test("ride creation accepts passenger counts from one through four", async () => {
  const app = createApp();
  const registered = await request(app).post("/api/auth/register").send({
    name: "Group Size Rider",
    email: "group-size-rider@example.com",
    password: "Password123!",
    role: "passenger"
  });
  assert.equal(registered.status, 201);

  for (const passengers of [1, 2, 3, 4]) {
    const response = await request(app).post("/api/requests")
      .set("Authorization", `Bearer ${registered.body.token}`)
      .set("Idempotency-Key", `group-size-${passengers}`)
      .send({
        pickup: { lat: 28.6139, lng: 77.2090 },
        dropoff: { lat: 28.5355, lng: 77.3910 },
        passengers,
        share: false
      });
    assert.equal(response.status, 201);
    assert.equal(response.body.passengers, passengers);
  }
});

test("authentication and coordinates enforce API rules", async () => {
  const app = createApp();
  const registered = await request(app).post("/api/auth/register").send({
    name: "Driver", email: "driver@example.com", password: "Password123!", role: "driver",
    vehicleNumber: "DL-TEST-1", capacity: 4
  });
  assert.equal(registered.status, 201);
  const token = registered.body.token;

  const badLocation = await request(app).put("/api/drivers/location")
    .set("Authorization", `Bearer ${token}`)
    .send({ lat: 91, lng: 77 });
  assert.equal(badLocation.status, 400);

  const availability = await request(app).put("/api/drivers/availability")
    .set("Authorization", `Bearer ${token}`)
    .send({ status: "available" });
  assert.equal(availability.status, 200);

  const invalidTrip = await request(app).post("/api/drivers/trips/no-such-group/start")
    .set("Authorization", `Bearer ${token}`);
  assert.equal(invalidTrip.status, 409);
});

test("only offline-to-available is accepted; other availability transitions return 409", async () => {
  const app = createApp();
  const registered = await request(app).post("/api/auth/register").send({
    name: "State Driver", email: "state-driver@example.com", password: "Password123!", role: "driver",
    vehicleNumber: "DL-STATE-1", capacity: 4
  });
  assert.equal(registered.status, 201);
  const token = registered.body.token;

  const available = await request(app).put("/api/drivers/availability")
    .set("Authorization", `Bearer ${token}`).send({ status: "available" });
  assert.equal(available.status, 200);

  const reverse = await request(app).put("/api/drivers/availability")
    .set("Authorization", `Bearer ${token}`).send({ status: "offline" });
  assert.equal(reverse.status, 409);

  const repeated = await request(app).put("/api/drivers/availability")
    .set("Authorization", `Bearer ${token}`).send({ status: "available" });
  assert.equal(repeated.status, 409);

  const invalid = await request(app).put("/api/drivers/availability")
    .set("Authorization", `Bearer ${token}`).send({ status: "on_trip" });
  assert.equal(invalid.status, 400);
});

test("ride creation rejects bad coordinates and repeated offer requests are 409", async () => {
  const app = createApp();
  const passenger = await request(app).post("/api/auth/register").send({
    name: "Room Rider", email: "room-rider@example.com", password: "Password123!", role: "passenger"
  });
  const bad = await request(app).post("/api/requests")
    .set("Authorization", `Bearer ${passenger.body.token}`)
    .set("Idempotency-Key", "bad-coordinate")
    .send({ pickup: { lat: 91, lng: 77 }, dropoff: { lat: 28, lng: 77 } });
  assert.equal(bad.status, 400);

  const passengerUser = await User.findOne({ email: "room-rider@example.com" });
  const requestDoc = await RideRequest.create({
    passenger: passengerUser._id, pickup: { lat: 28.61, lng: 77.20 },
    dropoff: { lat: 28.53, lng: 77.39 }, passengers: 1, idempotencyKey: "room-request"
  });
  const driverUser = await User.create({
    name: "Room Driver", email: "room-driver@example.com",
    passwordHash: "unused", role: "driver"
  });
  const driver = await Driver.create({
    user: driverUser._id, vehicleNumber: "DL-ROOM-1", capacity: 4,
    status: "reserved",
    location: { lat: 28.6139, lng: 77.209, heartbeatAt: new Date() }
  });
  const group = await Group.create({
    requests: [requestDoc._id], state: "claimed", driver: driver._id
  });
  await RideRequest.updateOne({ _id: requestDoc._id }, { $set: { state: "grouped", group: group._id } });
  await Driver.updateOne({ _id: driver._id }, { $set: { reservationGroupId: group._id } });
  const offer = await Offer.create({
    group: group._id, driver: driver._id, expiresAt: new Date(Date.now() + 60000)
  });

  const accepted = await reserveOffer(group._id, driver._id);
  assert.equal(String(accepted._id), String(offer._id));
  await assert.rejects(
    () => reserveOffer(group._id, driver._id),
    error => error.statusCode === 409
  );
  await assert.rejects(
    () => rejectOffer(group._id, driver._id),
    error => error.statusCode === 409
  );

  const passengerSocket = { user: passengerUser };
  assert.equal(await canJoinRoom(passengerSocket, `request:${requestDoc._id}`), true);
  assert.equal(await canJoinRoom(passengerSocket, `group:${group._id}`), true);
  assert.equal(await canJoinRoom(passengerSocket, `trip:507f1f77bcf86cd799439011`), false);
});

test("partial claims roll back and recovery leaves valid active trips alone", async () => {
  const passenger = await User.create({
    name: "Atomic Rider", email: "atomic-rider@example.com",
    passwordHash: "unused", role: "passenger"
  });
  const driverUser = await User.create({
    name: "Atomic Driver", email: "atomic-driver@example.com",
    passwordHash: "unused", role: "driver"
  });
  const driver = await Driver.create({
    user: driverUser._id, vehicleNumber: "DL-ATOMIC-1", capacity: 4,
    status: "reserved",
    location: { lat: 28.6139, lng: 77.209, heartbeatAt: new Date() }
  });
  const requestDoc = await RideRequest.create({
    passenger: passenger._id, pickup: { lat: 28.61, lng: 77.20 },
    dropoff: { lat: 28.53, lng: 77.39 }, passengers: 1,
    state: "grouped", idempotencyKey: "atomic-request"
  });
  const group = await Group.create({
    requests: [requestDoc._id], state: "claimed", driver: driver._id
  });
  await RideRequest.updateOne({ _id: requestDoc._id }, { $set: { group: group._id } });
  await Driver.updateOne({ _id: driver._id }, { $set: { reservationGroupId: group._id } });
  await Offer.create({ group: group._id, driver: driver._id, expiresAt: new Date(Date.now() + 60000), state: "expired" });

  await assert.rejects(
    () => reserveOffer(group._id, driver._id),
    error => error.statusCode === 409
  );
  assert.equal((await Group.findById(group._id)).state, "claimed");
  assert.equal((await Driver.findById(driver._id)).reservationGroupId.toString(), group._id.toString());

  const validTrip = await Trip.create({
    group: group._id, driver: driver._id, requests: [requestDoc._id],
    state: "in_progress"
  });
  await recoverOrphans();
  assert.equal((await Trip.findById(validTrip._id)).state, "in_progress");

  const assignedPassenger = await User.create({
    name: "Assigned Rider", email: "assigned-rider@example.com",
    passwordHash: "unused", role: "passenger"
  });
  const assignedRequest = await RideRequest.create({
    passenger: assignedPassenger._id, pickup: { lat: 28.61, lng: 77.20 },
    dropoff: { lat: 28.53, lng: 77.39 }, passengers: 1,
    state: "accepted", idempotencyKey: "assigned-request"
  });
  const assignedDriverUser = await User.create({
    name: "Assigned Driver", email: "assigned-driver@example.com",
    passwordHash: "unused", role: "driver"
  });
  const assignedDriver = await Driver.create({
    user: assignedDriverUser._id, vehicleNumber: "DL-ASSIGNED-1",
    capacity: 4, status: "reserved"
  });
  const assignedGroup = await Group.create({
    requests: [assignedRequest._id], state: "trip", driver: assignedDriver._id
  });
  await RideRequest.updateOne({ _id: assignedRequest._id }, { $set: { group: assignedGroup._id } });
  const assignedTrip = await Trip.create({
    group: assignedGroup._id, driver: assignedDriver._id, requests: [assignedRequest._id],
    state: "assigned"
  });
  await recoverOrphans();
  assert.equal((await Trip.findById(assignedTrip._id)).state, "orphaned");
});
