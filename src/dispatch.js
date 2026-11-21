
const { searchWithExpansion } = require("./dispatch-search.js");
const { rank } = require("./ranking.js");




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
                rejectedBy: searchResult.rejectedBy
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

    // 6. Rank eligible drivers.
    const rankedDrivers = rank(
        candidateDrivers,
        group,
        now,
        cfg
    );

    // 7. Select top K.
    const offers = rankedDrivers.slice(0, cfg.topK);

    return {
        status: "ok",
        groupId: groupId ?? null,
        offers,
        diagnostics: {
            radiusUsedKm: searchResult.radiusUsedKm,
            cellsVisited: searchResult.cellsVisited,
            rawScanned: searchResult.rawScanned,
            eligible: searchResult.eligible,
            ranked: rankedDrivers.length,
            rejectedBy: searchResult.rejectedBy
        }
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
    reserveDriver
};
