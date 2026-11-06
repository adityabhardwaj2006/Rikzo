
const { haversineKm, assertValidLatLng } = require("./geo.js");

function bruteForceNearby(registry, lat, lng, radiusKm) {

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

        // Only available drivers can accept new passengers.
        if (driver.status !== "available") {
            continue;
        }

        // Calculate distance from passenger to driver.
        const distanceKm = haversineKm(
            lat,
            lng,
            driver.lat,
            driver.lng
        );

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
    nearbyDrivers.sort((a, b) => {
        if (a.distanceKm !== b.distanceKm) {
            return a.distanceKm - b.distanceKm;
        }

        return a.id.localeCompare(b.id);
    });

    return nearbyDrivers;
}

module.exports = {
    bruteForceNearby
};
