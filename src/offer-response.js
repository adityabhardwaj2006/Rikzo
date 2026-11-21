const { reserveDriver } = require("./dispatch.js");

function respondToOffer(
    registry,
    driverId,
    groupId,
    response,
    now,
    groupOfferStates,
    cfg
) {
    if (
        !registry ||
        typeof registry.get !== "function"
    ) {
        throw new TypeError("Invalid driver registry");
    }

    if (
        typeof driverId !== "string" ||
        !driverId.trim() ||
        typeof groupId !== "string" ||
        !groupId.trim()
    ) {
        throw new TypeError("Invalid driver or group ID");
    }

    if (!["accept", "reject", "timeout"].includes(response)) {
        throw new TypeError("Invalid offer response");
    }

    if (!Number.isFinite(now) || now < 0) {
        throw new TypeError("Invalid response time");
    }

    if (
        !(groupOfferStates instanceof Map) ||
        !cfg ||
        !Number.isFinite(cfg.cooldownMs) ||
        cfg.cooldownMs < 0
    ) {
        throw new TypeError("Invalid offer configuration");
    }

    const driver = registry.get(driverId);

    if (!driver) {
        return {
            success: false,
            reason: "driver_not_found"
        };
    }

    let groupState = groupOfferStates.get(groupId);
  
    if (!groupState) {
        groupState = {
            excludedDriverIds: new Set(),
            cooldownUntil: new Map()
        };

        groupOfferStates.set(groupId, groupState);
    }

    if (
        !(groupState.excludedDriverIds instanceof Set) ||
        !(groupState.cooldownUntil instanceof Map)
    ) {
        throw new TypeError("Invalid group offer state");
    }

    if (response === "accept") {
        const reserved = reserveDriver(
            registry,
            driverId,
            groupId,
            now
        );

        if (!reserved) {
            return {
                success: false,
                reason: "reservation_failed"
            };
        }

        return {
            success: true,
            status: "accepted",
            driverId,
            groupId
        };
    }

    // Reject or timeout: driver remains available.
    if (driver.status !== "available") {
        return {
            success: false,
            reason: "driver_not_available"
        };
    }

    groupState.excludedDriverIds.add(driverId);

    groupState.cooldownUntil.set(
        driverId,
        now + cfg.cooldownMs
    );

    return {
        success: true,
        status: response === "reject" ? "rejected" : "timed_out",
        driverId,
        groupId,
        cooldownUntil: now + cfg.cooldownMs
    };
}

module.exports = { respondToOffer };