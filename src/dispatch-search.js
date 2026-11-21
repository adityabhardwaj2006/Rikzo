
const { haversineKm, assertValidLatLng } = require("./geo.js");
const { isEligible } = require("./eligibility.js");

function searchWithExpansion(registry, h3Index, group, hub, now, cfg) {
    // Validate dependencies.
    if (
        !registry ||
        typeof registry.get !== "function" ||
        !h3Index ||
        typeof h3Index.candidateSearch !== "function"
    ) {
        throw new TypeError("Invalid search dependencies");
    }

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
    const visitedCells = new Set();
    const eligibleDrivers = [];

    const rejectedBy = {
        busy: 0,
        offline: 0,
        seats: 0,
        stale: 0,
        excluded: 0,
        cooldown: 0
    };

    let rawScanned = 0;
    let radiusUsedKm = 0;

    // Try each radius, starting with the smallest.
    for (const radiusKm of cfg.radiiKm) {
        radiusUsedKm = radiusKm;

        const searchResult = h3Index.candidateSearch(
            hub.lat,
            hub.lng,
            radiusKm
        );

        // Count unique H3 cells visited across expansions.
        for (const cell of searchResult.cells) {
            visitedCells.add(cell);
        }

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

            // Apply exact distance filtering.
            const distanceKm = haversineKm(
                hub.lat,
                hub.lng,
                driver.lat,
                driver.lng
            );

            if (distanceKm > radiusKm) {
                continue;
            }

            processed.add(id);
            rawScanned++;

            // Apply driver eligibility rules.
            const result = isEligible(
                driver,
                group,
                now,
                cfg
            );

            if (!result.ok) {
                rejectedBy[result.reason]++;
                continue;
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
    eligibleDrivers.sort((a, b) => {
        if (a.distanceKm !== b.distanceKm) {
            return a.distanceKm - b.distanceKm;
        }

        return a.id.localeCompare(b.id);
    });

        return {
            drivers: eligibleDrivers,
            radiusUsedKm,
            cellsVisited: visitedCells.size,
            rawScanned,
            eligible: eligibleDrivers.length,
            rejectedBy,
            foundEnough:
                eligibleDrivers.length >= cfg.minEligibleDrivers
        };
}

module.exports = {
    searchWithExpansion
};
