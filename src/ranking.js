
const { haversineKm, assertValidLatLng } = require("./geo.js");
const { estimateSec } = require("./eta.js");

function getGroupInfo(group) {
    if (!Array.isArray(group) || group.length === 0) {
        throw new TypeError("Invalid group");
    }

    let totalPassengers = 0;

    for (const request of group) {
        if (
            !request ||
            !Number.isInteger(request.passengers) ||
            request.passengers < 1 ||
            !request.pickup
        ) {
            throw new TypeError("Invalid group request");
        }

        assertValidLatLng(
            request.pickup.lat,
            request.pickup.lng
        );

        totalPassengers += request.passengers;
    }

    return { totalPassengers };
}

function findNearestPickup(driver, group) {
    let nearestPickup = null;
    let nearestDistanceKm = Infinity;

    for (const request of group) {
        const pickup = request.pickup;

        const distanceKm = haversineKm(
            driver.lat,
            driver.lng,
            pickup.lat,
            pickup.lng
        );

        if (distanceKm < nearestDistanceKm) {
            nearestDistanceKm = distanceKm;
            nearestPickup = pickup;
        }
    }

    return {
        pickup: nearestPickup,
        distanceKm: nearestDistanceKm
    };
}

function score(driver, group, now, cfg) {
    if (!driver || typeof driver !== "object") {
        throw new TypeError("Invalid driver");
    }

    if (typeof driver.id !== "string" || !driver.id.trim()) {
        throw new TypeError("Invalid driver ID");
    }

    if (!Number.isInteger(driver.capacity) || driver.capacity < 1) {
        throw new TypeError("Invalid driver capacity");
    }

    if (!Number.isFinite(now)) {
        throw new TypeError("Invalid current time");
    }

    if (
        !cfg ||
        !Number.isFinite(cfg.assumedSpeedKmh) ||
        cfg.assumedSpeedKmh <= 0 ||
        !Number.isFinite(cfg.maxEtaSec) ||
        cfg.maxEtaSec <= 0
    ) {
        throw new TypeError("Invalid ranking configuration");
    }

    const weights = cfg.weights || {
        eta: 0.8,
        capacityFit: 0.2
    };

    if (
        !Number.isFinite(weights.eta) ||
        !Number.isFinite(weights.capacityFit) ||
        weights.eta < 0 ||
        weights.capacityFit < 0 ||
        weights.eta + weights.capacityFit <= 0
    ) {
        throw new TypeError("Invalid ranking weights");
    }

    assertValidLatLng(driver.lat, driver.lng);

    const { totalPassengers } = getGroupInfo(group);

    if (driver.capacity < totalPassengers) {
        throw new RangeError("Driver does not have enough seats");
    }

    // Find the nearest pickup in the group.
    const nearest = findNearestPickup(driver, group);

    // Calculate ETA to that pickup.
    const etaSec = estimateSec(
        driver,
        nearest.pickup,
        cfg
    );

    // Convert ETA into a score between 0 and 100.
    const etaScore = Math.max(
        0,
        100 * (1 - etaSec / cfg.maxEtaSec)
    );

    // Prefer vehicles that fit the group more closely.
    const capacityFitScore =
        (totalPassengers / driver.capacity) * 100;

    const totalWeight = weights.eta + weights.capacityFit;

    const totalScore = (
        etaScore * weights.eta +
        capacityFitScore * weights.capacityFit
    ) / totalWeight;

    return {
        driverId: driver.id,
        totalScore,
        etaSec,
        distanceKm: nearest.distanceKm,
        nearestPickup: nearest.pickup,
        scoredAt: now,

        breakdown: {
            etaScore,
            capacityFitScore,
            weights
        }
    };
}

function rank(drivers, group, now, cfg) {
    if (!Array.isArray(drivers)) {
        throw new TypeError("Drivers must be an array");
    }

    const results = drivers.map(driver =>
        score(driver, group, now, cfg)
    );

    results.sort((a, b) => {
        // 1. Higher total score first.
        if (a.totalScore !== b.totalScore) {
            return b.totalScore - a.totalScore;
        }

        // 2. Lower ETA first.
        if (a.etaSec !== b.etaSec) {
            return a.etaSec - b.etaSec;
        }

        // 3. Driver ID as final deterministic tie-breaker.
        if (a.driverId < b.driverId) return -1;
        if (a.driverId > b.driverId) return 1;

        return 0;
    });

    return results;
}

module.exports = {
    score,
    rank
};
