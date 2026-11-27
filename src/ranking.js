
const { haversineKm, assertValidLatLng } = require("./geo.js");
const { estimateSec } = require("./eta.js");
const { performance } = require("node:perf_hooks");
const { createStraightLineEta } = require("./routing/straight-line-eta.js");
const { validateEtaProvider, validateEtaResult } = require("./routing/eta-provider.js");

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

    const straightProvider = cfg.etaProvider
        ? validateEtaProvider(cfg.etaProvider)
        : createStraightLineEta({ assumedSpeedKmh: cfg.assumedSpeedKmh });

    const results = drivers.map(driver => {
        const nearest = findNearestPickup(driver, group);
        const eta = validateEtaResult(straightProvider.estimate(driver, nearest.pickup));
        const { totalPassengers } = getGroupInfo(group);
        const etaScore = Math.max(
            0,
            100 * (1 - eta.etaSec / cfg.maxEtaSec)
        );
        const capacityFitScore =
            (totalPassengers / driver.capacity) * 100;
        const weights = cfg.weights || { eta: 0.8, capacityFit: 0.2 };
        const totalWeight = weights.eta + weights.capacityFit;
        const totalScore = (
            etaScore * weights.eta +
            capacityFitScore * weights.capacityFit
        ) / totalWeight;
        return {
            driverId: driver.id,
            totalScore,
            etaSec: eta.etaSec,
            straightLineEtaSec: eta.etaSec,
            straightLineDistanceKm: eta.distanceKm,
            graphEtaSec: null,
            graphDistanceKm: null,
            distanceKm: nearest.distanceKm,
            nearestPickup: nearest.pickup,
            scoredAt: now,
            breakdown: {
                etaScore,
                capacityFitScore,
                weights
            }
        };
    });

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

    if (cfg.graphEtaProvider) {
        validateEtaProvider(cfg.graphEtaProvider);
        const shortlistSize = Number.isInteger(cfg.graphShortlistK)
            ? Math.min(cfg.graphShortlistK, results.length)
            : Math.min(cfg.topK ?? results.length, results.length);
        const rerankStartedAt = performance.now();
        let graphRouteCalls = 0;
        let unreachableRoutes = 0;

        for (const result of results.slice(0, shortlistSize)) {
            const driver = drivers.find(candidate => candidate.id === result.driverId);
            graphRouteCalls++;
            const graphEta = validateEtaResult(cfg.graphEtaProvider.estimate(
                driver,
                result.nearestPickup,
                { includeRoute: true }
            ));
            if (graphEta.found) {
                result.graphEtaSec = graphEta.etaSec;
                result.graphDistanceKm = graphEta.distanceKm;
                result.graphRouteNodeIds = graphEta.routeNodeIds;
                result.etaSec = graphEta.etaSec;
            } else {
                unreachableRoutes++;
                result.graphEtaSec = Infinity;
                result.graphDistanceKm = null;
                result.graphRouteNodeIds = null;
                result.etaSec = Infinity;
            }
        }

        const sortedGraphCandidates = results
            .slice(0, shortlistSize)
            .sort((a, b) => {
            const aEta = a.graphEtaSec ?? a.straightLineEtaSec;
            const bEta = b.graphEtaSec ?? b.straightLineEtaSec;
            if (aEta !== bEta) {
                if (!Number.isFinite(aEta)) return 1;
                if (!Number.isFinite(bEta)) return -1;
                return aEta - bEta;
            }
            if (a.driverId < b.driverId) return -1;
            if (a.driverId > b.driverId) return 1;
            return 0;
        });
        const unshortlistedCandidates = results.slice(shortlistSize);
        results.splice(
            0,
            results.length,
            ...sortedGraphCandidates,
            ...unshortlistedCandidates
        );
        results.graphEtaDiagnostics = {
            graphRouteCalls,
            unreachableRoutes,
            rerankMs: performance.now() - rerankStartedAt,
            shortlistSize
        };
    }

    return results;
}

module.exports = {
    score,
    rank
};
