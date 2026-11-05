
const { haversineKm } = require("./geo.js");

function calculateMetrics(result, cfg) {
    if (
    !result ||
    !Array.isArray(result.dispatchedGroups) ||
    !Array.isArray(result.soloRiders) ||
    !Array.isArray(result.cancelledRiders) ||
    !cfg ||
    !cfg.hub ||
    !Number.isInteger(cfg.capacity) ||
    cfg.capacity < 1
) {
    throw new TypeError("Invalid metrics input");
}

    const groups = result.dispatchedGroups;
    

    let totalPassengers = 0;
    let totalSeats = 0;
    let totalGroupSize = 0;
    let totalWaitMs = 0;
    let totalDetourKm = 0;
    let totalDetourRatio = 0;
    let riderCount = 0;

    const waitingTimes = [];

    for (const group of groups) {
        if (
            !group.route ||
            !Array.isArray(group.route.pickupOrder) ||
            !Array.isArray(group.route.order)
        ) {
            throw new TypeError("Invalid group route");
        }
        const riders = group.riders;

        if (!Array.isArray(riders) || riders.length === 0) {
            throw new TypeError("Invalid dispatched group");
        }

        if (!Number.isFinite(group.dispatchedAt)) {
            throw new TypeError("Invalid dispatch time");
        }

        const seatsUsed = riders.reduce(
            (total, rider) => total + rider.passengers,
            0
        );

        totalPassengers += seatsUsed;
        totalSeats += cfg.capacity;
        totalGroupSize += riders.length;

        // Calculate waiting time for every rider.
        for (const rider of riders) {
            const waitMs = Math.max(
                0,
                group.dispatchedAt - rider.requestedAt
            );

            waitingTimes.push(waitMs / 60000);
            totalWaitMs += waitMs;
            riderCount++;
        }

        // Calculate each passenger's in-vehicle distance.
        const inVehicleDistances = new Map(
            riders.map(rider => [rider, 0])
        );

        const directDistances = new Map();

        for (const rider of riders) {
            directDistances.set(
                rider,
                haversineKm(
                    rider.pickup.lat,
                    rider.pickup.lng,
                    rider.dropoff.lat,
                    rider.dropoff.lng
                )
            );
        }

        const onboard = new Set();
        let current = cfg.hub;

        // Follow the same pickup order as route-order.js.
        for (const rider of group.route.pickupOrder) {
            const legDistance = haversineKm(
                current.lat,
                current.lng,
                rider.pickup.lat,
                rider.pickup.lng
            );

            for (const passenger of onboard) {
                inVehicleDistances.set(
                    passenger,
                    inVehicleDistances.get(passenger) + legDistance
                );
            }

            current = rider.pickup;
            onboard.add(rider);
        }

        // Follow the optimized drop-off order.
        for (const rider of group.route.order) {
            const legDistance = haversineKm(
                current.lat,
                current.lng,
                rider.dropoff.lat,
                rider.dropoff.lng
            );

            for (const passenger of onboard) {
                inVehicleDistances.set(
                    passenger,
                    inVehicleDistances.get(passenger) + legDistance
                );
            }

            current = rider.dropoff;
            onboard.delete(rider);
        }

        // Calculate additional distance for every passenger.
        for (const rider of riders) {
            const direct = directDistances.get(rider);
            const actual = inVehicleDistances.get(rider);

            totalDetourKm += Math.max(0, actual - direct);

            if (direct > 0) {
                totalDetourRatio += actual / direct;
            }
        }
    }

    // Sort waiting times for percentile calculation.
    waitingTimes.sort((a, b) => a - b);

    const averageWaitMinutes = riderCount > 0
        ? totalWaitMs / riderCount / 60000
        : 0;

    const p95WaitMinutes = riderCount > 0
        ? waitingTimes[Math.ceil(0.95 * riderCount) - 1]
        : 0;

    const dispatchedRiderCount = groups.reduce(
        (total, group) => total + group.riders.length,
        0
    );

    const soloFallbackCount = result.soloRiders.length;
    const cancellationCount = result.cancelledRiders.length;

    return {
        fillRate: totalSeats > 0
            ? totalPassengers / totalSeats
            : 0,

        averageWaitMinutes,

        p95WaitMinutes,

        averageGroupSize: groups.length > 0
            ? totalGroupSize / groups.length
            : 0,

        averageDetourKm: riderCount > 0
            ? totalDetourKm / riderCount
            : 0,

        averageDetourRatio: riderCount > 0
            ? totalDetourRatio / riderCount
            : 0,

        dispatchedGroups: groups.length,
        dispatchedRiders: dispatchedRiderCount,
        soloFallbackCount,
        cancellationCount
    };
}

module.exports = {
    calculateMetrics
};
