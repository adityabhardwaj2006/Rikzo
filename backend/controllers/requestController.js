const mongoose = require("mongoose");
const RideRequest = require("../models/RideRequest");
const Idempotency = require("../models/Idempotency");
const Group = require("../models/Group");
const Offer = require("../models/Offer");
const Trip = require("../models/Trip");
const Driver = require("../models/Driver");
const { assertCoordinates, distanceKm } = require("../utilities/coordinates");
const { groupCompatible } = require("../../src/grouping");
const { toEngineRequest } = require("../services/engineAdapter");
const { cancelRideRequest } = require("../services/assignmentService");
const { calculateFareSummaries } = require("../services/fareService");
const ROAD_COVERAGE = { minLat: 28.3772, maxLat: 28.8871, minLng: 76.8238, maxLng: 77.3851 };
function inCoverage(p) {
  return p.lat >= ROAD_COVERAGE.minLat && p.lat <= ROAD_COVERAGE.maxLat &&
         p.lng >= ROAD_COVERAGE.minLng && p.lng <= ROAD_COVERAGE.maxLng;
}

function scheduleEngineProcessing(req, request) {
  const engineService = req.app.locals.engineService;
  if (!engineService) return;
  setImmediate(async () => {
    try {
      if (!engineService.autoDispatchEnabled) return;
      if (!request.share || request.passengers === 4) {
        await engineService.processImmediateRequest(request);
      } else {
        await engineService.seedSimulationPopulation?.(request);
        await engineService.processPending();
      }
    } catch (error) {
      console.error(`Engine request processing failed: ${error.message}`);
    }
  });
}

async function estimateFare(req, res) {
  const pickup = assertCoordinates(req.body.pickup?.lat, req.body.pickup?.lng);
  const dropoff = assertCoordinates(req.body.dropoff?.lat, req.body.dropoff?.lng);
  const passengers = Number(req.body.passengers || 1);
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > 4) {
    return res.status(400).json({ error: "Invalid passenger count" });
  }
  if (req.body.promoCode != null && typeof req.body.promoCode !== "string") {
    return res.status(400).json({ error: "Invalid promo code" });
  }
  const promoCode = req.body.promoCode?.trim().toUpperCase() || null;
  if (promoCode && promoCode !== "BOOKNEW") {
    return res.status(400).json({ error: "Invalid promo code" });
  }

  const engine = req.app.locals.engineService;
  if (!engine?.etaProvider) {
    return res.status(503).json({ error: "Road route estimation is unavailable" });
  }
  const route = engine.etaProvider.estimate(pickup, dropoff, { objective: "time" });
  if (!route.found || !Number.isFinite(route.distanceKm) || !Number.isFinite(route.etaSec)) {
    return res.status(422).json({ error: "No routable path found for the selected pickup and dropoff" });
  }

  const fareSummary = calculateFareSummaries([{
    _id: "estimate",
    passengers,
    promoCode
  }], route.distanceKm)[0];
  delete fareSummary.requestId;

  return res.json({
    pickup,
    dropoff,
    passengers,
    distanceKm: route.distanceKm,
    estimatedDurationSec: route.etaSec,
    fareSummary
  });
}

async function createRequest(req, res) {
  const key = req.header("Idempotency-Key");
  if (!key) return res.status(400).json({ error: "Idempotency-Key header required" });
  const pickup = assertCoordinates(req.body.pickup?.lat, req.body.pickup?.lng);
  const dropoff = assertCoordinates(req.body.dropoff?.lat, req.body.dropoff?.lng);
  const engine = req.app.locals.engineService;
  if (engine?.etaProvider && process.env.RIKZO_REQUIRE_COVERAGE !== "false" && !inCoverage(pickup)) {
    return res.status(422).json({ error: "Pickup is outside the Delhi road network this backend can route" });
  }
  const passengers = Number(req.body.passengers || 1);
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > 4) return res.status(400).json({ error: "Invalid passenger count" });
  if (req.body.promoCode != null && typeof req.body.promoCode !== "string") {
    return res.status(400).json({ error: "Invalid promo code" });
  }
  const promoCode = req.body.promoCode?.trim().toUpperCase() || null;
  if (promoCode && promoCode !== "BOOKNEW") return res.status(400).json({ error: "Invalid promo code" });

  const existing = await Idempotency.findOne({ key, passenger: req.user._id }).populate("request");
  if (existing) {
    scheduleEngineProcessing(req, existing.request);
    return res.status(200).json(existing.request);
  }

  const session = await mongoose.startSession();
  let request;
  try {
    await session.withTransaction(async () => {
      request = await RideRequest.create([{
        passenger: req.user._id,
        pickup: { ...pickup, address: req.body.pickup.address },
        dropoff: { ...dropoff, address: req.body.dropoff.address },
        passengers,
        share: Boolean(req.body.share),
        promoCode,
        fallbackChoice: req.body.fallbackChoice || "wait",
        idempotencyKey: key
      }], { session }).then(rows => rows[0]);
      await Idempotency.create([{ key, passenger: req.user._id, request: request._id }], { session });
    });
  } catch (error) {
    if (error.code === 11000) {
      const raced = await Idempotency.findOne({ key, passenger: req.user._id }).populate("request");
      if (raced) {
        scheduleEngineProcessing(req, raced.request);
        return res.status(200).json(raced.request);
      }
    }
    throw error;
  } finally {
    await session.endSession();
  }
  scheduleEngineProcessing(req, request);
  return res.status(201).json(request);
}

async function getRequest(req, res) {
  const request = await RideRequest.findOne({ _id: req.params.id, passenger: req.user._id });
  if (!request) return res.status(404).json({ error: "Request not found" });
  return res.json(request);
}

async function getMatchingStatus(req, res) {
  const request = await RideRequest.findOne({
    _id: req.params.id,
    passenger: req.user._id
  }).select("+simulationSeededAt");
  if (!request) return res.status(404).json({ error: "Request not found" });

  const engineService = req.app.locals.engineService;
  const [group, simulatedRiderCount, availableDrivers, pendingRequests] = await Promise.all([
    request.group ? Group.findById(request.group) : null,
    RideRequest.countDocuments({
      simulationSourceRequest: request._id,
      isSimulation: true
    }),
    Driver.find({
      status: "available",
      "location.lat": { $ne: null },
      "location.lng": { $ne: null },
      "location.heartbeatAt": { $gte: new Date(Date.now() - (engineService?.cfg.maxHeartbeatAgeMs || 60000)) }
    }).select("isSimulation capacity location"),
    RideRequest.find({ state: "pending", share: true })
      .select("passenger pickup dropoff passengers createdAt")
      .sort({ createdAt: 1 })
      .limit(100)
  ]);
  const offer = group
    ? await Offer.findOne({ group: group._id }).sort({ createdAt: -1 })
    : null;
  const trip = request.trip ? await Trip.findById(request.trip) : null;
  const compatiblePendingRequests = request.share ? pendingRequests.filter(candidate =>
    String(candidate._id) !== String(request._id) &&
    String(candidate.passenger) !== String(request.passenger) &&
    groupCompatible([toEngineRequest(request), toEngineRequest(candidate)])
  ).length : 0;
  const nearbyDrivers = availableDrivers.filter(driver =>
    driver.capacity >= request.passengers &&
    distanceKm(request.pickup, driver.location) <=
      Math.max(...(engineService?.cfg.radiiKm || [1, 2, 4, 8]))
  );

  let phase;
  if (!engineService) {
    phase = "engine_unavailable";
  } else if (trip?.state === "completed" || request.state === "completed") {
    phase = "completed";
  } else if (trip && ["started", "in_progress"].includes(trip.state)) {
    phase = "trip_in_progress";
  } else if (request.state === "cancelled" || request.state === "expired") {
    phase = request.state;
  } else if (group?.state === "formed") {
    phase = "dispatching_driver";
  } else if (group?.state === "offering") {
    phase = "group_formed";
  } else if (group?.state === "claimed" && offer?.state === "pending") {
    phase = "driver_offer_pending";
  } else if (group?.state === "claimed" && offer?.state === "accepted") {
    phase = "driver_assigned";
  } else if (request.state === "pending" && !engineService.autoDispatchEnabled) {
    phase = "awaiting_driver_dispatch";
  } else if (request.matchingAttempts > 0) {
    phase = "searching_for_group";
  } else {
    phase = "queued_for_matching";
  }

  const explanations = {
    engine_unavailable: "The matching engine is not attached to this API process.",
    awaiting_driver_dispatch: "The request and simulated agents are ready; waiting for a driver to trigger dispatch.",
    dispatching_driver: "The request is ready and the engine is dispatching a nearby driver.",
    queued_for_matching: "The request is queued for the automatic matching scheduler.",
    searching_for_group: "The matching engine has checked the pending rider pool; no group has been formed yet.",
    group_formed: "Compatible riders are grouped; the engine is looking for a driver.",
    driver_offer_pending: "A driver offer was created and is waiting for acceptance.",
    driver_assigned: "The driver accepted the offer; the trip can be started.",
    trip_in_progress: "The trip is in progress.",
    completed: "The trip is completed.",
    cancelled: "The request was cancelled.",
    expired: "The request expired."
  };

  return res.json({
    requestId: String(request._id),
    requestState: request.state,
    phase,
    explanation: explanations[phase],
    dispatchMode: engineService?.autoDispatchEnabled ? "automatic" : "manual",
    matchingAttempts: request.matchingAttempts || 0,
    lastMatchingAttemptAt: request.lastMatchingAttemptAt || null,
    simulation: {
      enabled: Boolean(engineService?.simulationEnabled),
      seeded: Boolean(request.simulationSeededAt),
      dummyRidersCreated: simulatedRiderCount,
      availableNearbyDrivers: nearbyDrivers.length,
      availableNearbySimulatedDrivers: nearbyDrivers.filter(driver => driver.isSimulation).length
    },
    candidatePool: {
      pendingSharedRequests: pendingRequests.length,
      compatiblePendingRequests
    },
    group: group ? {
      id: String(group._id),
      state: group.state,
      seatsOccupied: group.seatsOccupied,
      memberCount: group.requests.length,
      driverId: group.driver ? String(group.driver) : null
    } : null,
    offer: offer ? {
      state: offer.state,
      expiresAt: offer.expiresAt
    } : null,
    trip: trip ? {
      id: String(trip._id),
      state: trip.state,
      speedKmh: trip.speedKmh,
      totalDistanceKm: trip.totalDistanceKm,
      distanceTravelledKm: trip.distanceTravelledKm,
      remainingDistanceKm: Math.max(0, trip.totalDistanceKm - trip.distanceTravelledKm),
      expectedEndAt: trip.expectedEndAt
    } : null
  });
}

async function cancelRequest(req, res) {
  const owned = await RideRequest.findOne({ _id: req.params.id, passenger: req.user._id });
  if (!owned) return res.status(404).json({ error: "Request not found" });
  const request = await cancelRideRequest(owned._id, req.user._id);
  return res.json(request);
}

async function getGroup(req, res) {
  const request = await RideRequest.findOne({ _id: req.params.id, passenger: req.user._id });
  if (!request) return res.status(404).json({ error: "Request not found" });
  if (!request.group) return res.status(404).json({ error: "Request is not in a group" });
  const group = await Group.findById(request.group).populate({
    path: "requests",
    select: "passenger pickup dropoff passengers share state group trip createdAt"
  });
  return res.json(group);
}

async function getTrip(req, res) {
  const trip = await Trip.findById(req.params.id);
  if (!trip) return res.status(404).json({ error: "Trip not found" });
  const request = await RideRequest.findOne({ trip: trip._id, passenger: req.user._id });
  if (!request) return res.status(403).json({ error: "Forbidden" });
  const response = trip.toObject();
  response.fareSummary = (response.fareSummaries || [])
    .find(summary => String(summary.requestId) === String(request._id)) || null;
  delete response.fareSummaries;
  return res.json(response);
}

async function getLive(req, res) {
  const request = await RideRequest.findOne({ _id: req.params.id, passenger: req.user._id });
  if (!request) return res.status(404).json({ error: "Request not found" });
  const engine = req.app.locals.engineService;
  const group = request.group ? await Group.findById(request.group) : null;
  const trip = request.trip ? await Trip.findById(request.trip) : null;
  const members = group
    ? await RideRequest.find({ _id: { $in: group.requests } }).select("pickup dropoff passengers isSimulation")
    : [request];

  const pickupIds = group?.route?.pickupOrderIds ?? members.map(m => String(m._id));
  const ordered = [...members].sort((a, b) =>
    pickupIds.indexOf(String(a._id)) - pickupIds.indexOf(String(b._id)));
  const point = p => ({ lat: p.lat, lng: p.lng, address: p.address ?? null });
  const riders = ordered.map((m, i) => ({
    requestId: String(m._id), label: `R${i + 1}`,
    isYou: String(m._id) === String(request._id),
    isSimulated: Boolean(m.isSimulation), passengers: m.passengers,
    pickup: point(m.pickup), dropoff: point(m.dropoff)
  }));
  const byId = new Map(riders.map(r => [r.requestId, r]));
  const stops = group?.route ? [
    ...(group.route.pickupOrderIds || []).map(id => ({ type: "pickup", rider: byId.get(id) })),
    ...(group.route.orderIds || []).map(id => ({ type: "dropoff", rider: byId.get(id) }))
  ].filter(s => s.rider).map(s => ({
    type: s.type, requestId: s.rider.requestId, label: s.rider.label,
    location: s.type === "pickup" ? s.rider.pickup : s.rider.dropoff
  })) : [];

  let driver = null;
  const driverId = trip?.driver || group?.driver;
  if (driverId) {
    const d = await Driver.findById(driverId).select("vehicleNumber isSimulation status location");
    if (d) {
      const loc = trip?.lastLocation?.lat != null ? trip.lastLocation : d.location;
      driver = {
        id: String(d._id), vehicleNumber: d.vehicleNumber, isSimulated: Boolean(d.isSimulation),
        status: d.status, location: loc?.lat != null ? { lat: loc.lat, lng: loc.lng } : null
      };
    }
  }

  const start = trip?.startLocation?.lat != null ? trip.startLocation : driver?.location;
  const route = engine && start && stops.length
    ? engine.roadRoute(String(group._id), start, stops.map(s => s.location)) : null;

  return res.json({
    requestId: String(request._id), requestState: request.state, groupState: group?.state ?? null,
    riders, driver, stops, route: route || [],
    trip: trip ? { id: String(trip._id), state: trip.state,
      distanceTravelledKm: trip.distanceTravelledKm, totalDistanceKm: trip.totalDistanceKm } : null
  });
}
module.exports = { estimateFare, createRequest, getRequest, getMatchingStatus, cancelRequest, getGroup, getTrip, getLive };
