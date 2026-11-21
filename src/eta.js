
const { haversineKm, assertValidLatLng } = require("./geo.js");

function estimateSec(driver, pickup, cfg) {
    // 1. Validate inputs
    if (!driver || typeof driver !== "object") {
        throw new TypeError("Invalid driver");
    }

    if (!pickup || typeof pickup !== "object") {
        throw new TypeError("Invalid pickup location");
    }

    if (!cfg || !Number.isFinite(cfg.assumedSpeedKmh) ||
        cfg.assumedSpeedKmh <= 0) {
        throw new TypeError("Invalid ETA configuration");
    }

    // 2. Validate coordinates
    assertValidLatLng(driver.lat, driver.lng);
    assertValidLatLng(pickup.lat, pickup.lng);

    // 3. Calculate straight-line distance
    const distanceKm = haversineKm(
        driver.lat,
        driver.lng,
        pickup.lat,
        pickup.lng
    );

    // 4. Convert distance into estimated travel time
    const etaSec = (distanceKm / cfg.assumedSpeedKmh) * 3600;

    return Math.ceil(etaSec);
}

module.exports = {
    estimateSec
};
