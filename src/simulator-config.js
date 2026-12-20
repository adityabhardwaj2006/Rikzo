
const { assertValidLatLng } = require("./geo.js");

const DEFAULT_CONFIG = {
    // Reproducibility
    seed: 42,

    // Simulation size and clock
    nDrivers: 100,
    durationSec: 3600,
    tickSec: 5,
    maxDrainSec: 3600,
    warmupSec: 0,

    // Rider generation
    arrivalPerMin: 5,
    shareRate: 0.7,
    maxPickupRadiusKm: 1,
    minTripDistanceKm: 1,
    maxTripDistanceKm: 5,

    // Driver generation
    driverRadiusKm: 8,
    hotspots: [],

    // Offer behaviour
    acceptProb: 0.8,
    timeoutProb: 0.1,
    offerTimeoutSec: 15,
    cooldownMs: 30000,

    // Shared simulation location
    hub: {
        lat: 28.6139,
        lng: 77.2090
    },

    // Grouping
    capacity: 4,
    minGroupPassengers: 4,
    holdMaxSec: 180,
    fallbackPolicy: "cancel",
    waitCostKmPerMinute: 0.05,

    // Driver eligibility
    maxHeartbeatAgeMs: 60000,

    // Dispatch
    radiiKm: [1, 2, 4, 8],
    minEligibleDrivers: 2,
    topK: 3,
    batchAssignment: true,
    groupAgeWeight: 30,
    idleWeight: 0,

    // Ranking and ETA
    assumedSpeedKmh: 20,
    maxEtaSec: 600,
    weights: {
        eta: 0.8,
        capacityFit: 0.2
    },

    // Optional ETA providers and graph shortlisting
    etaProvider: null,
    graphEtaProvider: null,
    graphShortlistK: null,
    graphGroupRouteChecks: false,
    maxRoadPickupDistanceKm: null,
    maxGraphGroupRouteKm: null
};

function createSimulatorConfig(overrides = {}) {
    if (
        !overrides ||
        typeof overrides !== "object" ||
        Array.isArray(overrides)
    ) {
        throw new TypeError(
            "Configuration overrides must be an object"
        );
    }

    const cfg = {
        ...DEFAULT_CONFIG,
        ...overrides,
        minGroupPassengers:
            overrides.minGroupPassengers ??
            overrides.minGroupSize ??
            DEFAULT_CONFIG.minGroupPassengers,

        hub: {
            ...DEFAULT_CONFIG.hub,
            ...(overrides.hub ?? {})
        },

        weights: {
            ...DEFAULT_CONFIG.weights,
            ...(overrides.weights ?? {})
        },

        hotspots: overrides.hotspots
            ? [...overrides.hotspots]
            : [...DEFAULT_CONFIG.hotspots],

        radiiKm: overrides.radiiKm
            ? [...overrides.radiiKm]
            : [...DEFAULT_CONFIG.radiiKm]
    };

    // 1. Seed
    if (!Number.isInteger(cfg.seed)) {
        throw new TypeError("seed must be an integer");
    }

    // 2. Simulation size
    if (!Number.isInteger(cfg.nDrivers) || cfg.nDrivers < 0) {
        throw new RangeError(
            "nDrivers must be a non-negative integer"
        );
    }

    // 3. Simulation clock
    if (
        !Number.isFinite(cfg.durationSec) ||
        cfg.durationSec < 0 ||
        !Number.isFinite(cfg.tickSec) ||
        cfg.tickSec <= 0 ||
        !Number.isFinite(cfg.maxDrainSec) ||
        cfg.maxDrainSec < 0 ||
        !Number.isFinite(cfg.warmupSec) ||
        cfg.warmupSec < 0
    ) {
        throw new RangeError(
            "Invalid simulation time configuration"
        );
    }

    // 4. Rider arrival settings
    if (
        !Number.isFinite(cfg.arrivalPerMin) ||
        cfg.arrivalPerMin < 0
    ) {
        throw new RangeError(
            "arrivalPerMin must be non-negative"
        );
    }

    if (
        !Number.isFinite(cfg.shareRate) ||
        cfg.shareRate < 0 ||
        cfg.shareRate > 1
    ) {
        throw new RangeError(
            "shareRate must be between 0 and 1"
        );
    }

    // 5. Trip distances
    if (
        !Number.isFinite(cfg.maxPickupRadiusKm) ||
        cfg.maxPickupRadiusKm < 0 ||
        !Number.isFinite(cfg.minTripDistanceKm) ||
        cfg.minTripDistanceKm <= 0 ||
        !Number.isFinite(cfg.maxTripDistanceKm) ||
        cfg.maxTripDistanceKm < cfg.minTripDistanceKm
    ) {
        throw new RangeError(
            "Invalid rider distance configuration"
        );
    }

    // 6. Driver locations
    if (
        !Number.isFinite(cfg.driverRadiusKm) ||
        cfg.driverRadiusKm < 0
    ) {
        throw new RangeError(
            "driverRadiusKm must be non-negative"
        );
    }

    assertValidLatLng(cfg.hub.lat, cfg.hub.lng);

    if (!Array.isArray(cfg.hotspots)) {
        throw new TypeError("hotspots must be an array");
    }

    for (const hotspot of cfg.hotspots) {
        if (
            !hotspot ||
            !hotspot.center ||
            !Number.isFinite(hotspot.radiusKm) ||
            hotspot.radiusKm < 0 ||
            !Number.isFinite(hotspot.weight) ||
            hotspot.weight <= 0
        ) {
            throw new TypeError(
                "Invalid hotspot configuration"
            );
        }

        assertValidLatLng(
            hotspot.center.lat,
            hotspot.center.lng
        );
    }

    // 7. Offer settings
    if (
        !Number.isFinite(cfg.acceptProb) ||
        cfg.acceptProb < 0 ||
        cfg.acceptProb > 1
    ) {
        throw new RangeError(
            "acceptProb must be between 0 and 1"
        );
    }

    if (
        !Number.isFinite(cfg.timeoutProb) ||
        cfg.timeoutProb < 0 ||
        cfg.timeoutProb > 1 ||
        cfg.acceptProb + cfg.timeoutProb > 1
    ) {
        throw new RangeError(
            "Invalid offer probabilities"
        );
    }

    if (
        !Number.isFinite(cfg.offerTimeoutSec) ||
        cfg.offerTimeoutSec <= 0 ||
        !Number.isFinite(cfg.cooldownMs) ||
        cfg.cooldownMs < 0
    ) {
        throw new RangeError(
            "Invalid offer configuration"
        );
    }

    // 8. Grouping settings
    if (
        !Number.isInteger(cfg.capacity) ||
        cfg.capacity < 3 ||
        !Number.isInteger(cfg.minGroupPassengers) ||
        ![3, 4].includes(cfg.minGroupPassengers) ||
        cfg.minGroupPassengers > cfg.capacity ||
        !Number.isFinite(cfg.holdMaxSec) ||
        cfg.holdMaxSec < 0
    ) {
        throw new RangeError(
            "Invalid grouping configuration"
        );
    }

    if (cfg.fallbackPolicy !== "cancel") {
        throw new TypeError(
            "fallbackPolicy must be cancel"
        );
    }

    if (
        !Number.isFinite(cfg.waitCostKmPerMinute) ||
        cfg.waitCostKmPerMinute < 0
    ) {
        throw new RangeError("Invalid waiting cost");
    }

    // 9. Eligibility
    if (
        !Number.isFinite(cfg.maxHeartbeatAgeMs) ||
        cfg.maxHeartbeatAgeMs < 0
    ) {
        throw new RangeError(
            "Invalid heartbeat configuration"
        );
    }

    // 10. Dispatch
    if (
        !Array.isArray(cfg.radiiKm) ||
        cfg.radiiKm.length === 0 ||
        !cfg.radiiKm.every(
            radius => Number.isFinite(radius) && radius > 0
        )
    ) {
        throw new TypeError("Invalid dispatch radii");
    }

    for (let i = 1; i < cfg.radiiKm.length; i++) {
        if (cfg.radiiKm[i] <= cfg.radiiKm[i - 1]) {
            throw new RangeError(
                "Dispatch radii must be strictly increasing"
            );
        }
    }

    if (
        !Number.isInteger(cfg.minEligibleDrivers) ||
        cfg.minEligibleDrivers < 1 ||
        !Number.isInteger(cfg.topK) ||
        cfg.topK < 1
    ) {
        throw new RangeError(
            "Invalid dispatch limits"
        );
    }
    if (typeof cfg.batchAssignment !== "boolean") {
        throw new TypeError("batchAssignment must be a boolean");
    }
    for (const key of ["groupAgeWeight", "idleWeight"]) {
        if (!Number.isFinite(cfg[key]) || cfg[key] < 0) {
            throw new RangeError(`Invalid ${key}`);
        }
    }

    for (const key of ["maxRoadPickupDistanceKm", "maxGraphGroupRouteKm"]) {
        if (
            cfg[key] !== undefined &&
            cfg[key] !== null &&
            (!Number.isFinite(cfg[key]) || cfg[key] < 0)
        ) {
            throw new RangeError(`Invalid ${key}`);
        }
    }

    if (
        (cfg.maxRoadPickupDistanceKm != null ||
            cfg.maxGraphGroupRouteKm != null) &&
        !cfg.graphEtaProvider
    ) {
        throw new TypeError("Graph ETA provider is required for graph-distance constraints");
    }
    if (
        cfg.graphShortlistK != null &&
        (!Number.isInteger(cfg.graphShortlistK) || cfg.graphShortlistK < 1)
    ) {
        throw new RangeError("graphShortlistK must be a positive integer");
    }
    if (typeof cfg.graphGroupRouteChecks !== "boolean") {
        throw new TypeError("graphGroupRouteChecks must be a boolean");
    }
    if (cfg.graphGroupRouteChecks && !cfg.graphEtaProvider) {
        throw new TypeError("Graph ETA provider is required for graph group feasibility");
    }

    // 11. ETA and ranking
    if (
        !Number.isFinite(cfg.assumedSpeedKmh) ||
        cfg.assumedSpeedKmh <= 0 ||
        !Number.isFinite(cfg.maxEtaSec) ||
        cfg.maxEtaSec <= 0
    ) {
        throw new RangeError(
            "Invalid ETA configuration"
        );
    }

    const weightTotal =
        cfg.weights.eta + cfg.weights.capacityFit;

    if (
        !Number.isFinite(cfg.weights.eta) ||
        cfg.weights.eta < 0 ||
        !Number.isFinite(cfg.weights.capacityFit) ||
        cfg.weights.capacityFit < 0 ||
        weightTotal <= 0
    ) {
        throw new RangeError(
            "Invalid ranking weights"
        );
    }

    return cfg;
}

module.exports = {
    createSimulatorConfig
};
