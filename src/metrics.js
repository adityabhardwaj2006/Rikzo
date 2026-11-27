
const { haversineKm } = require("./geo.js");

function percentile(values, p) {
    if (!Array.isArray(values)) {
        throw new TypeError("values must be an array");
    }

    if (!Number.isFinite(p) || p < 0 || p > 100) {
        throw new RangeError("percentile must be between 0 and 100");
    }

    if (values.length === 0) {
        return 0;
    }

    if (!values.every(Number.isFinite)) {
        throw new TypeError("All values must be finite numbers");
    }

    const sorted = [...values].sort((a, b) => a - b);

    const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));

    return sorted[rank - 1];
}


// Avoid counting the same ready group repeatedly.
function getUniqueGroups(groups) {
    const uniqueGroups = new Map();

    for (const group of groups) {
        if (
            !group ||
            !Array.isArray(group.riders) ||
            group.riders.length === 0
        ) {
            throw new TypeError("Invalid dispatched group");
        }

        const key = group.riders
            .map(rider => rider.id)
            .sort()
            .join("|");

        if (!uniqueGroups.has(key)) {
            uniqueGroups.set(key, group);
        }
    }

    return Array.from(uniqueGroups.values());
}


// Calculate the Gini coefficient for trip counts.
function calculateGini(values) {
    if (!Array.isArray(values)) {
        throw new TypeError("Trip counts must be an array");
    }

    if (
        !values.every(
            value => Number.isInteger(value) && value >= 0
        )
    ) {
        throw new TypeError("Trip counts must be non-negative integers");
    }

    if (values.length === 0) {
        return 0;
    }

    const sorted = [...values].sort((a, b) => a - b);
    const total = sorted.reduce((sum, value) => sum + value, 0);

    if (total === 0) {
        return 0;
    }

    const weightedSum = sorted.reduce(
        (sum, value, index) => sum + (index + 1) * value,
        0
    );

    return (
        (2 * weightedSum) / (sorted.length * total) -
        (sorted.length + 1) / sorted.length
    );
}


function getCompletedEvents(events) {
    return events.filter(
        event =>
            event.type === "completed" ||
            event.type === "trip_completed"
    );
}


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

    const events = result.state?.events ?? [];

    if (!Array.isArray(events)) {
        throw new TypeError("Invalid simulation events");
    }

    const completedEvents = getCompletedEvents(events);
    const tripStartedAtByGroupId = new Map(
        events
            .filter(event =>
                event.type === "trip_started" &&
                event.groupId &&
                Number.isFinite(event.at)
            )
            .map(event => [event.groupId, event.at])
    );
    const completedRequestIds = new Set(
        completedEvents.flatMap(event => event.requestIds ?? [])
    );

    const groups = getUniqueGroups(result.dispatchedGroups);

    const groupSizeDistribution = {
        1: 0,
        2: 0,
        3: 0,
        4: 0
    };

    let totalPassengers = 0;
    let totalSeats = 0;
    let totalGroupSize = 0;
    let totalWaitMs = 0;
    let totalDetourKm = 0;
    let totalDetourRatio = 0;
    let riderCount = 0;
    let detourRiderCount = 0;
    let detourRatioCount = 0;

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
        const groupSize = riders.length;

        if (groupSizeDistribution[groupSize] !== undefined) {
            groupSizeDistribution[groupSize]++;
        }

        if (!Number.isFinite(group.dispatchedAt)) {
            throw new TypeError("Invalid dispatch time");
        }

        const seatsUsed = riders.reduce((total, rider) => {
            if (
                !Number.isInteger(rider.passengers) ||
                rider.passengers < 1
            ) {
                throw new TypeError("Invalid rider passenger count");
            }

            return total + rider.passengers;
        }, 0);

        totalPassengers += seatsUsed;
        totalSeats += cfg.capacity;
        totalGroupSize += riders.length;

        // Request arrival -> trip start.
        for (const rider of riders) {
            if (!completedRequestIds.has(rider.id)) {
                continue;
            }

            const requestState = result.state?.requestStates instanceof Map
                ? result.state.requestStates.get(rider.id)
                : undefined;
            const serviceStartedAt = requestState?.groupId
                ? tripStartedAtByGroupId.get(requestState.groupId)
                : undefined;
            const waitMs = Math.max(
                0,
                (serviceStartedAt ?? group.dispatchedAt) - rider.requestedAt
            );

            waitingTimes.push(waitMs / 60000);
            totalWaitMs += waitMs;
            riderCount++;
        }

        // Calculate each rider's in-vehicle distance.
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

        // Pickup route.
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

        // Drop-off route.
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

        for (const rider of riders) {
            const direct = directDistances.get(rider);
            const actual = inVehicleDistances.get(rider);

            totalDetourKm += Math.max(0, actual - direct);
            detourRiderCount++;

            if (direct > 0) {
                totalDetourRatio += actual / direct;
                detourRatioCount++;
            }
        }
    }

    // ------------------------------------------
    // WAITING TIME METRICS
    // ------------------------------------------

    const averageWaitMinutes = riderCount > 0
        ? totalWaitMs / riderCount / 60000
        : 0;

    const p50WaitMinutes = percentile(waitingTimes, 50);
    const p90WaitMinutes = percentile(waitingTimes, 90);
    const p95WaitMinutes = percentile(waitingTimes, 95);
    const p99WaitMinutes = percentile(waitingTimes, 99);
    const maxWaitMinutes = waitingTimes.length > 0
        ? waitingTimes.reduce((maximum, value) =>
            Math.max(maximum, value),
        0)
        : 0;

    const dispatchedRiderCount = groups.reduce(
        (total, group) => total + group.riders.length,
        0
    );

    // ------------------------------------------
    // COMPLETED AND UNSERVED RIDERS
    // ------------------------------------------

    const servedRequestIds = new Set();

    for (const event of completedEvents) {
        if (Array.isArray(event.requestIds)) {
            for (const requestId of event.requestIds) {
                servedRequestIds.add(requestId);
            }
        }
    }

    const requestStates = result.state?.requestStates;

    const totalRequests = requestStates instanceof Map
        ? requestStates.size
        : servedRequestIds.size;

    const servedRiders = servedRequestIds.size;

    const unservedRiders = Math.max(
        0,
        totalRequests - servedRiders
    );
    const servedPercentage = totalRequests > 0
        ? 100 * servedRiders / totalRequests
        : 0;

    // ------------------------------------------
    // OFFERS PER GROUP
    // ------------------------------------------

    // Count how many offers each group received.
    const offersPerGroup = new Map();

    for (const event of events) {
        if (event.type !== "offered" || !event.groupId) {
            continue;
        }

        offersPerGroup.set(
            event.groupId,
            (offersPerGroup.get(event.groupId) ?? 0) + 1
        );
    }

    // Include groups that became ready but received zero offers.
    const readyGroupIds = new Set(
        events
            .filter(event => event.type === "group_ready_for_dispatch")
            .map(event => event.groupId)
            .filter(Boolean)
    );

    // Compatibility with results that have offers but no ready events.
    for (const groupId of offersPerGroup.keys()) {
        readyGroupIds.add(groupId);
    }

    const totalOffers = Array.from(offersPerGroup.values())
        .reduce((total, count) => total + count, 0);

    const averageOffersPerGroup = readyGroupIds.size > 0
        ? totalOffers / readyGroupIds.size
        : 0;
    const groupsNeedingThreePlusOffers = Array.from(readyGroupIds)
        .filter(groupId => (offersPerGroup.get(groupId) ?? 0) >= 3)
        .length;
    const shareGroupsNeedingThreePlusOffers = readyGroupIds.size > 0
        ? groupsNeedingThreePlusOffers / readyGroupIds.size
        : 0;

    // ------------------------------------------
    // COMPLETED TRIP METRICS
    // ------------------------------------------

    // Prevent duplicate completion events from being counted twice.
    const completedTripsById = new Map();

    for (const event of completedEvents) {
        if (event.tripId) {
            completedTripsById.set(event.tripId, event);
        }
    }

    const completedTrips = Array.from(
        completedTripsById.values()
    );

    let completedPassengers = 0;
    let completedSeatCapacity = 0;
    let totalEmptyKm = 0;

    // Include drivers with zero completed trips.
    const tripCountsByDriver = new Map();

    for (const driverId of result.driverIds ?? []) {
        tripCountsByDriver.set(driverId, 0);
    }

    for (const trip of completedTrips) {
        if (
            Number.isFinite(trip.passengerCount) &&
            Number.isFinite(trip.seatCapacity) &&
            trip.seatCapacity > 0
        ) {
            completedPassengers += trip.passengerCount;
            completedSeatCapacity += trip.seatCapacity;
        }

        if (Number.isFinite(trip.emptyDistanceKm)) {
            totalEmptyKm += trip.emptyDistanceKm;
        }

        if (trip.driverId) {
            tripCountsByDriver.set(
                trip.driverId,
                (tripCountsByDriver.get(trip.driverId) ?? 0) + 1
            );
        }
    }

    const seatUtilisation = completedSeatCapacity > 0
        ? completedPassengers / completedSeatCapacity
        : 0;

    const driverTripCounts = Array.from(
        tripCountsByDriver.values()
    );

    const driverTripGini = calculateGini(driverTripCounts);

    // ------------------------------------------
    // FALLBACK COUNTS
    // ------------------------------------------

    const soloFallbackCount = result.soloRiders.length;
    const cancellationCount = result.cancelledRiders.length;

    // ------------------------------------------
    // FINAL METRICS
    // ------------------------------------------

    return {
        // Existing metrics
        fillRate: totalSeats > 0
            ? totalPassengers / totalSeats
            : 0,

        averageWaitMinutes,
        p95WaitMinutes,

        averageGroupSize: groups.length > 0
            ? totalGroupSize / groups.length
            : 0,

        averageDetourKm: detourRiderCount > 0
            ? totalDetourKm / detourRiderCount
            : 0,

        averageDetourRatio: detourRatioCount > 0
            ? totalDetourRatio / detourRatioCount
            : 0,

        dispatchedGroups: groups.length,
        dispatchedRiders: dispatchedRiderCount,
        soloFallbackCount,
        cancellationCount,
        groupSizeDistribution,

        // New metrics
        servedRiders,
        unservedRiders,

        p50WaitMinutes,
        p90WaitMinutes,
        p99WaitMinutes,
        maxWaitMinutes,

        totalOffers,
        averageOffersPerGroup,
        groupsNeedingThreePlusOffers,
        shareGroupsNeedingThreePlusOffers,

        completedTrips: completedTrips.length,
        seatUtilisation,
        totalEmptyKm,

        servedPercentage,
        driverTripGini,
        driverTripCounts
    };
}


module.exports = {
    calculateMetrics,
    percentile,
    calculateGini
};
