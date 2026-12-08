const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { makeDrivers, generateRequests } = require("../../src/synthetic");
const { mulberry32 } = require("../../src/rng");
const { destinationPoint } = require("../../src/geo");
const { formGroup } = require("../../src/grouping");
const { bestDropRoute } = require("../../src/route-order");
const { dispatchGroup } = require("../../src/dispatch");
const { assignMinimumCost } = require("../../src/batch-assignment");
const { createSimulatorConfig } = require("../../src/simulator-config");
const { buildRoadGraph } = require("../../src/routing/osm-import");
const { createCoordinateSnapper } = require("../../src/routing/coordinate-snapper");
const { createGraphEta } = require("../../src/routing/graph-eta");
const { DriverRegistry } = require("../registry/driverRegistry");
const { assertCoordinates, distanceKm } = require("../utilities/coordinates");

const DEFAULT_DRIVER_COUNT = 12;
const DEFAULT_PASSENGER_COUNT = 8;
const DEFAULT_RADIUS_KM = 3;
const MAX_ENTITY_COUNT = 100;
const MIN_RADIUS_KM = 0.1;
const MAX_RADIUS_KM = 10;
const MAX_GENERATION_ATTEMPTS = 8;
const MAX_PASSENGER_LOCATION_ATTEMPTS = 32;
const MAX_STORED_SIMULATIONS = 20;
const MAX_SNAP_DISTANCE_KM = 1;

function simulationError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

function validateCount(value, fallback, field) {
  const count = value ?? fallback;
  if (!Number.isInteger(count) || count < 0 || count > MAX_ENTITY_COUNT) {
    throw simulationError(`${field} must be an integer between 0 and ${MAX_ENTITY_COUNT}`, 400);
  }
  return count;
}

function normalizeConfig(input = {}, defaults = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw simulationError("Request body must be a JSON object", 400);
  }
  const userLocation = input.userLocation ?? defaults.userLocation;
  let center;
  if (
    !userLocation ||
    typeof userLocation.lat !== "number" ||
    typeof userLocation.lng !== "number"
  ) {
    throw simulationError("userLocation must contain valid numeric lat and lng coordinates", 400);
  }
  try {
    center = assertCoordinates(userLocation?.lat, userLocation?.lng);
  } catch {
    throw simulationError("userLocation must contain valid numeric lat and lng coordinates", 400);
  }

  const driverCount = validateCount(input.driverCount, defaults.driverCount ?? DEFAULT_DRIVER_COUNT, "driverCount");
  const passengerCount = validateCount(input.passengerCount, defaults.passengerCount ?? DEFAULT_PASSENGER_COUNT, "passengerCount");
  const radiusKm = input.radiusKm ?? defaults.radiusKm ?? DEFAULT_RADIUS_KM;
  if (!Number.isFinite(radiusKm) || radiusKm < MIN_RADIUS_KM || radiusKm > MAX_RADIUS_KM) {
    throw simulationError(`radiusKm must be between ${MIN_RADIUS_KM} and ${MAX_RADIUS_KM}`, 400);
  }

  const seed = input.seed ?? defaults.seed ?? crypto.randomInt(0, 0x1_0000_0000);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff) {
    throw simulationError("seed must be an integer between 0 and 4294967295", 400);
  }
  return { userLocation: center, driverCount, passengerCount, radiusKm, seed };
}

function getSharePreferences(count, seed) {
  const random = mulberry32((seed ^ 0x85ebca6b) >>> 0);
  return Array.from({ length: count }, () => random() < 0.75);
}

function getRoadProvider(injectedProvider, roadGraphPath) {
  if (injectedProvider) {
    if (!injectedProvider.graph || typeof injectedProvider.estimate !== "function") {
      throw new TypeError("Invalid OSM graph ETA provider");
    }
    return injectedProvider;
  }

  const graphPath = roadGraphPath ||
    process.env.RIKZO_OSM_FILE ||
    path.resolve(__dirname, "../../data/osm/delhi-bounded.osm.gz");
  if (!fs.existsSync(graphPath)) {
    throw simulationError("OSM road graph is unavailable; configure RIKZO_OSM_FILE", 503);
  }
  const { graph } = buildRoadGraph(graphPath);
  return createGraphEta(graph, { maxDistanceKm: MAX_SNAP_DISTANCE_KM });
}

function snapLocation(location, snapper, center, radiusKm) {
  const snapped = snapper.snap(location);
  if (!snapped.found || distanceKm(center, snapped.snappedLocation) > radiusKm) {
    return null;
  }
  return snapped.snappedLocation;
}

function routeLeg(provider, graph, from, to) {
  const result = provider.estimate(from, to, { includeRoute: true, objective: "time" });
  if (!result.found || !Array.isArray(result.routeNodeIds)) return null;
  return {
    coordinates: result.routeNodeIds.map(id => {
      const node = graph.getNode(id);
      if (!node) throw new Error(`OSM route references missing node ${id}`);
      return { lat: node.lat, lng: node.lng };
    }),
    distanceKm: result.distanceKm,
    etaSec: result.etaSec
  };
}

function buildAssignmentRoute(provider, graph, assignment) {
  const stops = [
    ...assignment.route.pickupOrder.map(rider => ({
      type: "pickup",
      passengerId: rider.id,
      location: rider.pickup
    })),
    ...assignment.route.order.map(rider => ({
      type: "dropoff",
      passengerId: rider.id,
      location: rider.dropoff
    }))
  ];
  const coordinates = [{ ...assignment.driver.location }];
  let current = assignment.driver.location;
  let distanceKmTotal = 0;
  let etaSecTotal = 0;

  for (const stop of stops) {
    const leg = routeLeg(provider, graph, current, stop.location);
    if (!leg) return null;
    coordinates.push(...leg.coordinates.slice(coordinates.length ? 1 : 0));
    distanceKmTotal += leg.distanceKm;
    etaSecTotal += leg.etaSec;
    current = stop.location;
  }
  return {
    id: `${assignment.driver.id}_route`,
    driverId: assignment.driver.id,
    passengerIds: assignment.group.map(rider => rider.id),
    coordinates,
    stops,
    distanceKm: distanceKmTotal,
    etaSec: etaSecTotal
  };
}

function generatePopulation(simulationId, config, provider, attempt) {
  const { userLocation: center, driverCount, passengerCount, radiusKm, seed } = config;
  const attemptSeed = (seed + Math.imul(attempt, 0x9e3779b9)) >>> 0;
  const graph = provider.graph;
  const snapper = createCoordinateSnapper(graph, { maxDistanceKm: MAX_SNAP_DISTANCE_KM });
  const now = Date.now();
  const sharedRouteRandom = mulberry32((attemptSeed ^ 0xc2b2ae35) >>> 0);
  const sharedRouteBearing = sharedRouteRandom() * 360;
  const driversSource = makeDrivers({
    n: driverCount,
    seed: attemptSeed,
    center,
    radiusKm
  });
  const sharePreferences = getSharePreferences(passengerCount, attemptSeed);
  const drivers = [];

  for (let index = 0; index < driversSource.length; index++) {
    const source = driversSource[index];
    const location = snapLocation(source, snapper, center, radiusKm);
    if (!location) return null;
    drivers.push({
      id: `${simulationId}_driver_${String(index + 1).padStart(3, "0")}`,
      name: `Simulated Driver ${index + 1}`,
      location,
      status: source.status === "available" ? "available" : "on_trip",
      capacity: source.capacity,
      headingDeg: source.headingDeg,
      speedKmh: source.speedKmh,
      lastHeartbeatAt: new Date(now)
    });
  }

  const passengers = [];
  for (let index = 0; index < passengerCount; index++) {
    let request = null;
    for (let locationAttempt = 0; locationAttempt < MAX_PASSENGER_LOCATION_ATTEMPTS; locationAttempt++) {
      const requestSeed = (
        attemptSeed ^
        Math.imul(index + 1, 0x27d4eb2d) ^
        Math.imul(locationAttempt, 0x165667b1)
      ) >>> 0;
      const [source] = generateRequests({
        count: 1,
        seed: requestSeed,
        anchor: center,
        startTimeMs: now,
        durationMs: 0,
        maxPickupRadiusKm: radiusKm * 0.25,
        minTripDistanceKm: Math.max(0.05, radiusKm * 0.1),
        maxTripDistanceKm: Math.max(0.05, radiusKm * 0.45)
      });
      if (sharePreferences[index]) {
        source.dropoff = destinationPoint(
          source.pickup.lat,
          source.pickup.lng,
          sharedRouteBearing + (sharedRouteRandom() - 0.5) * 12,
          Math.max(0.05, radiusKm * (0.17 + sharedRouteRandom() * 0.22))
        );
      }
      const pickup = snapLocation(source.pickup, snapper, center, radiusKm);
      const dropoff = snapLocation(source.dropoff, snapper, center, radiusKm);
      if (pickup && dropoff && provider.estimate(pickup, dropoff).found) {
        request = { source, pickup, dropoff };
        break;
      }
    }
    if (!request) return null;
    const { source, pickup, dropoff } = request;
    passengers.push({
      id: `${simulationId}_passenger_${String(index + 1).padStart(3, "0")}`,
      requestId: `${simulationId}_request_${String(index + 1).padStart(3, "0")}`,
      name: `Simulated Passenger ${index + 1}`,
      pickup,
      destination: dropoff,
      passengerCount: source.passengers,
      requestTimestamp: new Date(source.requestedAt).toISOString(),
      sharePreference: sharePreferences[index],
      requestStatus: "pending",
      requestedAt: source.requestedAt
    });
  }

  const registry = new DriverRegistry();
  for (const driver of drivers) registry.upsert({
    ...driver,
    lat: driver.location.lat,
    lng: driver.location.lng,
    location: { ...driver.location, heartbeatAt: driver.lastHeartbeatAt }
  });

  const cfg = createSimulatorConfig({
    hub: center,
    seed: attemptSeed,
    nDrivers: driverCount,
    driverRadiusKm: radiusKm,
    maxPickupRadiusKm: radiusKm * 0.25,
    minTripDistanceKm: Math.max(0.05, radiusKm * 0.1),
    maxTripDistanceKm: Math.max(0.05, radiusKm * 0.45),
    radiiKm: [radiusKm],
    minEligibleDrivers: 1,
    topK: Math.max(1, Math.min(5, driverCount || 1)),
    maxHeartbeatAgeMs: 60_000,
    graphEtaProvider: provider,
    graphShortlistK: Math.max(1, Math.min(5, driverCount || 1)),
    graphGroupRouteChecks: false
  });

  const sharedPool = passengers
    .filter(passenger => passenger.sharePreference)
    .map(passenger => ({
      id: passenger.id,
      pickup: passenger.pickup,
      dropoff: passenger.destination,
      passengers: passenger.passengerCount,
      requestedAt: passenger.requestedAt
    }));
  const groups = passengers
    .filter(passenger => !passenger.sharePreference)
    .map(passenger => [{
      id: passenger.id,
      pickup: passenger.pickup,
      dropoff: passenger.destination,
      passengers: passenger.passengerCount,
      requestedAt: passenger.requestedAt
    }]);

  while (sharedPool.length) {
    const group = formGroup(sharedPool, now, cfg);
    if (!group) break;
    groups.push(group);
    const members = new Set(group);
    for (let index = sharedPool.length - 1; index >= 0; index--) {
      if (members.has(sharedPool[index])) sharedPool.splice(index, 1);
    }
  }

  const dispatchedGroups = [];
  for (let index = 0; index < groups.length; index++) {
    const group = groups[index];
    const route = bestDropRoute(center, group, cfg);
    if (!route) continue;
    const result = dispatchGroup(
      registry.engine,
      group,
      now,
      {
        ...cfg,
        h3Index: registry.spatialIndex,
        groupId: `${simulationId}_group_${index + 1}`,
        groupOfferStates: new Map()
      }
    );
    if (result.offers.length) {
      dispatchedGroups.push({ group, route, offers: result.offers });
    }
  }

  const driverIds = [...new Set(dispatchedGroups.flatMap(item =>
    item.offers.map(offer => offer.driverId)
  ))];
  const costMatrix = dispatchedGroups.map(item => driverIds.map(driverId => {
    const offer = item.offers.find(candidate => candidate.driverId === driverId);
    return offer ? 100 - offer.totalScore : null;
  }));
  const selected = costMatrix.length ? assignMinimumCost(costMatrix) : [];
  const assignments = [];
  const routes = [];

  for (const pair of selected) {
    const candidate = dispatchedGroups[pair.rowIndex];
    const driverId = driverIds[pair.columnIndex];
    const driver = drivers.find(item => item.id === driverId);
    const route = buildAssignmentRoute(provider, graph, {
      ...candidate,
      driver
    });
    if (!route) return null;
    const passengerIds = candidate.group.map(rider => rider.id);
    assignments.push({
      driverId,
      passengerIds,
      passengerRequestIds: candidate.group.map(rider =>
        passengers.find(passenger => passenger.id === rider.id).requestId
      ),
      totalPassengers: candidate.group.reduce((total, rider) => total + rider.passengers, 0),
      etaSec: route.etaSec,
      routeId: route.id
    });
    routes.push(route);
  }

  const assignedPassengers = new Set(assignments.flatMap(assignment => assignment.passengerIds));
  for (const passenger of passengers) {
    passenger.requestStatus = assignedPassengers.has(passenger.id) ? "assigned" : "unmatched";
    delete passenger.requestedAt;
  }
  return { drivers, passengers, assignments, routes };
}

class SimulationRunService {
  constructor({ graphEtaProvider = null, roadGraphPath = null } = {}) {
    this.graphEtaProvider = graphEtaProvider;
    this.roadGraphPath = roadGraphPath;
    this.simulations = new Map();
  }

  async run(simulationId, config) {
    const provider = getRoadProvider(this.graphEtaProvider, this.roadGraphPath);
    this.graphEtaProvider = provider;
    for (let attempt = 0; attempt < MAX_GENERATION_ATTEMPTS; attempt++) {
      const result = generatePopulation(simulationId, config, provider, attempt);
      if (result) {
        const simulation = {
          success: true,
          simulationId,
          userLocation: config.userLocation,
          config: {
            driverCount: config.driverCount,
            passengerCount: config.passengerCount,
            radiusKm: config.radiusKm,
            seed: config.seed
          },
          ...result
        };
        if (!this.simulations.has(simulationId) &&
          this.simulations.size >= MAX_STORED_SIMULATIONS) {
          this.simulations.delete(this.simulations.keys().next().value);
        }
        this.simulations.set(simulationId, simulation);
        return simulation;
      }
    }
    throw simulationError(
      "Could not generate a complete simulation inside the loaded OSM road graph; reduce the radius or choose a covered location",
      422
    );
  }

  start(input) {
    const config = normalizeConfig(input);
    return this.run(`sim_${crypto.randomUUID()}`, config);
  }

  restart(simulationId, input = {}) {
    const current = this.simulations.get(simulationId);
    if (!current) throw simulationError("Simulation not found", 404);
    const config = normalizeConfig(input, {
      userLocation: current.userLocation,
      ...current.config
    });
    return this.run(simulationId, config);
  }
}

module.exports = {
  SimulationRunService,
  normalizeConfig,
  generatePopulation
};
