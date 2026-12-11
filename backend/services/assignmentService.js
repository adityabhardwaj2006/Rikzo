const mongoose = require("mongoose");
const Driver = require("../models/Driver");
const RideRequest = require("../models/RideRequest");
const Group = require("../models/Group");
const Trip = require("../models/Trip");
const Offer = require("../models/Offer");
const User = require("../models/User");
const { createDriverRegistry } = require("../../src/driver-registery.js");
const { H3DriverIndex } = require("../../src/h3-driver-index.js");
const { respondToOffer } = require("../../src/offer-response.js");
const { createSimulatorConfig } = require("../../src/simulator-config.js");
const { createSimulatorState } = require("../../src/simulator-state.js");
const tripLifecycle = require("../../src/trip-lifecycle.js");
const { calculateFareSummaries } = require("./fareService.js");
const { toEngineRequest, restoreRoute } = require("./engineAdapter.js");

function conflict(message) {
  return Object.assign(new Error(message), { statusCode: 409 });
}

async function reserveOffer(groupId, driverId) {
  const driverSnapshot = await Driver.findById(driverId);
  if (!driverSnapshot) throw conflict("Vehicle is not available");
  const engineRegistry = createDriverRegistry();
  engineRegistry.add({
    id: String(driverId),
    lat: driverSnapshot.location.lat,
    lng: driverSnapshot.location.lng,
    status: "available",
    capacity: driverSnapshot.capacity,
    headingDeg: 0,
    speedKmh: driverSnapshot.speedKmh || 25,
    lastHeartbeatAt: new Date(driverSnapshot.location.heartbeatAt).getTime(),
    lastTripEndAt: null
  });
  const cfg = createSimulatorConfig();
  const engineResponse = respondToOffer(
    engineRegistry,
    String(driverId),
    String(groupId),
    "accept",
    Date.now(),
    new Map(),
    cfg
  );
  if (!engineResponse.success) throw conflict("Engine rejected offer acceptance");

  const session = await mongoose.startSession();
  try {
    let offer;
    await session.withTransaction(async () => {
      const group = await Group.findOneAndUpdate(
        { _id: groupId, state: "claimed", driver: driverId },
        { $set: { state: "claimed", driver: driverId } },
        { new: true, session }
      );
      if (!group) throw conflict("Group is no longer available");

      const driverClaim = await Driver.findOneAndUpdate(
        { _id: driverId, status: "reserved", reservationGroupId: groupId },
        { $set: { status: "reserved", reservationGroupId: groupId } },
        { new: true, session }
      );
      if (!driverClaim) throw conflict("Vehicle is not available");

      const riderIds = group.requests;
      const riderCount = await RideRequest.countDocuments({
        _id: { $in: riderIds },
        state: "grouped",
        group: groupId
      }).session(session);
      if (riderCount !== riderIds.length) throw conflict("Rider assignment conflict");

      await RideRequest.updateMany(
        { _id: { $in: riderIds } },
        { $set: { state: "accepted", group: groupId } },
        { session }
      );
      offer = await Offer.findOneAndUpdate(
        {
          group: groupId,
          driver: driverId,
          state: "pending",
          expiresAt: { $gt: new Date() }
        },
        { $set: { state: "accepted", respondedAt: new Date() } },
        { new: true, session }
      );
      if (!offer) throw conflict("Offer is not pending");
    });
    return offer;
  } finally {
    await session.endSession();
  }
}

async function rejectOffer(groupId, driverId, response = "reject") {
  if (!["reject", "timeout"].includes(response)) throw new TypeError("Invalid offer response");
  const driverSnapshot = await Driver.findOne({ _id: driverId, status: "reserved", reservationGroupId: groupId });
  if (!driverSnapshot) throw conflict("Vehicle reservation does not match offer");
  const engineRegistry = createDriverRegistry();
  engineRegistry.add({
    id: String(driverId),
    lat: driverSnapshot.location.lat,
    lng: driverSnapshot.location.lng,
    status: "available",
    capacity: driverSnapshot.capacity,
    headingDeg: 0,
    speedKmh: driverSnapshot.speedKmh || 25,
    lastHeartbeatAt: new Date(driverSnapshot.location.heartbeatAt).getTime(),
    lastTripEndAt: null
  });
  const engineResponse = respondToOffer(
    engineRegistry,
    String(driverId),
    String(groupId),
    response,
    Date.now(),
    new Map(),
    createSimulatorConfig()
  );
  if (!engineResponse.success) throw conflict("Engine rejected offer response");

  const session = await mongoose.startSession();
  let offer;
  try {
    await session.withTransaction(async () => {
      offer = await Offer.findOneAndUpdate(
        {
          group: groupId,
          driver: driverId,
          state: "pending",
          expiresAt: response === "timeout" ? { $lte: new Date() } : { $gt: new Date() }
        },
        { $set: { state: response === "timeout" ? "expired" : "rejected", respondedAt: new Date() } },
        { new: true, session }
      );
      if (!offer) throw conflict("Offer is not pending");
      const released = await Driver.updateOne(
        { _id: driverId, status: "reserved", reservationGroupId: groupId },
        { $set: { status: "available", reservationGroupId: null } },
        { session }
      );
      if (!released.modifiedCount) throw conflict("Vehicle reservation changed");
      const reopened = await Group.updateOne(
        { _id: groupId, state: "claimed", driver: driverId },
        { $set: { state: "offering", driver: null } },
        { session }
      );
      if (!reopened.modifiedCount) throw conflict("Group is no longer available");
    });
  } finally {
    await session.endSession();
  }
  return offer;
}

async function startTrip(groupId, driverId) {
  const existing = await Trip.findOne({ group: groupId });
  if (existing) {
    if (String(existing.driver) === String(driverId) && ["started", "in_progress", "completed"].includes(existing.state)) return existing;
    throw conflict("Trip already exists for group");
  }
  const groupSnapshot = await Group.findById(groupId);
  const driverSnapshot = await Driver.findById(driverId);
  if (!groupSnapshot || !driverSnapshot) throw conflict("Group or vehicle not found");
  const requestsSnapshot = await RideRequest.find({ _id: { $in: groupSnapshot.requests } });
  const riders = requestsSnapshot.map(toEngineRequest);
  const route = restoreRoute(groupSnapshot.route, riders);
  if (!route) throw conflict("Group route is unavailable");
  const engineRegistry = createDriverRegistry();
  engineRegistry.add({
    id: String(driverId),
    lat: driverSnapshot.location.lat,
    lng: driverSnapshot.location.lng,
    status: "available",
    capacity: driverSnapshot.capacity,
    headingDeg: 0,
    speedKmh: driverSnapshot.speedKmh || 25,
    lastHeartbeatAt: new Date(driverSnapshot.location.heartbeatAt).getTime(),
    lastTripEndAt: null
  });
  const h3Index = new H3DriverIndex(9);
  h3Index.insert(engineRegistry.get(String(driverId)));
  const state = createSimulatorState({ requests: riders });
  state.activeGroups.set(String(groupId), { riders, route, createdAt: new Date(groupSnapshot.createdAt).getTime() });
  const engineTripResult = tripLifecycle.startTrip({
    state,
    registry: engineRegistry,
    h3Index,
    groupId: String(groupId),
    driverId: String(driverId),
    now: Date.now(),
    groupOfferStates: new Map(),
    cfg: createSimulatorConfig()
  });
  if (!engineTripResult.success) throw conflict(`Engine could not start trip: ${engineTripResult.reason}`);
  const engineTrip = engineTripResult.trip;

  const session = await mongoose.startSession();
  try {
    let trip;
    await session.withTransaction(async () => {
      const group = await Group.findOneAndUpdate(
        { _id: groupId, state: "claimed", driver: driverId },
        { $set: { state: "trip" } },
        { new: true, session }
      );
      if (!group) throw conflict("Group cannot be started");
      const driver = await Driver.findOneAndUpdate(
        { _id: driverId, status: "reserved", reservationGroupId: groupId },
        { $set: { status: "on_trip" } },
        { new: true, session }
      );
      if (!driver) throw conflict("Vehicle is not reserved");
      trip = await Trip.create([{
        group: groupId,
        driver: driverId,
        requests: group.requests,
        state: "started",
        startedAt: new Date(engineTrip.startedAt),
        expectedEndAt: new Date(engineTrip.expectedEndAt),
        lastUpdatedAt: new Date(engineTrip.lastUpdatedAt),
        startLocation: engineTrip.startLocation,
        lastLocation: engineTrip.startLocation,
        waypoints: engineTrip.waypoints,
        totalDistanceKm: engineTrip.totalDistanceKm,
        speedKmh: engineTrip.speedKmh,
        estimatedDurationMs: engineTrip.estimatedDurationMs,
        passengerCount: engineTrip.passengerCount,
        emptyDistanceKm: engineTrip.emptyDistanceKm,
        fareSummaries: calculateFareSummaries(requestsSnapshot, engineTrip.totalDistanceKm)
      }], { session }).then(rows => rows[0]);
      const changed = await RideRequest.updateMany(
        { _id: { $in: group.requests }, state: "accepted" },
        { $set: { state: "started", trip: trip._id } },
        { session }
      );
      if (changed.modifiedCount !== group.requests.length) throw conflict("Group riders are not all accepted");
    });
    return trip;
  } finally {
    await session.endSession();
  }
}

async function loadLifecycleState(tripId, driverId) {
  const tripDoc = await Trip.findOne({ _id: tripId, driver: driverId });
  if (!tripDoc) throw Object.assign(new Error("Trip not found"), { statusCode: 404 });
  const groupDoc = await Group.findById(tripDoc.group);
  const requests = await RideRequest.find({ _id: { $in: tripDoc.requests } });
  const driverDoc = await Driver.findById(driverId);
  if (!groupDoc || !driverDoc || requests.length !== tripDoc.requests.length) {
    throw conflict("Trip state is incomplete");
  }
  const riders = requests.map(toEngineRequest);
  const route = restoreRoute(groupDoc.route, riders);
  if (!route) throw conflict("Trip route is unavailable");
  const engineRegistry = createDriverRegistry();
  engineRegistry.add({
    id: String(driverId),
    lat: driverDoc.location.lat,
    lng: driverDoc.location.lng,
    status: "on_trip",
    capacity: driverDoc.capacity,
    headingDeg: 0,
    speedKmh: tripDoc.speedKmh || driverDoc.speedKmh || 25,
    lastHeartbeatAt: new Date(driverDoc.location.heartbeatAt).getTime(),
    lastTripEndAt: null
  });
  const h3Index = new H3DriverIndex(9);
  h3Index.insert(engineRegistry.get(String(driverId)));
  const state = createSimulatorState({ requests: riders });
  const groupId = String(tripDoc.group);
  const runtimeTrip = {
    id: String(tripDoc._id),
    groupId,
    driverId: String(driverId),
    riders,
    startLocation: tripDoc.startLocation,
    waypoints: tripDoc.waypoints,
    totalDistanceKm: tripDoc.totalDistanceKm,
    speedKmh: tripDoc.speedKmh || 25,
    startedAt: new Date(tripDoc.startedAt).getTime(),
    lastUpdatedAt: new Date(tripDoc.lastUpdatedAt || tripDoc.startedAt).getTime(),
    expectedEndAt: new Date(tripDoc.expectedEndAt).getTime(),
    estimatedDurationMs: tripDoc.estimatedDurationMs,
    distanceTravelledKm: tripDoc.distanceTravelledKm || 0,
    emptyDistanceKm: tripDoc.emptyDistanceKm || 0,
    passengerCount: tripDoc.passengerCount || riders.reduce((sum, rider) => sum + rider.passengers, 0),
    seatCapacity: driverDoc.capacity
  };
  state.activeTrips.set(runtimeTrip.id, runtimeTrip);
  state.driverAssignments.set(String(driverId), groupId);
  state.groupAssignments.set(groupId, String(driverId));
  return { tripDoc, groupDoc, requests, driverDoc, riders, engineRegistry, h3Index, state, runtimeTrip };
}

async function advancePersistentTrip(tripId, driverId, now = Date.now()) {
  const runtime = await loadLifecycleState(tripId, driverId);
  const previousUpdatedAt = runtime.tripDoc.lastUpdatedAt || runtime.tripDoc.startedAt;
  if (now < runtime.runtimeTrip.lastUpdatedAt) {
    return {
      status: runtime.tripDoc.state,
      tripId: String(runtime.tripDoc._id),
      lastLocation: runtime.tripDoc.lastLocation,
      distanceTravelledKm: runtime.tripDoc.distanceTravelledKm || 0,
      remainingDistanceKm: Math.max(0, runtime.tripDoc.totalDistanceKm - (runtime.tripDoc.distanceTravelledKm || 0)),
      speedKmh: runtime.tripDoc.speedKmh,
      totalDistanceKm: runtime.tripDoc.totalDistanceKm,
      expectedEndAt: runtime.tripDoc.expectedEndAt,
      fareSummaries: runtime.tripDoc.fareSummaries
    };
  }
  const engineResult = tripLifecycle.advanceTrip({
    state: runtime.state,
    registry: runtime.engineRegistry,
    h3Index: runtime.h3Index,
    tripId: runtime.runtimeTrip.id,
    now
  });
  if (!engineResult.success) throw conflict("Trip could not advance");
  if (engineResult.completedAt !== undefined) {
    const completed = await completePersistentTrip(runtime, now);
    return {
      status: "completed",
      tripId: String(runtime.tripDoc._id),
      completedAt: new Date(now),
      lastLocation: completed.lastLocation,
      distanceTravelledKm: completed.distanceTravelledKm,
      fareSummaries: completed.fareSummaries
    };
  }
  const lastLocation = runtime.engineRegistry.get(String(driverId));
  const distanceTravelledKm = runtime.runtimeTrip.distanceTravelledKm || 0;
  const updated = await Trip.findOneAndUpdate(
    { _id: tripId, driver: driverId, state: { $in: ["started", "in_progress"] }, lastUpdatedAt: previousUpdatedAt },
    {
      $set: {
        state: "in_progress",
        lastUpdatedAt: new Date(now),
        lastLocation: { lat: lastLocation.lat, lng: lastLocation.lng },
        distanceTravelledKm,
        fareSummaries: calculateFareSummaries(runtime.requests, distanceTravelledKm)
      }
    },
    { new: true }
  );
  if (!updated) throw conflict("Trip was concurrently advanced");
  return {
    status: "in_progress",
    tripId: String(updated._id),
    lastLocation: updated.lastLocation,
    distanceTravelledKm: updated.distanceTravelledKm,
    remainingDistanceKm: Math.max(0, updated.totalDistanceKm - updated.distanceTravelledKm),
    speedKmh: updated.speedKmh,
    totalDistanceKm: updated.totalDistanceKm,
    expectedEndAt: updated.expectedEndAt,
    fareSummaries: updated.fareSummaries
  };
}

async function completePersistentTrip(runtime, now = Date.now()) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const completed = await Trip.updateOne(
        { _id: runtime.tripDoc._id, state: { $in: ["started", "in_progress"] }, expectedEndAt: { $lte: new Date(now) } },
        { $set: {
          state: "completed",
          completedAt: new Date(now),
          lastUpdatedAt: new Date(now),
          lastLocation: runtime.tripDoc.waypoints.at(-1),
          distanceTravelledKm: runtime.tripDoc.totalDistanceKm,
          fareSummaries: calculateFareSummaries(runtime.requests, runtime.tripDoc.totalDistanceKm)
        } },
        { session }
      );
      if (!completed.modifiedCount) throw conflict("Trip cannot be completed yet");
      const driver = await Driver.updateOne(
        { _id: runtime.driverDoc._id, status: "on_trip", reservationGroupId: runtime.tripDoc.group },
        { $set: { status: "available", reservationGroupId: null, lastTripEndAt: new Date(now), "location.lat": runtime.tripDoc.waypoints.at(-1).lat, "location.lng": runtime.tripDoc.waypoints.at(-1).lng, "location.heartbeatAt": new Date(now) } },
        { session }
      );
      if (!driver.modifiedCount) throw conflict("Driver assignment changed");
      await RideRequest.updateMany(
        { _id: { $in: runtime.tripDoc.requests }, state: "started", trip: runtime.tripDoc._id },
        { $set: { state: "completed" } },
        { session }
      );
      const releasedPassengers = await User.updateMany(
        { _id: { $in: runtime.requests.map(request => request.passenger) }, activeGroupId: runtime.tripDoc.group },
        { $set: { activeGroupId: null } },
        { session }
      );
      if (releasedPassengers.modifiedCount !== new Set(runtime.requests.map(request => String(request.passenger))).size) {
        throw conflict("Passenger group reservation changed");
      }
      await Group.updateOne({ _id: runtime.tripDoc.group, state: "trip" }, { $set: { state: "completed" } }, { session });
    });
  } finally {
    await session.endSession();
  }
  return Trip.findById(runtime.tripDoc._id);
}

async function cancelPersistentTrip(tripId, driverId, reason = "driver_cancelled") {
  const runtime = await loadLifecycleState(tripId, driverId);
  const aborted = tripLifecycle.abortTrip({
    state: runtime.state,
    registry: runtime.engineRegistry,
    tripId: runtime.runtimeTrip.id,
    now: Date.now(),
    reason
  });
  if (!aborted.success) throw conflict("Trip could not be cancelled");
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const trip = await Trip.updateOne(
        { _id: tripId, driver: driverId, state: { $in: ["started", "in_progress"] } },
        { $set: { state: "cancelled", completedAt: new Date(), cancelReason: reason } },
        { session }
      );
      if (!trip.modifiedCount) throw conflict("Trip is no longer active");
      const driver = await Driver.updateOne(
        { _id: driverId, status: "on_trip", reservationGroupId: runtime.tripDoc.group },
        { $set: { status: "available", reservationGroupId: null } },
        { session }
      );
      if (!driver.modifiedCount) throw conflict("Driver assignment changed");
      await RideRequest.updateMany({ _id: { $in: runtime.tripDoc.requests }, state: "started" }, { $set: { state: "cancelled" } }, { session });
      await User.updateMany(
        { _id: { $in: runtime.requests.map(request => request.passenger) }, activeGroupId: runtime.tripDoc.group },
        { $set: { activeGroupId: null } },
        { session }
      );
      await Group.updateOne({ _id: runtime.tripDoc.group, state: "trip" }, { $set: { state: "dissolved", dissolveReason: reason } }, { session });
    });
  } finally {
    await session.endSession();
  }
  return Trip.findById(tripId);
}

async function dissolveGroup(groupId, reason) {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const group = await Group.findOneAndUpdate(
        { _id: groupId, state: { $in: ["forming", "offering", "claimed"] } },
        { $set: { state: "dissolved", dissolveReason: reason } },
        { new: true, session }
      );
      if (!group) throw conflict("Group cannot be dissolved");
      await RideRequest.updateMany(
        { _id: { $in: group.requests }, state: { $in: ["grouped", "offered"] } },
        { $set: { state: "pending", group: null } },
        { session }
      );
      await User.updateMany(
        { activeGroupId: group._id },
        { $set: { activeGroupId: null } },
        { session }
      );
      if (group.driver) {
        await Driver.updateOne(
          { _id: group.driver, reservationGroupId: groupId },
          { $set: { status: "available", reservationGroupId: null } },
          { session }
        );
      }
      await Offer.updateMany({ group: groupId, state: "pending" }, { $set: { state: "cancelled" } }, { session });
    });
  } finally {
    await session.endSession();
  }
}

async function cancelRideRequest(requestId, passengerId) {
  const session = await mongoose.startSession();
  let request;
  try {
    await session.withTransaction(async () => {
      request = await RideRequest.findOneAndUpdate(
        { _id: requestId, passenger: passengerId, state: { $in: ["pending", "grouped", "offered"] } },
        { $set: { state: "cancelled", cancelledAt: new Date() } },
        { new: true, session }
      );
      if (!request) throw conflict("Request cannot be cancelled in its current state");
      if (!request.group) return;

      const group = await Group.findOneAndUpdate(
        { _id: request.group, state: { $in: ["forming", "offering", "claimed"] } },
        { $set: { state: "dissolved", dissolveReason: "rider_cancelled" } },
        { new: true, session }
      );
      if (!group) return;
      await RideRequest.updateMany(
        { _id: { $in: group.requests, $ne: request._id }, state: { $in: ["grouped", "offered"] } },
        { $set: { state: "pending", group: null } },
        { session }
      );
      await User.updateMany(
        { activeGroupId: group._id },
        { $set: { activeGroupId: null } },
        { session }
      );
      if (group.driver) {
        await Driver.updateOne(
          { _id: group.driver, status: "reserved", reservationGroupId: group._id },
          { $set: { status: "available", reservationGroupId: null } },
          { session }
        );
      }
      await Offer.updateMany({ group: group._id, state: "pending" }, { $set: { state: "cancelled", respondedAt: new Date() } }, { session });
    });
  } finally {
    await session.endSession();
  }
  return request;
}

async function recoverOrphans() {
  const orphanTrips = await Trip.find({ state: "assigned" });
  for (const trip of orphanTrips) {
    const session = await mongoose.startSession();
    try {
      await session.withTransaction(async () => {
        await Trip.updateOne({ _id: trip._id, state: "assigned" }, { $set: { state: "orphaned" } }, { session });
        await RideRequest.updateMany({ _id: { $in: trip.requests }, state: { $in: ["accepted", "started"] } }, { $set: { state: "pending", trip: null, group: null } }, { session });
        await User.updateMany({ activeGroupId: trip.group }, { $set: { activeGroupId: null } }, { session });
        await Group.updateOne({ _id: trip.group, state: { $in: ["claimed", "trip"] } }, { $set: { state: "dissolved", driver: null, dissolveReason: "server_crash_recovery" } }, { session });
        await Driver.updateOne({ _id: trip.driver, reservationGroupId: trip.group, status: { $in: ["reserved", "on_trip"] } }, { $set: { status: "available", reservationGroupId: null } }, { session });
      });
    } finally {
      await session.endSession();
    }
  }
  return orphanTrips.length;
}

async function synchronizePassengerGroupLeases() {
  const activeGroups = await Group.find({
    state: { $in: ["forming", "offering", "claimed", "trip"] }
  }).select("_id requests");
  const activeGroupIds = activeGroups.map(group => group._id);
  const passengerGroups = new Map();
  for (const group of activeGroups) {
    const requests = await RideRequest.find({ _id: { $in: group.requests } }).select("passenger");
    for (const request of requests) {
      const passengerId = String(request.passenger);
      const priorGroupId = passengerGroups.get(passengerId);
      if (priorGroupId && priorGroupId !== String(group._id)) {
        throw new Error(`Passenger ${passengerId} belongs to multiple active groups; resolve the records before startup`);
      }
      passengerGroups.set(passengerId, String(group._id));
    }
  }

  await User.updateMany(
    { activeGroupId: { $nin: activeGroupIds } },
    { $set: { activeGroupId: null } }
  );
  for (const [passengerId, groupId] of passengerGroups) {
    const result = await User.updateOne(
      { _id: passengerId, role: "passenger" },
      { $set: { activeGroupId: groupId } }
    );
    if (!result.matchedCount) {
      throw new Error(`Could not restore active group lease for passenger ${passengerId}`);
    }
  }
  return passengerGroups.size;
}

module.exports = {
  reserveOffer, rejectOffer, startTrip, advancePersistentTrip, cancelPersistentTrip,
  dissolveGroup, cancelRideRequest, recoverOrphans, synchronizePassengerGroupLeases, conflict
};
