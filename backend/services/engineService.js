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
const { seedSimulationPopulation } = require("./simulationService");
const { DriverRegistry } = require("../registry/driverRegistry");
const Driver = require("../models/Driver");
const RideRequest = require("../models/RideRequest");
const Group = require("../models/Group");
const Offer = require("../models/Offer");
const Trip = require("../models/Trip");
const User = require("../models/User");
const { advancePersistentTrip, rejectOffer, reserveOffer, startTrip } = require("./assignmentService");

function formSourceAnchoredGroup(sourceRequest, requests, now, cfg) {
  const sourceId = String(sourceRequest._id);
  const related = requests.filter(request =>
    String(request.simulationSourceRequest || "") === sourceId
  );
  if (!related.length) return null;
  return formGroup(
    [sourceRequest, ...related].map(toEngineRequest),
    now,
    cfg
  );
}

class EngineService {
  constructor({
    registry,
    io = null,
    autoDispatchEnabled = process.env.RIKZO_AUTO_DISPATCH_ENABLED === "true" ||
      (process.env.NODE_ENV === "development" &&
        process.env.RIKZO_AUTO_DISPATCH_ENABLED !== "false"),
    simulationEnabled = process.env.RIKZO_SIMULATION_ENABLED === "true" ||
      (!["production", "test"].includes(process.env.NODE_ENV) &&
        process.env.RIKZO_SIMULATION_ENABLED !== "false")
  }) {
    this.registry = registry;
    this.io = io;
    this.autoDispatchEnabled = autoDispatchEnabled;
    this.simulationEnabled = simulationEnabled;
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

  async seedSimulationPopulation(request) {
    if (!this.simulationEnabled || request.isSimulation) {
      return { riders: 0, drivers: 0 };
    }
    return seedSimulationPopulation(request);
  }

  loadGraphEta() {
    const graphPath = process.env.RIKZO_OSM_FILE ||
      path.resolve(__dirname, "../../data/osm/delhi-bounded.osm.gz");
    if (!fs.existsSync(graphPath)) return null;
    const { graph } = buildRoadGraph(graphPath);
    return createGraphEta(graph, { maxDistanceKm: 1 });
  }

  setSocketServer(io) { this.io = io; }

  roadRoute(cacheKey, start, targets) {
    if (!this.etaProvider) return null;
    this.routeCache ??= new Map();
    const key = `${cacheKey}:${start.lat.toFixed(5)},${start.lng.toFixed(5)}`;
    if (this.routeCache.has(key)) return this.routeCache.get(key);
    let result = null;
    try {
      const graph = this.etaProvider.graph;
      let current = { lat: start.lat, lng: start.lng };
      const coords = [current];
      for (const t of targets) {
        const leg = this.etaProvider.estimate(current, { lat: t.lat, lng: t.lng },
          { includeRoute: true, objective: "time" });
        if (!leg.found || !leg.routeNodeIds?.length) { coords.length = 0; break; }
        for (const id of leg.routeNodeIds) {
          const n = graph.getNode(id);
          if (n) coords.push({ lat: n.lat, lng: n.lng });
        }
        current = { lat: t.lat, lng: t.lng };
      }
      result = coords.length > 1 ? coords : null;
    } catch { result = null; }
    if (this.routeCache.size >= 200) this.routeCache.delete(this.routeCache.keys().next().value);
    this.routeCache.set(key, result);
    return result;
  }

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

  async emitDriverLocation(driver, location) {
    if (!this.io) return;
    const event = {
      driverId: String(driver._id),
      lat: location.lat,
      lng: location.lng
    };
    if (driver.reservationGroupId) {
      const group = await Group.findById(driver.reservationGroupId);
      if (group) this.emitToGroup(group, "driver:location", event);
      const trip = await Trip.findOne({
        group: driver.reservationGroupId,
        state: { $in: ["started", "in_progress"] }
      }).select("_id");
      if (trip) this.io.to(`trip:${trip._id}`).emit("driver:location", event);
      return;
    }
    this.io.to(`vehicle:${driver._id}`).emit("driver:location", event);
  }

  engineCfg(overrides = {}) {
    return {
      ...this.cfg,
      h3Index: this.registry.spatialIndex,
      ...overrides
    };
  }

  async createGroup(requests, state = "offering") {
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
        const seatsOccupied = claimed.length === 1 && !claimed[0].share
          ? 4
          : claimed.reduce((sum, request) => sum + request.passengers, 0);
        group = await Group.create([{
          requests: claimed.map(request => request._id),
          state,
          seatsOccupied,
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

    const pending = await RideRequest.find({ ...passengerFilter, state: "pending", share: true })
      .select("+simulationSeededAt")
      .sort({ createdAt: 1 })
      .limit(100);
    const nowMatching = pending.filter(request =>
      !request.lastMatchingAttemptAt ||
      now - new Date(request.lastMatchingAttemptAt).getTime() >= 5000
    );
    if (nowMatching.length) {
      await RideRequest.updateMany(
        {
          _id: { $in: nowMatching.map(request => request._id) },
          state: "pending",
          $or: [
            { lastMatchingAttemptAt: { $exists: false } },
            { lastMatchingAttemptAt: { $lte: new Date(now - 5000) } }
          ]
        },
        {
          $inc: { matchingAttempts: 1 },
          $set: { lastMatchingAttemptAt: new Date(now) }
        }
      );
    }
    const fallbackSolo = pending.filter(request =>
      request.fallbackChoice === "solo" &&
      now - new Date(request.createdAt).getTime() >= this.cfg.holdMaxSec * 1000
    );
    for (const request of fallbackSolo) {
      try { await this.createGroup([request]); }
      catch (error) { if (error.statusCode !== 409) throw error; }
    }
    const passengersInPool = new Set();
    const pool = pending
      .filter(request => !fallbackSolo.some(soloRequest => String(soloRequest._id) === String(request._id)))
      .filter(request => {
        const passengerId = String(request.passenger);
        if (passengersInPool.has(passengerId)) return false;
        passengersInPool.add(passengerId);
        return true;
      })
      .map(toEngineRequest);
    const groupingCfg = { ...this.cfg, minGroupPassengers: 4 };
    const sourceRequests = pending.filter(request =>
      request.simulationSeededAt && !request.isSimulation
    );
    for (const sourceRequest of sourceRequests) {
      const selected = formSourceAnchoredGroup(
        sourceRequest,
        pending,
        now,
        groupingCfg
      );
      if (!selected) continue;
      const selectedIds = new Set(selected.map(rider => rider.id));
      const docs = pending.filter(request => selectedIds.has(String(request._id)));
      try { await this.createGroup(docs); }
      catch (error) { if (error.statusCode !== 409) throw error; }
      for (let index = pool.length - 1; index >= 0; index--) {
        if (selectedIds.has(pool[index].id)) pool.splice(index, 1);
      }
    }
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
    const simulatedDriverIds = new Set(
      (await Driver.find({ isSimulation: true }).distinct("_id")).map(String)
    );
    const realRegistry = new DriverRegistry();
    for (const driver of this.registry.values()) {
      if (simulatedDriverIds.has(driver.id)) continue;
      realRegistry.engine.add(driver);
      realRegistry.spatialIndex.insert(driver);
    }
    const groups = await Group.find({
      state: { $in: ["formed", "offering"] }
    }).sort({ createdAt: 1 }).limit(100);
    const candidates = [];
    for (const group of groups) {
      const engineGroup = await this.persistedEngineGroup(group);
      if (!engineGroup) continue;
      const prior = await Offer.find({ group: group._id, state: { $in: ["rejected", "expired"] } }).select("driver");
      const excludedDriverIds = prior.map(offer => String(offer.driver));
      const dispatchConfig = {
        groupId: String(group._id),
        excludedDriverIds,
        hub: engineGroup.riders[0].pickup
      };
      const dispatch = (registry, h3Index, useRoadEta) => dispatchGroup(
        registry,
        engineGroup.riders,
        Date.now(),
        this.engineCfg({
          ...dispatchConfig,
          h3Index,
          ...(useRoadEta ? {} : {
            etaProvider: null,
            graphEtaProvider: null,
            graphShortlistK: null
          })
        })
      );
      let result = dispatch(realRegistry.engine, realRegistry.spatialIndex, true);
      if (!result.offers.length) {
        result = dispatch(realRegistry.engine, realRegistry.spatialIndex, false);
      }
      if (!result.offers.length) {
        result = dispatch(this.registry.engine, this.registry.spatialIndex, true);
      }
      if (!result.offers.length) {
        result = dispatch(this.registry.engine, this.registry.spatialIndex, false);
      }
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
        if (offer) {
          const simulatedDriver = await Driver.exists({ _id: driverId, isSimulation: true });
          if (simulatedDriver) {
            await reserveOffer(offer.group, driverId);
            const trip = await startTrip(offer.group, driverId);
            const [updatedDriver, group] = await Promise.all([
              Driver.findById(driverId),
              Group.findById(offer.group)
            ]);
            if (updatedDriver) this.registry.upsert(updatedDriver);
            this.emitToGroup(group, "offer:accepted", {
              offerId: String(offer._id),
              groupId: String(offer.group),
              driverId: String(driverId)
            });
            this.emitToGroup(group, "trip:started", {
              tripId: String(trip._id),
              groupId: String(offer.group),
              driverId: String(driverId)
            });
            if (this.io) {
              const tripEvent = trip.toObject();
              delete tripEvent.fareSummaries;
              this.io.to(`trip:${trip._id}`).emit("trip:started", tripEvent);
            }
          }
          created.push(offer);
        }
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
          {
            _id: group._id,
            state: { $in: ["formed", "offering"] },
            driver: null
          },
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

  async processImmediateRequest(request) {
    if (!request || request.isSimulation) return [];
    if (request.share && request.passengers !== 4) return [];

    await this.seedSimulationPopulation(request);
    let group;
    try {
      group = await this.createGroup([request], "formed");
    } catch (error) {
      if (error.statusCode !== 409) throw error;
      return [];
    }
    if (!group) return [];
    return this.dispatchOfferingGroups();
  }

  startScheduler(intervalMs = 3000) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (this.autoDispatchEnabled) {
        this.processPending().catch(error => console.error(`Engine dispatch tick failed: ${error.message}`));
      }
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
    if (expired.length && this.autoDispatchEnabled) await this.dispatchOfferingGroups();
    return expired.length;
  }

  async advanceTrips(now = Date.now()) {
    const active = await Trip.find({ state: { $in: ["started", "in_progress"] } }).limit(100);
    for (const trip of active) {
      try {
        const result = await advancePersistentTrip(trip._id, trip.driver, now);
        this.emitTripProgress(trip, result);
      } catch (error) {
        if (error.statusCode !== 409) throw error;
      }
    }
    return active.length;
  }

  emitTripProgress(trip, progress) {
    if (!this.io) return;
    const eventPayload = {
      tripId: String(trip._id),
      groupId: String(trip.group),
      driverId: String(trip.driver),
      state: progress.status || trip.state,
      status: progress.status || trip.state,
      lastLocation: progress.lastLocation || trip.lastLocation,
      speedKmh: trip.speedKmh,
      totalDistanceKm: trip.totalDistanceKm,
      distanceTravelledKm: progress.distanceTravelledKm ?? trip.totalDistanceKm,
      remainingDistanceKm: progress.remainingDistanceKm ?? 0,
      expectedEndAt: trip.expectedEndAt,
      completedAt: progress.completedAt || trip.completedAt
    };
    const completed = eventPayload.state === "completed";
    const eventName = completed ? "trip:completed" : "trip:updated";
    const rooms = [
      `trip:${trip._id}`,
      `group:${trip.group}`,
      `vehicle:${trip.driver}`
    ];
    for (const room of rooms) {
      this.io.to(room).emit(eventName, eventPayload);
    }
    for (const requestId of trip.requests || []) {
      const fareSummary = (progress.fareSummaries || trip.fareSummaries || [])
        .find(summary => String(summary.requestId) === String(requestId));
      this.io.to(`request:${requestId}`).emit(eventName, {
        ...eventPayload,
        ...(fareSummary ? { fareSummary } : {})
      });
    }
    if (eventPayload.lastLocation) {
      const locationEvent = {
        tripId: String(trip._id),
        driverId: String(trip.driver),
        lat: eventPayload.lastLocation.lat,
        lng: eventPayload.lastLocation.lng,
        speedKmh: trip.speedKmh
      };
      for (const room of rooms) {
        this.io.to(room).emit("driver:location", locationEvent);
      }
      for (const requestId of trip.requests || []) {
        this.io.to(`request:${requestId}`).emit("driver:location", locationEvent);
      }
    }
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

module.exports = { EngineService, formSourceAnchoredGroup };
