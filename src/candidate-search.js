
const { haversineKm, assertValidLatLng } = require("./geo.js");
const { performance } = require("node:perf_hooks");

function bruteForceNearby(registry, lat, lng, radiusKm, performanceStats = null) {

    // Validate the search location.
    assertValidLatLng(lat, lng);

    if (!Number.isFinite(radiusKm) || radiusKm < 0) {
        throw new RangeError("Invalid search radius");
    }

    if (!registry || typeof registry.values !== "function") {
        throw new TypeError("Invalid driver registry");
    }

    // Get all registered drivers.
    const drivers = registry.values();

    const nearbyDrivers = [];

    // Check every driver.
    for (const driver of drivers) {
        if (performanceStats) {
            performanceStats.rawDriversScanned++;
        }

        // Only available drivers can accept new passengers.
        if (driver.status !== "available") {
            continue;
        }

        // Calculate distance from passenger to driver.
        const distanceStartedAt = performanceStats
            ? performance.now()
            : 0;
        const distanceKm = haversineKm(
            lat,
            lng,
            driver.lat,
            driver.lng
        );
        if (performanceStats) {
            performanceStats.exactDistanceMs +=
                performance.now() - distanceStartedAt;
            performanceStats.exactDistanceChecks++;
        }

        // Include drivers on the radius boundary too.
        if (distanceKm <= radiusKm) {
            nearbyDrivers.push({
                id: driver.id,
                distanceKm
            });
        }
    }

    // Nearest driver first.
    // If distances are equal, sort by driver ID.
    const sortStartedAt = performanceStats
        ? performance.now()
        : 0;
    nearbyDrivers.sort((a, b) => {
        if (a.distanceKm !== b.distanceKm) {
            return a.distanceKm - b.distanceKm;
        }

        return a.id.localeCompare(b.id);
    });
    if (performanceStats) {
        performanceStats.driverRankingMs +=
            performance.now() - sortStartedAt;
        performanceStats.eligibleDriversFound += nearbyDrivers.length;
    }

    return nearbyDrivers;
}

 

function h3Nearby(registry, h3Index, lat, lng, radiusKm) {
    if (!registry || !h3Index) {
        throw new TypeError("Invalid search dependencies");
    }

    if (!Number.isFinite(radiusKm) || radiusKm < 0) {
        throw new RangeError("Invalid search radius");
    }

    // Step 1: Get candidate driver IDs from H3.
    const candidateIds = h3Index.candidateIds(
        lat,
        lng,
        radiusKm
    );

    const nearbyDrivers = [];

    // Step 2: Retrieve each driver from the registry.
    for (const id of candidateIds) {
        const driver = registry.get(id);

        if (!driver) continue;

        // Step 3: Only consider available drivers.
        if (driver.status !== "available") continue;

        // Step 4: Calculate exact GPS distance.
        const distanceKm = haversineKm(
            lat,
            lng,
            driver.lat,
            driver.lng
        );

        // Step 5: Keep only drivers inside the radius.
        if (distanceKm <= radiusKm) {
            nearbyDrivers.push({
                id: driver.id,
                distanceKm
            });
        }
    }

    // Step 6: Sort nearest first.
    nearbyDrivers.sort((a, b) => {
        if (a.distanceKm !== b.distanceKm) {
            return a.distanceKm - b.distanceKm;
        }

        return a.id.localeCompare(b.id);
    });

    return nearbyDrivers;
}

module.exports = {
    bruteForceNearby,
    h3Nearby
};