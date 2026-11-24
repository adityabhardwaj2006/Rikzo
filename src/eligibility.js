
const { assertValidLatLng } = require('./geo');

function isValidRequest(request) {
    if (!request || typeof request !== 'object') {
        return false;
    }

    if (
        typeof request.id !== 'string' ||
        request.id.length === 0
    ) {
        return false;
    }

    if (
        !request.pickup ||
        !request.dropoff
    ) {
        return false;
    }

    try {
        assertValidLatLng(
            request.pickup.lat,
            request.pickup.lng
        );

        assertValidLatLng(
            request.dropoff.lat,
            request.dropoff.lng
        );
    } catch {
        return false;
    }

    if (
        !Number.isInteger(request.requestedAt) ||
        request.requestedAt < 0
    ) {
        return false;
    }

    if (
        !Number.isInteger(request.passengers) ||
        request.passengers < 1 ||
        request.passengers > 2
    ) {
        return false;
    }

    return true;
}


function isEligible(driver, group, now, cfg) {

    
    if (!driver || typeof driver !== "object") {
        throw new TypeError("Invalid driver");
    }

    if (!Array.isArray(group) || group.length === 0) {
        throw new TypeError("Invalid group");
    }

    if (
        !Number.isFinite(now) ||
        !cfg ||
        !Number.isFinite(cfg.maxHeartbeatAgeMs) ||
        cfg.maxHeartbeatAgeMs < 0
    ) {
        throw new TypeError("Invalid eligibility configuration");
    }

    // if (
    //     cfg.excludedDriverIds &&
    //     cfg.excludedDriverIds.has(driver.id)
    // ) {
    //     return {
    //         ok: false,
    //         reason: "excluded"
    //     };
    // }

    const cooldownMs = cfg.cooldownMs ?? 0;
    const excludedDriverIds = cfg.excludedDriverIds ?? [];

    if (
        !Number.isFinite(cooldownMs) ||
        cooldownMs < 0 ||
        !(Array.isArray(excludedDriverIds) ||
          excludedDriverIds instanceof Set)
    ) {
        throw new TypeError("Invalid eligibility configuration");
    }

    // 1. Check driver status.
    if (driver.status === "on_trip") {
        return { ok: false, reason: "busy" };
    }

    if (driver.status !== "available") {
        return { ok: false, reason: "offline" };
    }

    // 2. Check whether this driver is excluded.
    const isExcluded = excludedDriverIds instanceof Set
        ? excludedDriverIds.has(driver.id)
        : excludedDriverIds.includes(driver.id);

    if (isExcluded) {
        return { ok: false, reason: "excluded" };
    }

    // 3. Calculate total passenger demand.
    let requiredSeats = 0;

    for (const request of group) {
        if (
            !request ||
            !Number.isInteger(request.passengers) ||
            request.passengers < 1
        ) {
            throw new TypeError("Invalid passenger request in group");
        }

        requiredSeats += request.passengers;
    }

    if (
        !Number.isInteger(driver.capacity) ||
        driver.capacity < requiredSeats
    ) {
        return { ok: false, reason: "seats" };
    }

    // 4. Check location freshness.
    const heartbeatAge = now - driver.lastHeartbeatAt;

    if (
        !Number.isFinite(driver.lastHeartbeatAt) ||
        heartbeatAge < 0 ||
        heartbeatAge > cfg.maxHeartbeatAgeMs
    ) {
        return { ok: false, reason: "stale" };
    }

    // 5. Check post-trip cooldown.
    if (driver.lastTripEndAt != null) {
        if (!Number.isFinite(driver.lastTripEndAt)) {
            return { ok: false, reason: "cooldown" };
        }

        const timeSinceLastTrip = now - driver.lastTripEndAt;

        if (timeSinceLastTrip < cooldownMs) {
            return { ok: false, reason: "cooldown" };
        }
    }

    return {
        ok: true,
        reason: null
    };
}



module.exports = {
    isValidRequest,
    isEligible
};



