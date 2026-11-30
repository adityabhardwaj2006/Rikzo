const fs = require("node:fs");
const path = require("node:path");
const mongoose = require("mongoose");
const { formGroup, groupCompatible } = require("../../src/grouping.js");
const { bestDropRoute } = require("../../src/route-order.js");
const { dispatchGroup } = require("../../src/dispatch.js");
const { assignMinimumCost } = require("../../src/batch-assignment.js");
const { createSimulatorConfig } = require("../../src/simulator-config.js");
const { buildRoadGraph } = require("../../src/routing/osm-import.js");
const { createGraphEta } = require("../../src/routing/graph-eta.js");
const { calculateMetrics } = require("../../src/metrics.js");
const { toEngineRequest, serializeRoute, restoreRoute } = require("./engineAdapter");
const Driver = require("../models/Driver");
const RideRequest = require("../models/RideRequest");
const Group = require("../models/Group");
const Offer = require("../models/Offer");
const Trip = require("../models/Trip");
const User = require("../models/User");
const { advancePersistentTrip, rejectOffer } = require("./assignmentService");

class EngineService {
  constructor({ registry, io = null }) {
    this.registry = registry;
    this.io = io;
    this.groupOfferStates = new Map();
    this.etaProvider = this.loadGraphEta();
    this.cfg = createSimulatorConfig({
      graphEtaProvider: this.etaProvider,
      graphGroupRouteChecks: false,
      graphShortlistK: 5
    });
    this.timer = null;
    this.pendingRun = null;
  }

  loadGraphEta() {
    const graphPath = process.env.RIKZO_OSM_FILE ||
      path.resolve(__dirname, "../../data/osm/delhi-bounded.osm.gz");
    if (!fs.existsSync(graphPath)) return null;
    const { graph } = buildRoadGraph(graphPath);
    return createGraphEta(graph, { maxDistanceKm: 1 });
  }

  setSocketServer(io) { this.io = io; }

  async refreshRegistry() {
    const drivers = await Driver.find({});
    this.registry.clear();
    for (const driver of drivers) this.registry.upsert(driver);
  }

  emitToGroup(group, event, payload) {
    if (!this.io) return;
    this.io.to(`group:${group._id}`).emit(event, payload);
    for (const requestId of group.requests || []) {
      this.io.to(`request:${requestId}`).emit(event, payload);
    }
    if (group.driver) this.io.to(`vehicle:${group.driver}`).emit(event, payload);
  }

  engineCfg(overrides = {}) {
    return {
      ...this.cfg,
      h3Index: this.registry.spatialIndex,
      ...overrides
    };
  }

  async createGroup(requests) {
    if (!requests.length) return null;
    const passengerIds = requests.map(request => String(request.passenger));
    if (new Set(passengerIds).size !== passengerIds.length) return null;
    const riders = requests.map(toEngineRequest);
    if (!groupCompatible(riders)) return null;
    const route = bestDropRoute(this.cfg.hub, riders, this.cfg);
    if (!route) return null;

    const session = await mongoose.startSession();
    let group;
    try {
      await session.withTransaction(async () => {
        const claimed = [];
        for (const request of requests) {
          const value = await RideRequest.findOneAndUpdate(
            { _id: request._id, state: "pending", group: null },
            { $set: { state: "grouped" } },
            { new: true, session }
          );
          if (value) claimed.push(value);
        }
        if (claimed.length !== requests.length) {
          throw Object.assign(new Error("Ride request was concurrently claimed"), { statusCode: 409 });
        }
        group = await Group.create([{
          requests: claimed.map(request => request._id),
          state: "offering",
          pickup: claimed[0].pickup,
          dropoff: claimed[0].dropoff,
          route: serializeRoute(route)
        }], { session }).then(rows => rows[0]);
        for (const passengerId of passengerIds) {
          const passenger = await User.updateOne(
            { _id: passengerId, role: "passenger", activeGroupId: null },
            { $set: { activeGroupId: group._id } },
            { session }
          );
          if (!passenger.modifiedCount) {
            throw Object.assign(new Error("Passenger already belongs to an active group"), { statusCode: 409 });
          }
        }
        await RideRequest.updateMany(
          { _id: { $in: claimed.map(request => request._id) }, state: "grouped", group: null },
          { $set: { group: group._id } },
          { session }
        );
      });
    } finally {
      await session.endSession();
    }
    this.emitToGroup(group, "group:formed", { groupId: String(group._id), requestIds: group.requests.map(String) });
    return group;
  }

  async cancelExpiredFallbacks(now) {
    const expired = await RideRequest.find({
      state: "pending",
      share: true,
      fallbackChoice: "cancel",
      createdAt: { $lte: new Date(now - this.cfg.holdMaxSec * 1000) }
    }).limit(100);
    for (const request of expired) {
      const result = await RideRequest.updateOne(
        { _id: request._id, state: "pending", group: null },
        { $set: { state: "cancelled", cancelledAt: new Date(now) } }
      );
      if (result.modifiedCount && this.io) {
        this.io.to(`request:${request._id}`).emit("request:cancelled", { requestId: String(request._id), reason: "fallback_timeout" });
      }
    }
  }

  async formPendingGroups(now = Date.now()) {
    await this.cancelExpiredFallbacks(now);
    const activePassengers = await User.distinct("_id", { activeGroupId: { $ne: null } });
    const passengerFilter = activePassengers.length ? { passenger: { $nin: activePassengers } } : {};
    const solo = await RideRequest.find({ ...passengerFilter, state: "pending", share: false }).sort({ createdAt: 1 }).limit(100);
    for (const request of solo) {
      try { await this.createGroup([request]); }
      catch (error) { if (error.statusCode !== 409) throw error; }
    }

    const pending = await RideRequest.find({ ...passengerFilter, state: "pending", share: true }).sort({ createdAt: 1 }).limit(100);
    const fallbackSolo = pending.filter(request =>
      request.fallbackChoice === "solo" &&
      now - new Date(request.createdAt).getTime() >= this.cfg.holdMaxSec * 1000
    );
    for (const request of fallbackSolo) {
      try { await this.createGroup([request]); }
      catch (error) { if (error.statusCode !== 409) throw error; }
    }
    const pool = pending
      .filter(request => !fallbackSolo.some(soloRequest => String(soloRequest._id) === String(request._id)))
      .map(toEngineRequest);
    const groupingCfg = { ...this.cfg, minGroupPassengers: this.cfg.minGroupPassengers };
    while (pool.length) {
      const selected = formGroup(pool, now, groupingCfg);
      if (!selected) break;
      const selectedIds = new Set(selected.map(rider => rider.id));
      const docs = pending.filter(request => selectedIds.has(String(request._id)));
      try { await this.createGroup(docs); }
      catch (error) { if (error.statusCode !== 409) throw error; }
      for (let i = pool.length - 1; i >= 0; i--) {
        if (selectedIds.has(pool[i].id)) pool.splice(i, 1);
      }
    }
  }

  async persistedEngineGroup(group) {
    const requests = await RideRequest.find({ _id: { $in: group.requests } });
    const riders = requests.map(toEngineRequest);
    const route = restoreRoute(group.route, riders) || bestDropRoute(this.cfg.hub, riders, this.cfg);
    if (!route) return null;
    return { id: String(group._id), riders, route, createdAt: new Date(group.createdAt).getTime() };
  }

  async dispatchOfferingGroups() {
    await this.refreshRegistry();
    const groups = await Group.find({ state: "offering" }).sort({ createdAt: 1 }).limit(100);
    const candidates = [];
    for (const group of groups) {
      const engineGroup = await this.persistedEngineGroup(group);
      if (!engineGroup) continue;
      const prior = await Offer.find({ group: group._id, state: { $in: ["rejected", "expired"] } }).select("driver");
      const excludedDriverIds = prior.map(offer => String(offer.driver));
      const result = dispatchGroup(
        this.registry.engine,
        engineGroup.riders,
        Date.now(),
        this.engineCfg({ groupId: String(group._id), excludedDriverIds })
      );
      if (result.offers.length) candidates.push({ group, engineGroup, offers: result.offers });
    }
    if (!candidates.length) return [];

    const driverIds = [...new Set(candidates.flatMap(item => item.offers.map(offer => offer.driverId)))];
    const costs = candidates.map(item => driverIds.map(driverId => {
      const offer = item.offers.find(value => value.driverId === driverId);
      return offer ? 100 - offer.totalScore : null;
    }));
    const assignments = assignMinimumCost(costs);
    const created = [];
    for (const assignment of assignments) {
      const candidate = candidates[assignment.rowIndex];
      const driverId = driverIds[assignment.columnIndex];
      try {
        const offer = await this.claimAndOffer(candidate.group, driverId);
        if (offer) created.push(offer);
      } catch (error) {
        if (error.statusCode !== 409) throw error;
      }
    }
    return created;
  }

  async claimAndOffer(group, driverId) {
    const session = await mongoose.startSession();
    let offer;
    let driver;
    const expectedDriver = this.registry.get(String(driverId));
    if (!expectedDriver) throw Object.assign(new Error("Driver location snapshot is unavailable"), { statusCode: 409 });
    try {
      await session.withTransaction(async () => {
        const claimedGroup = await Group.findOneAndUpdate(
          { _id: group._id, state: "offering", driver: null },
          { $set: { state: "claimed", driver: driverId, dispatchedAt: new Date() } },
          { new: true, session }
        );
        if (!claimedGroup) throw Object.assign(new Error("Group already assigned"), { statusCode: 409 });
        driver = await Driver.findOneAndUpdate(
          {
            _id: driverId,
            status: "available",
            reservationGroupId: null,
            "location.lat": expectedDriver.lat,
            "location.lng": expectedDriver.lng,
            "location.heartbeatAt": {
              $eq: new Date(expectedDriver.lastHeartbeatAt),
              $gte: new Date(Date.now() - this.cfg.maxHeartbeatAgeMs)
            }
          },
          { $set: { status: "reserved", reservationGroupId: claimedGroup._id } },
          { new: true, session }
        );
        if (!driver) throw Object.assign(new Error("Driver is no longer available"), { statusCode: 409 });
        const riderCount = await RideRequest.countDocuments({
          _id: { $in: claimedGroup.requests },
          state: "grouped",
          group: claimedGroup._id
        }).session(session);
        if (riderCount !== claimedGroup.requests.length) {
          throw Object.assign(new Error("Group members changed"), { statusCode: 409 });
        }
        offer = await Offer.create([{
          group: claimedGroup._id,
          driver: driver._id,
          expiresAt: new Date(Date.now() + this.cfg.offerTimeoutSec * 1000)
        }], { session }).then(rows => rows[0]);
      });
    } finally {
      await session.endSession();
    }
    this.registry.upsert(driver);
    this.emitToGroup(group, "offer:created", { groupId: String(group._id), driverId: String(driverId), offerId: String(offer._id), expiresAt: offer.expiresAt });
    if (this.io) this.io.to(`vehicle:${driverId}`).emit("offer:received", { offerId: String(offer._id), groupId: String(group._id), expiresAt: offer.expiresAt });
    return offer;
  }

  async processPending() {
    if (this.pendingRun) return this.pendingRun;
    this.pendingRun = (async () => {
      await this.formPendingGroups(Date.now());
      return this.dispatchOfferingGroups();
    })().finally(() => {
      this.pendingRun = null;
    });
    return this.pendingRun;
  }

  startScheduler(intervalMs = 3000) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.processPending().catch(error => console.error(`Engine dispatch tick failed: ${error.message}`));
      this.expireOffers().catch(error => console.error(`Offer expiry tick failed: ${error.message}`));
      this.advanceTrips().catch(error => console.error(`Trip lifecycle tick failed: ${error.message}`));
    }, intervalMs);
    this.timer.unref();
  }

  stopScheduler() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async expireOffers(now = new Date()) {
    const expired = await Offer.find({ state: "pending", expiresAt: { $lte: now } }).limit(100);
    for (const offer of expired) {
      try {
        await rejectOffer(offer.group, offer.driver, "timeout");
        const group = await Group.findById(offer.group);
        if (group) this.emitToGroup(group, "offer:expired", { offerId: String(offer._id), groupId: String(offer.group) });
      } catch (error) {
        if (error.statusCode !== 409) throw error;
      }
    }
    if (expired.length) await this.dispatchOfferingGroups();
    return expired.length;
  }

  async advanceTrips(now = Date.now()) {
    const active = await Trip.find({ state: { $in: ["started", "in_progress"] } }).limit(100);
    for (const trip of active) {
      try {
        const result = await advancePersistentTrip(trip._id, trip.driver, now);
        if (this.io) {
          this.io.to(`trip:${trip._id}`).emit("trip:updated", result);
          this.io.to(`vehicle:${trip.driver}`).emit("trip:updated", result);
        }
      } catch (error) {
        if (error.statusCode !== 409) throw error;
      }
    }
    return active.length;
  }

  async metrics() {
    const [requestDocs, groupDocs, tripDocs, offerDocs, driverDocs] = await Promise.all([
      RideRequest.find({}),
      Group.find({ state: { $in: ["trip", "completed"] } }),
      Trip.find({}),
      Offer.find({}),
      Driver.find({})
    ]);
    const requestsById = new Map(requestDocs.map(request => [String(request._id), toEngineRequest(request)]));
    const dispatchedGroups = [];
    for (const group of groupDocs) {
      const riders = group.requests.map(id => requestsById.get(String(id))).filter(Boolean);
      const route = restoreRoute(group.route, riders);
      if (!route || riders.length !== group.requests.length) continue;
      dispatchedGroups.push({
        riders,
        route,
        dispatchedAt: new Date(group.dispatchedAt || group.createdAt).getTime(),
        groupId: String(group._id)
      });
    }
    const events = [];
    for (const group of groupDocs) {
      events.push({ type: "group_ready_for_dispatch", groupId: String(group._id), at: new Date(group.createdAt).getTime() });
    }
    for (const offer of offerDocs) {
      events.push({ type: "offered", groupId: String(offer.group), at: new Date(offer.createdAt).getTime() });
    }
    for (const trip of tripDocs) {
      if (trip.startedAt) {
        events.push({
          type: "trip_started",
          groupId: String(trip.group),
          tripId: String(trip._id),
          at: new Date(trip.startedAt).getTime()
        });
      }
      if (trip.state === "completed" && trip.completedAt) {
        events.push({
          type: "completed",
          groupId: String(trip.group),
          tripId: String(trip._id),
          driverId: String(trip.driver),
          requestIds: trip.requests.map(String),
          totalDistanceKm: trip.totalDistanceKm || 0,
          emptyDistanceKm: trip.emptyDistanceKm || 0,
          passengerCount: trip.passengerCount || 0,
          seatCapacity: driverDocs.find(driver => String(driver._id) === String(trip.driver))?.capacity || this.cfg.capacity,
          actualDurationMs: new Date(trip.completedAt).getTime() - new Date(trip.startedAt).getTime(),
          at: new Date(trip.completedAt).getTime()
        });
      }
    }
    const requestStates = new Map(requestDocs.map(request => [
      String(request._id),
      { status: request.state, groupId: request.group ? String(request.group) : null }
    ]));
    for (const request of requestDocs.filter(doc => doc.state === "completed")) {
      const trip = tripDocs.find(value => value.requests.some(id => String(id) === String(request._id)));
      if (trip) requestStates.get(String(request._id)).groupId = String(trip.group);
    }
    const completedGroups = new Set(tripDocs.filter(trip => trip.state === "completed").map(trip => String(trip.group)));
    return calculateMetrics({
      dispatchedGroups: dispatchedGroups.filter(group => completedGroups.has(group.groupId)),
      soloRiders: dispatchedGroups.filter(group => group.riders.length === 1).flatMap(group => group.riders),
      cancelledRiders: requestDocs.filter(request => request.state === "cancelled").map(toEngineRequest),
      driverIds: driverDocs.map(driver => String(driver._id)),
      state: { events, requestStates }
    }, this.cfg);
  }
}

module.exports = { EngineService };
