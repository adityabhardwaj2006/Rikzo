
const { haversineKm, assertValidLatLng } = require("./geo.js");
const { isEligible } = require("./eligibility.js");
const { performance } = require("node:perf_hooks");
const { assertSpatialIndex } = require("./spatial-index.js");
const {
    checkGraphDistance,
    summarizeDistanceDecisions
} = require("./routing/graph-distance-eligibility.js");

function searchWithExpansion(registry, h3Index, group, hub, now, cfg) {
    // Validate dependencies.
    if (
        !registry ||
        typeof registry.get !== "function" ||
        !h3Index
    ) {
        throw new TypeError("Invalid search dependencies");
    }
    assertSpatialIndex(h3Index);

    if (!Array.isArray(group) || group.length === 0) {
        throw new TypeError("Invalid passenger group");
    }

    assertValidLatLng(hub.lat, hub.lng);

    if (
        !Number.isFinite(now) ||
        !cfg ||
        !Array.isArray(cfg.radiiKm) ||
        cfg.radiiKm.length === 0 ||
        !Number.isInteger(cfg.minEligibleDrivers) ||
        cfg.minEligibleDrivers < 1
    ) {
        throw new TypeError("Invalid search configuration");
    }

    // Validate that radii are positive and strictly increasing.
    for (let i = 0; i < cfg.radiiKm.length; i++) {
        if (
            !Number.isFinite(cfg.radiiKm[i]) ||
            cfg.radiiKm[i] <= 0 ||
            (i > 0 && cfg.radiiKm[i] <= cfg.radiiKm[i - 1])
        ) {
            throw new RangeError("Invalid radius ladder");
        }
    }

    const processed = new Set();
    const eligibleDrivers = [];
    const stats = cfg.performanceStats;

    const rejectedBy = {
        busy: 0,
        offline: 0,
        seats: 0,
        stale: 0,
        excluded: 0,
        cooldown: 0
    };
    const graphDistanceDecisions = [];
    if (cfg.maxRoadPickupDistanceKm != null) {
        if (
            !Number.isFinite(cfg.maxRoadPickupDistanceKm) ||
            cfg.maxRoadPickupDistanceKm < 0 ||
            !cfg.graphEtaProvider
        ) {
            throw new TypeError("Invalid graph-distance eligibility configuration");
        }
        rejectedBy.graphDistance = 0;
    }

    let rawScanned = 0;
    let radiusUsedKm = 0;
    let regionsVisited = 0;

    // Try each radius, starting with the smallest.
    for (const radiusKm of cfg.radiiKm) {
        radiusUsedKm = radiusKm;

        const searchResult = h3Index.candidatesWithin(
            hub.lat,
            hub.lng,
            radiusKm
        );
        if (
            !searchResult ||
            !Array.isArray(searchResult.candidateIds) ||
            !searchResult.candidateIds.every(id => typeof id === "string") ||
            !Number.isSafeInteger(searchResult.regionsVisited) ||
            searchResult.regionsVisited < 0 ||
            !Number.isSafeInteger(searchResult.candidatesScanned) ||
            searchResult.candidatesScanned < 0
        ) {
            throw new TypeError("Invalid spatial-index search result");
        }

        regionsVisited = Math.max(
            regionsVisited,
            searchResult.regionsVisited
        );

        const candidateIds = searchResult.candidateIds;

        for (const id of candidateIds) {
            // Don't process a driver twice.
            if (processed.has(id)) {
                continue;
            }

            const driver = registry.get(id);

            if (!driver) {
                continue;
            }
            if (stats) {
                stats.rawDriversScanned++;
            }

            // Apply exact distance filtering.
            const distanceStartedAt = stats ? performance.now() : 0;
            const distanceKm = haversineKm(
                hub.lat,
                hub.lng,
                driver.lat,
                driver.lng
            );
            if (stats) {
                stats.exactDistanceMs += performance.now() - distanceStartedAt;
                stats.exactDistanceChecks++;
            }

            if (distanceKm > radiusKm) {
                continue;
            }

            processed.add(id);
            rawScanned++;

            // Apply driver eligibility rules.
            const eligibilityStartedAt = stats ? performance.now() : 0;
            const result = isEligible(
                driver,
                group,
                now,
                cfg
            );
            if (stats) {
                stats.eligibilityMs += performance.now() - eligibilityStartedAt;
                stats.eligibilityChecks++;
            }

            if (!result.ok) {
                rejectedBy[result.reason]++;
                continue;
            }

            if (cfg.maxRoadPickupDistanceKm != null) {
                const graphDecision = checkGraphDistance({
                    graph: cfg.graphEtaProvider.graph ?? cfg.graph,
                    graphEta: cfg.graphEtaProvider,
                    driver,
                    group,
                    maxRoadDistanceKm: cfg.maxRoadPickupDistanceKm
                });
                graphDistanceDecisions.push(graphDecision);
                if (!graphDecision.ok) {
                    rejectedBy.graphDistance++;
                    continue;
                }
            }

            eligibleDrivers.push({
                id: driver.id,
                distanceKm
            });
        }

        // Stop when enough eligible drivers are found.
        if (
            eligibleDrivers.length >=
            cfg.minEligibleDrivers
        ) {
            break;
        }
    }

    // Nearest eligible driver first.
    const rankingStartedAt = stats ? performance.now() : 0;
    eligibleDrivers.sort((a, b) => {
        if (a.distanceKm !== b.distanceKm) {
            return a.distanceKm - b.distanceKm;
        }

        return a.id.localeCompare(b.id);
    });
    if (stats) {
        stats.driverRankingMs += performance.now() - rankingStartedAt;
        stats.eligibleDriversFound += eligibleDrivers.length;
    }

        return {
            drivers: eligibleDrivers,
            radiusUsedKm,
            cellsVisited: regionsVisited,
            regionsVisited,
            rawScanned,
            eligible: eligibleDrivers.length,
            rejectedBy,
            graphDistance: cfg.maxRoadPickupDistanceKm != null
                ? summarizeDistanceDecisions(graphDistanceDecisions)
                : null,
            foundEnough:
                eligibleDrivers.length >= cfg.minEligibleDrivers
        };
}

module.exports = {
    searchWithExpansion
};
