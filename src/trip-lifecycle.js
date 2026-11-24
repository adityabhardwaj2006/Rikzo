
const { haversineKm } = require("./geo.js");

const { bestDropRoute } = require("./route-order.js");

const { respondToOffer } = require("./offer-response.js");

const {
    assignDriverToGroup,
    releaseDriverAssignment,
    setRequestStatus,
    recordEvent
} = require("./simulator-state.js");


// --------------------------------------------------
// BUILD TRIP WAYPOINTS
// --------------------------------------------------

function buildTripWaypoints(driver, group) {
    if (
        !driver ||
        !group ||
        !Array.isArray(group.riders) ||
        !group.route
    ) {
        throw new TypeError("Invalid driver or group");
    }

    const { pickupOrder, order } = group.route;

    if (
        !Array.isArray(pickupOrder) ||
        !Array.isArray(order) ||
        pickupOrder.length !== group.riders.length ||
        order.length !== group.riders.length
    ) {
        throw new TypeError("Invalid group route");
    }

    const pickups = pickupOrder.map(
        rider => rider.pickup
    );

    const dropoffs = order.map(
        rider => rider.dropoff
    );

    return [
        ...pickups,
        ...dropoffs
    ];
}


// --------------------------------------------------
// TRIP DISTANCE
// --------------------------------------------------

function calculateTripDistance(driver, waypoints) {
    let totalDistanceKm = 0;

    let current = {
        lat: driver.lat,
        lng: driver.lng
    };

    for (const waypoint of waypoints) {
        const distance = haversineKm(
            current.lat,
            current.lng,
            waypoint.lat,
            waypoint.lng
        );

        totalDistanceKm += distance;

        current = waypoint;
    }

    return totalDistanceKm;
}


// --------------------------------------------------
// LOCATION INTERPOLATION
// --------------------------------------------------

function getLocationAtDistance(trip, distanceKm) {
    let remainingDistance = distanceKm;

    let current = trip.startLocation;

    for (const waypoint of trip.waypoints) {
        const segmentDistance = haversineKm(
            current.lat,
            current.lng,
            waypoint.lat,
            waypoint.lng
        );

        if (remainingDistance >= segmentDistance) {
            remainingDistance -= segmentDistance;
            current = waypoint;
            continue;
        }

        if (segmentDistance === 0) {
            current = waypoint;
            continue;
        }

        const ratio = remainingDistance / segmentDistance;

        return {
            lat: current.lat +
                (waypoint.lat - current.lat) * ratio,

            lng: current.lng +
                (waypoint.lng - current.lng) * ratio
        };
    }

    return {
        lat: trip.waypoints[trip.waypoints.length - 1].lat,
        lng: trip.waypoints[trip.waypoints.length - 1].lng
    };
}


// --------------------------------------------------
// DRIVER POSITION
// --------------------------------------------------

function updateDriverPosition(
    registry,
    h3Index,
    driverId,
    location,
    now
) {
    if (
        !registry ||
        typeof registry.updateLocation !== "function" ||
        !h3Index ||
        typeof h3Index.move !== "function"
    ) {
        throw new TypeError("Invalid registry or H3 index");
    }

    h3Index.move(
        driverId,
        location.lat,
        location.lng
    );

    return registry.updateLocation(
        driverId,
        location.lat,
        location.lng,
        now
    );
}


// --------------------------------------------------
// START TRIP
// --------------------------------------------------

function startTrip({
    state,
    registry,
    h3Index,
    groupId,
    driverId,
    now,
    groupOfferStates,
    cfg
}) {
    if (
        !state ||
        !(state.activeGroups instanceof Map) ||
        !(state.activeTrips instanceof Map)
    ) {
        throw new TypeError("Invalid simulator state");
    }

    if (
        typeof groupId !== "string" ||
        !groupId.trim() ||
        typeof driverId !== "string" ||
        !driverId.trim() ||
        !Number.isFinite(now) ||
        now < 0
    ) {
        throw new TypeError("Invalid trip details");
    }

    const group = state.activeGroups.get(groupId);

    if (!group) {
        return {
            success: false,
            reason: "group_not_found"
        };
    }

    const driver = registry.get(driverId);

    if (!driver) {
        return {
            success: false,
            reason: "driver_not_found"
        };
    }

    if (
        !Number.isFinite(driver.speedKmh) ||
        driver.speedKmh <= 0
    ) {
        throw new RangeError("Invalid driver speed");
    }

    if (
        !state.requestStates ||
        group.riders.some(
            rider => !state.requestStates.has(rider.id)
        )
    ) {
        throw new Error("Group contains an unregistered request");
    }

    if (
        state.driverAssignments.has(driverId) ||
        state.groupAssignments.has(groupId)
    ) {
        return {
            success: false,
            reason: "assignment_conflict"
        };
    }

    const tripId = `T-${groupId}`;

    if (state.activeTrips.has(tripId)) {
        return {
            success: false,
            reason: "trip_already_exists"
        };
    }

    const waypoints = buildTripWaypoints(
        driver,
        group
    );

    const totalDistanceKm = calculateTripDistance(
        driver,
        waypoints
    );

    const estimatedDurationMs =
        (totalDistanceKm / driver.speedKmh) * 60 * 60 * 1000;

    const response = respondToOffer(
        registry,
        driverId,
        groupId,
        "accept",
        now,
        groupOfferStates,
        cfg
    );

    if (!response.success) {
        return response;
    }

    const assigned = assignDriverToGroup(
        state,
        driverId,
        groupId
    );

    if (!assigned) {
        throw new Error("Could not assign driver to group");
    }

    for (const rider of group.riders) {
        setRequestStatus(
            state,
            rider.id,
            "accepted"
        );

        state.requestStates.get(rider.id).driverId = driverId;
    }



    const emptyDistanceKm = waypoints.length > 0
        ? haversineKm(
            driver.lat,
            driver.lng,
            waypoints[0].lat,
            waypoints[0].lng
        )
        : 0;

    const passengerCount = group.riders.reduce(
        (total, rider) => total + rider.passengers,
        0
    );


    const trip = {
        id: tripId,
        groupId,
        driverId,

        riders: [...group.riders],

        startLocation: {
            lat: driver.lat,
            lng: driver.lng
        },

        waypoints,

        totalDistanceKm,
        speedKmh: driver.speedKmh,

        startedAt: now,
        lastUpdatedAt: now,

        estimatedDurationMs,
        expectedEndAt: now + estimatedDurationMs,

        emptyDistanceKm,
        passengerCount,
        seatCapacity: driver.capacity,

    };

    state.activeTrips.set(tripId, trip);

    state.activeGroups.delete(groupId);

    
    recordEvent(state, "trip_started", {
        tripId,
        groupId,
        driverId,
        totalDistanceKm,
        emptyDistanceKm,
        passengerCount,
        seatCapacity: driver.capacity,
        estimatedDurationMs,
        expectedEndAt: trip.expectedEndAt
    });


    return {
        success: true,
        trip
    };
}


// --------------------------------------------------
// COMPLETE TRIP
// --------------------------------------------------

function completeTrip({
    state,
    registry,
    h3Index,
    tripId,
    now
}) {
    const trip = state.activeTrips.get(tripId);

    if (!trip) {
        return {
            success: false,
            reason: "trip_not_found"
        };
    }

    if (
        state.driverAssignments.get(trip.driverId) !== trip.groupId ||
        state.groupAssignments.get(trip.groupId) !== trip.driverId ||
        registry.get(trip.driverId)?.status !== "on_trip"
    ) {
        throw new Error(`Cannot complete trip ${tripId} with inconsistent assignments`);
    }

    if (
        !Number.isFinite(now) ||
        now < trip.startedAt ||
        !Number.isFinite(trip.expectedEndAt) ||
        now < trip.expectedEndAt
    ) {
        throw new RangeError("Trip cannot complete before its expected end time");
    }

    const finalLocation = trip.waypoints[
        trip.waypoints.length - 1
    ];

    updateDriverPosition(
        registry,
        h3Index,
        trip.driverId,
        finalLocation,
        now
    );

    registry.completeTrip(
        trip.driverId,
        now
    );

    for (const rider of trip.riders) {
        setRequestStatus(
            state,
            rider.id,
            "completed"
        );
    }

    releaseDriverAssignment(
        state,
        trip.driverId
    );

    state.activeTrips.delete(tripId);

    // Canonical event name for the event log.

    recordEvent(state, "completed", {
        tripId,
        groupId: trip.groupId,
        driverId: trip.driverId,
        requestIds: trip.riders.map(rider => rider.id),
        totalDistanceKm: trip.totalDistanceKm,
        emptyDistanceKm: trip.emptyDistanceKm,
        passengerCount: trip.passengerCount,
        seatCapacity: trip.seatCapacity,
        actualDurationMs: now - trip.startedAt
    });


    return {
        success: true,
        tripId,
        driverId: trip.driverId,
        completedAt: now
    };
}

function abortTrip({
    state,
    registry,
    tripId,
    now,
    reason = "drain_limit"
}) {
    if (
        !state ||
        !(state.activeTrips instanceof Map) ||
        !(state.driverAssignments instanceof Map) ||
        !(state.groupAssignments instanceof Map) ||
        !registry ||
        typeof registry.get !== "function" ||
        typeof registry.completeTrip !== "function"
    ) {
        throw new TypeError("Invalid trip abort dependencies");
    }

    const trip = state.activeTrips.get(tripId);

    if (!trip) {
        return {
            success: false,
            reason: "trip_not_found"
        };
    }

    if (
        state.driverAssignments.get(trip.driverId) !== trip.groupId ||
        state.groupAssignments.get(trip.groupId) !== trip.driverId ||
        registry.get(trip.driverId)?.status !== "on_trip"
    ) {
        throw new Error(`Cannot abort trip ${tripId} with inconsistent assignments`);
    }

    if (
        !Number.isFinite(now) ||
        now < trip.lastUpdatedAt ||
        typeof reason !== "string" ||
        !reason.trim()
    ) {
        throw new RangeError("Invalid trip abort details");
    }

    registry.completeTrip(trip.driverId, now);

    for (const rider of trip.riders) {
        setRequestStatus(state, rider.id, "cancelled");
        state.requestStates.get(rider.id).driverId = null;
    }

    if (!releaseDriverAssignment(state, trip.driverId)) {
        throw new Error(`Could not release driver for trip ${tripId}`);
    }
    state.activeTrips.delete(tripId);

    recordEvent(state, "trip_aborted", {
        tripId,
        groupId: trip.groupId,
        driverId: trip.driverId,
        requestIds: trip.riders.map(rider => rider.id),
        reason,
        distanceTravelledKm: trip.distanceTravelledKm ?? 0,
        totalDistanceKm: trip.totalDistanceKm
    });

    return {
        success: true,
        tripId,
        driverId: trip.driverId,
        abortedAt: now,
        reason
    };
}


// --------------------------------------------------
// ADVANCE ONE TRIP
// --------------------------------------------------

function advanceTrip({
    state,
    registry,
    h3Index,
    tripId,
    now
}) {
    const trip = state.activeTrips.get(tripId);

    if (!trip) {
        return {
            success: false,
            reason: "trip_not_found"
        };
    }

    if (
        !Number.isFinite(now) ||
        now < trip.lastUpdatedAt
    ) {
        throw new RangeError("Invalid trip update time");
    }

    const elapsedMs = now - trip.startedAt;

    const travelledKm = Math.min(
        trip.totalDistanceKm,
        trip.speedKmh * elapsedMs / 3600000
    );

    const location = getLocationAtDistance(
        trip,
        travelledKm
    );

    updateDriverPosition(
        registry,
        h3Index,
        trip.driverId,
        location,
        now
    );

    trip.lastUpdatedAt = now;
    trip.distanceTravelledKm = travelledKm;

    if (now >= trip.expectedEndAt) {
        return completeTrip({
            state,
            registry,
            h3Index,
            tripId,
            now
        });
    }

    return {
        success: true,
        status: "in_progress",
        tripId,
        distanceTravelledKm: travelledKm,
        remainingDistanceKm:
            trip.totalDistanceKm - travelledKm
    };
}


// --------------------------------------------------
// ADVANCE ALL ACTIVE TRIPS
// --------------------------------------------------

function advanceTrips({
    state,
    registry,
    h3Index,
    now
}) {
    const results = [];

    const tripIds = Array.from(
        state.activeTrips.keys()
    );

    for (const tripId of tripIds) {
        results.push(
            advanceTrip({
                state,
                registry,
                h3Index,
                tripId,
                now
            })
        );
    }

    return results;
}


// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

module.exports = {
    buildTripWaypoints,
    calculateTripDistance,
    getLocationAtDistance,
    startTrip,
    advanceTrip,
    advanceTrips,
    completeTrip,
    abortTrip
};
