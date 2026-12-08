const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const mongoose = require("mongoose");
const User = require("../models/User");
const Driver = require("../models/Driver");
const RideRequest = require("../models/RideRequest");
const Group = require("../models/Group");
const Offer = require("../models/Offer");
const Trip = require("../models/Trip");

let replset;
let processes = [];

async function waitHealth(port) {
  for (let i = 0; i < 40; i++) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/health`);
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Server on port ${port} did not start`);
}

function startProcess(port) {
  const child = spawn(process.execPath, ["server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      MONGODB_URI: replset.getUri(),
      JWT_SECRET: "integration-test-secret",
      NODE_ENV: "test",
      RIKZO_AUTO_DISPATCH_ENABLED: "true",
      PORT: String(port)
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  processes.push(child);
  return child;
}

test.before(async () => {
  replset = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await replset.waitUntilRunning();
  await mongoose.connect(replset.getUri());
});

test.after(async () => {
  for (const child of processes) {
    if (!child.killed) child.kill("SIGTERM");
  }
  await mongoose.disconnect();
  await replset.stop();
});

test("two processes handle concurrent idempotency and simultaneous offers", { timeout: 120000 }, async () => {
  const p1 = startProcess(4101);
  const p2 = startProcess(4102);
  await Promise.all([waitHealth(4101), waitHealth(4102)]);

  const passenger = await fetch("http://127.0.0.1:4101/api/auth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Concurrent Rider", email: "concurrent@example.com", password: "Password123!", role: "passenger" })
  }).then(r => r.json());
  assert.ok(passenger.token);

  const unique = Array.from({ length: 300 }, (_, i) => i);
  const results = await Promise.all(unique.map(i => fetch(`http://127.0.0.1:${i % 2 ? 4101 : 4102}/api/requests`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${passenger.token}`, "idempotency-key": `idem-${i}` },
    body: JSON.stringify({
      pickup: { lat: 28.6139 + i * 0.00001, lng: 77.2090 },
      dropoff: { lat: 28.5355, lng: 77.3910 },
      passengers: 1
    })
  })));
  assert.ok(results.every(r => r.status === 201));
  assert.equal(await RideRequest.countDocuments({}), 300);
  const passengerUser = await User.findOne({ email: "concurrent@example.com" });
  assert.ok(passengerUser.activeGroupId);
  assert.equal(await Group.countDocuments({ _id: passengerUser.activeGroupId, requests: { $in: await RideRequest.find({ passenger: passengerUser._id }).distinct("_id") } }), 1);

  const duplicate = await Promise.all([
    fetch("http://127.0.0.1:4101/api/requests", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${passenger.token}`, "idempotency-key": "same-key" },
      body: JSON.stringify({ pickup: { lat: 28.61, lng: 77.20 }, dropoff: { lat: 28.53, lng: 77.39 } })
    }),
    fetch("http://127.0.0.1:4102/api/requests", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${passenger.token}`, "idempotency-key": "same-key" },
      body: JSON.stringify({ pickup: { lat: 28.61, lng: 77.20 }, dropoff: { lat: 28.53, lng: 77.39 } })
    })
  ]);
  const duplicateBodies = await Promise.all(duplicate.map(r => r.json()));
  assert.equal(String(duplicateBodies[0]._id), String(duplicateBodies[1]._id));
  assert.equal(await RideRequest.countDocuments({ idempotencyKey: "same-key" }), 1);

  const driverAuth = await fetch("http://127.0.0.1:4101/api/auth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Concurrent Driver", email: "concurrent-driver@example.com", password: "Password123!", role: "driver", vehicleNumber: "DL-C-1", capacity: 4 })
  }).then(r => r.json());
  const driver = await Driver.findOne({ vehicleNumber: "DL-C-1" });
  const secondDriverAuth = await fetch("http://127.0.0.1:4102/api/auth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Concurrent Driver Two", email: "concurrent-driver-two@example.com", password: "Password123!", role: "driver", vehicleNumber: "DL-C-2", capacity: 4 })
  }).then(r => r.json());
  const secondDriver = await Driver.findOne({ vehicleNumber: "DL-C-2" });
  const batchGroups = [];
  for (let i = 0; i < 2; i++) {
    const batchRider = await User.create({
      name: `Batch Rider ${i}`, email: `batch-rider-${i}@example.com`,
      passwordHash: "unused", role: "passenger"
    });
    const batchRequest = await RideRequest.create({
      passenger: batchRider._id, pickup: { lat: 28.6139, lng: 77.209 },
      dropoff: { lat: 28.5355, lng: 77.391 }, passengers: 1, share: false,
      idempotencyKey: `batch-request-${i}`
    });
    const batchGroup = await Group.create({
      requests: [batchRequest._id], state: "offering", pickup: batchRequest.pickup, dropoff: batchRequest.dropoff
    });
    await RideRequest.updateOne({ _id: batchRequest._id }, { $set: { state: "grouped", group: batchGroup._id } });
    await User.updateOne({ _id: batchRider._id }, { $set: { activeGroupId: batchGroup._id } });
    batchGroups.push({ group: batchGroup, request: batchRequest, rider: batchRider });
  }
  const batchDrivers = [driver, secondDriver];
  await Driver.updateMany(
    { _id: { $in: batchDrivers.map(value => value._id) } },
    { $set: {
      status: "available", reservationGroupId: null,
      location: { lat: 28.6139, lng: 77.209, heartbeatAt: new Date() }
    } }
  );
  const groupRuns = await Promise.all([
    fetch("http://127.0.0.1:4101/api/drivers/groups/form", {
      method: "POST", headers: { authorization: `Bearer ${driverAuth.token}` }
    }),
    fetch("http://127.0.0.1:4102/api/drivers/groups/form", {
      method: "POST", headers: { authorization: `Bearer ${secondDriverAuth.token}` }
    })
  ]);
  assert.ok(groupRuns.every(response => response.status === 200));
  const batchAssignedGroups = await Group.find({
    _id: { $in: batchGroups.map(value => value.group._id) },
    state: "claimed"
  });
  assert.equal(batchAssignedGroups.length, 2);
  assert.equal(new Set(batchAssignedGroups.map(value => String(value.driver))).size, 2);
  for (const { group: batchGroup, rider: batchRider } of batchGroups) {
    assert.equal(String((await User.findById(batchRider._id)).activeGroupId), String(batchGroup._id));
    assert.equal(await Group.countDocuments({
      requests: { $in: await RideRequest.find({ passenger: batchRider._id }).distinct("_id") },
      state: { $in: ["forming", "offering", "claimed", "trip"] }
    }), 1);
  }
  for (const batchDriver of batchDrivers) {
    assert.equal(await Group.countDocuments({
      driver: batchDriver._id,
      state: { $in: ["forming", "offering", "claimed", "trip"] }
    }), 1);
  }

  const rider = await User.create({
    name: "Offer Rider", email: "offer-rider@example.com",
    passwordHash: "unused", role: "passenger"
  });
  const requestDoc = await RideRequest.create({ passenger: rider._id, pickup: { lat: 28.61, lng: 77.20 }, dropoff: { lat: 28.53, lng: 77.39 }, passengers: 1, share: true, idempotencyKey: "offer-rider" });
  const group = await Group.create({ requests: [requestDoc._id], state: "offering", pickup: requestDoc.pickup, dropoff: requestDoc.dropoff });
  await RideRequest.updateOne({ _id: requestDoc._id }, { $set: { state: "grouped", group: group._id } });
  await User.updateOne({ _id: rider._id }, { $set: { activeGroupId: group._id } });
  const offerDriverAuth = await fetch("http://127.0.0.1:4101/api/auth/register", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Offer Driver", email: "offer-driver@example.com", password: "Password123!", role: "driver", vehicleNumber: "DL-OFFER-1", capacity: 4 })
  }).then(r => r.json());
  const offerDriver = await Driver.findOne({ vehicleNumber: "DL-OFFER-1" });
  await Group.updateOne({ _id: group._id }, { $set: { state: "claimed", driver: offerDriver._id } });
  await Driver.updateOne({ _id: offerDriver._id }, { $set: {
    status: "reserved",
    reservationGroupId: group._id,
    location: { lat: 28.6139, lng: 77.209, heartbeatAt: new Date() }
  } });
  const offer = await Offer.create({ group: group._id, driver: offerDriver._id, expiresAt: new Date(Date.now() + 300000) });

  const acceptResults = await Promise.all([
    fetch(`http://127.0.0.1:4101/api/drivers/offers/${offer._id}/accept`, { method: "POST", headers: { authorization: `Bearer ${offerDriverAuth.token}` } }),
    fetch(`http://127.0.0.1:4102/api/drivers/offers/${offer._id}/accept`, { method: "POST", headers: { authorization: `Bearer ${offerDriverAuth.token}` } })
  ]);
  const statuses = acceptResults.map(r => r.status).sort();
  assert.deepEqual(statuses, [200, 409]);

  assert.equal(await Driver.countDocuments({ status: "reserved", reservationGroupId: group._id }), 1);
  assert.equal(await Group.countDocuments({ driver: offerDriver._id, state: { $in: ["forming", "offering", "claimed", "trip"] } }), 1);
  assert.equal(await RideRequest.countDocuments({ passenger: rider._id, state: { $in: ["grouped", "offered", "accepted", "started"] } }), 1);

  const validActiveTrip = await Trip.create({
    group: group._id, driver: offerDriver._id, requests: [requestDoc._id], state: "in_progress"
  });
  const orphanPassenger = await User.create({
    name: "Orphan Rider", email: "orphan-rider@example.com",
    passwordHash: "unused", role: "passenger"
  });
  const orphanRequest = await RideRequest.create({
    passenger: orphanPassenger._id, pickup: { lat: 28.61, lng: 77.20 },
    dropoff: { lat: 28.53, lng: 77.39 }, passengers: 1,
    state: "accepted", idempotencyKey: "orphan-rider"
  });
  const orphanGroup = await Group.create({
    requests: [orphanRequest._id], state: "trip", driver: driver._id
  });
  await RideRequest.updateOne({ _id: orphanRequest._id }, { $set: { group: orphanGroup._id } });
  const orphanDriver = await Driver.create({
    user: await User.create({
      name: "Orphan Driver", email: "orphan-driver@example.com",
      passwordHash: "unused", role: "driver"
    }).then(user => user._id),
    vehicleNumber: "DL-ORPHAN-1", capacity: 4,
    status: "reserved",
    reservationGroupId: orphanGroup._id
  });
  await orphanGroup.updateOne({ $set: { driver: orphanDriver._id } });
  await Trip.create({
    group: orphanGroup._id, driver: orphanDriver._id, requests: [orphanRequest._id], state: "assigned"
  });
  p1.kill("SIGTERM");
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal((await Trip.findById(validActiveTrip._id)).state, "in_progress");
  const p3 = startProcess(4103);
  await waitHealth(4103);
  await new Promise(resolve => setTimeout(resolve, 500));
  const orphanTrip = await Trip.findOne({ group: orphanGroup._id });
  assert.ok(orphanTrip);
  assert.equal(orphanTrip.state, "orphaned");
  assert.equal((await RideRequest.findById(orphanRequest._id)).state, "pending");
  assert.equal((await Driver.findById(orphanDriver._id)).status, "available");
  assert.equal((await Trip.findById(validActiveTrip._id)).state, "in_progress");
});
