
const { searchWithExpansion } = require("./dispatch-search.js");
const { rank } = require("./ranking.js");
const { bruteForceNearby } = require("./candidate-search.js");
const { isEligible } = require("./eligibility.js");
const { performance } = require("node:perf_hooks");




function dispatchGroup(registry, group, now, cfg) {
    // 1. Validate basic inputs.
    if (
        !registry ||
        typeof registry.get !== "function"
    ) {
        throw new TypeError("Invalid driver registry");
    }

    if (
        !cfg ||
        !cfg.h3Index ||
        !cfg.hub ||
        !Number.isInteger(cfg.topK) ||
        cfg.topK < 1
    ) {
        throw new TypeError("Invalid dispatch configuration");
    }

    if (!Number.isFinite(now) || now < 0) {
        throw new TypeError("Invalid dispatch time");
    }

    // 2. Build a temporary Set of drivers whose cooldown is active.
    const activeExcludedDriverIds = new Set();
    const groupId = cfg.groupId;

    if (cfg.groupOfferStates instanceof Map && groupId) {
        const groupState = cfg.groupOfferStates.get(groupId);

        if (groupState) {
            if (
                !(groupState.excludedDriverIds instanceof Set) ||
                !(groupState.cooldownUntil instanceof Map)
            ) {
                throw new TypeError("Invalid group offer state");
            }

            for (const [driverId, cooldownUntil] of groupState.cooldownUntil) {
                if (now < cooldownUntil) {
                    activeExcludedDriverIds.add(driverId);
                }
            }
        }
    }
    if (
        cfg.excludedDriverIds !== undefined &&
        !(cfg.excludedDriverIds instanceof Set) &&
        !Array.isArray(cfg.excludedDriverIds)
    ) {
        throw new TypeError("Invalid excluded driver IDs");
    }
    for (const driverId of cfg.excludedDriverIds ?? []) {
        activeExcludedDriverIds.add(driverId);
    }

    // 3. Search for eligible nearby drivers.
    const searchResult = searchWithExpansion(
        registry,
        cfg.h3Index,
        group,
        cfg.hub,
        now,
        {
            ...cfg,
            excludedDriverIds: activeExcludedDriverIds
        }
    );

    // 4. No eligible drivers found.
    if (searchResult.drivers.length === 0) {
        return {
            status: "no_driver",
            groupId: groupId ?? null,
            offers: [],
            diagnostics: {
                radiusUsedKm: searchResult.radiusUsedKm,
                cellsVisited: searchResult.cellsVisited,
                rawScanned: searchResult.rawScanned,
                eligible: searchResult.eligible,
                ranked: 0,
                rejectedBy: searchResult.rejectedBy,
                graphDistance: searchResult.graphDistance
            }
        };
    }

    // 5. Retrieve full driver objects.
    const candidateDrivers = [];

    for (const candidate of searchResult.drivers) {
        const driver = registry.get(candidate.id);

        if (driver) {
            candidateDrivers.push(driver);
        }
    }

    if (candidateDrivers.length === 0) {
        return {
            status: "no_driver",
            groupId: groupId ?? null,
            offers: [],
            diagnostics: {
                radiusUsedKm: searchResult.radiusUsedKm,
                cellsVisited: searchResult.cellsVisited,
                rawScanned: searchResult.rawScanned,
                eligible: searchResult.eligible,
                ranked: 0,
                rejectedBy: searchResult.rejectedBy,
                graphDistance: searchResult.graphDistance
            }
        };
    }

    // 6. Rank eligible drivers.
    const rankingStartedAt = cfg.performanceStats
        ? performance.now()
        : 0;
    const rankedDrivers = rank(
        candidateDrivers,
        group,
        now,
        cfg
    );
    if (cfg.performanceStats) {
        cfg.performanceStats.driverRankingMs +=
            performance.now() - rankingStartedAt;
    }

    // 7. Select top K.
    const routableRankedDrivers = rankedDrivers.filter(driver =>
        driver.graphEtaSec !== Infinity
    );
    const offers = routableRankedDrivers.slice(0, cfg.topK);
    const graphEtaDiagnostics = rankedDrivers.graphEtaDiagnostics ?? null;

    return {
        status: offers.length > 0 ? "ok" : "no_driver",
        groupId: groupId ?? null,
        offers,
        diagnostics: {
            radiusUsedKm: searchResult.radiusUsedKm,
            cellsVisited: searchResult.cellsVisited,
            rawScanned: searchResult.rawScanned,
            eligible: searchResult.eligible,
            ranked: rankedDrivers.length,
            rejectedBy: searchResult.rejectedBy,
            graphEta: graphEtaDiagnostics,
            graphDistance: searchResult.graphDistance
        }
    };
}

function dispatchNearestGroup(registry, group, now, cfg, searchMode) {
    if (!["brute-force", "grid"].includes(searchMode)) {
        throw new TypeError("Invalid nearest-driver search mode");
    }

    if (
        !registry ||
        typeof registry.get !== "function" ||
        !Array.isArray(group) ||
        group.length !== 1 ||
        !cfg ||
        !cfg.h3Index ||
        !Array.isArray(cfg.radiiKm) ||
        cfg.radiiKm.length === 0 ||
        !Number.isInteger(cfg.topK) ||
        cfg.topK < 1
    ) {
        throw new TypeError("Invalid nearest-driver dispatch configuration");
    }

    const request = group[0];
    const radiusKm = cfg.radiiKm[cfg.radiiKm.length - 1];
    const excludedDriverIds = new Set();
    const groupState = cfg.groupOfferStates?.get(cfg.groupId);

    if (groupState) {
        for (const [driverId, cooldownUntil] of groupState.cooldownUntil) {
            if (now < cooldownUntil) {
                excludedDriverIds.add(driverId);
            }
        }
    }
    if (
        cfg.excludedDriverIds !== undefined &&
        !(cfg.excludedDriverIds instanceof Set) &&
        !Array.isArray(cfg.excludedDriverIds)
    ) {
        throw new TypeError("Invalid excluded driver IDs");
    }
    for (const driverId of cfg.excludedDriverIds ?? []) {
        excludedDriverIds.add(driverId);
    }

    const eligible = searchMode === "grid"
        ? searchWithExpansion(
            registry,
            cfg.h3Index,
            group,
            request.pickup,
            now,
            {
                ...cfg,
                minEligibleDrivers: 1,
                excludedDriverIds
            }
        ).drivers
        : bruteForceNearby(
            registry,
            request.pickup.lat,
            request.pickup.lng,
            radiusKm,
            cfg.performanceStats
        ).filter(candidate => {
            const driver = registry.get(candidate.id);
            const eligibilityStartedAt = cfg.performanceStats
                ? performance.now()
                : 0;
            const isDriverEligible = driver && isEligible(
                driver,
                group,
                now,
                { ...cfg, excludedDriverIds }
            ).ok;
            if (cfg.performanceStats) {
                cfg.performanceStats.eligibilityMs +=
                    performance.now() - eligibilityStartedAt;
                cfg.performanceStats.eligibilityChecks++;
            }
            return isDriverEligible;
        });

    const offers = eligible
        .slice(0, 1)
        .map(candidate => ({
            driverId: candidate.id,
            distanceKm: candidate.distanceKm
        }));

    return {
        status: offers.length > 0 ? "ok" : "no_driver",
        groupId: cfg.groupId ?? null,
        offers
    };
}


function reserveDriver(registry, driverId, groupId, now) {
    // 1. Validate registry.
    if (
        !registry ||
        typeof registry.get !== "function" ||
        typeof registry.setStatus !== "function"
    ) {
        throw new TypeError("Invalid driver registry");
    }

    // 2. Validate arguments.
    if (
        typeof driverId !== "string" ||
        !driverId.trim() ||
        typeof groupId !== "string" ||
        !groupId.trim() ||
        !Number.isFinite(now) ||
        now < 0
    ) {
        throw new TypeError("Invalid reservation details");
    }

    // 3. Retrieve driver.
    const driver = registry.get(driverId);

    // Driver does not exist.
    if (!driver) {
        return false;
    }

    // 4. Only available drivers can be reserved.
    if (driver.status !== "available") {
        return false;
    }

    // 5. Change driver status.
    registry.setStatus(driverId, "on_trip");

    return true;
}


module.exports = {
    dispatchGroup,
    dispatchNearestGroup,
    reserveDriver
};
