
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    buildTripWaypoints,
    calculateTripDistance,
    getLocationAtDistance,
    startTrip,
    advanceTrip,
    advanceTrips,
    completeTrip,
    abortTrip
} = require("../src/trip-lifecycle.js");

const { createDriverRegistry } = require("../src/driver-registery.js");
const { H3DriverIndex } = require("../src/h3-driver-index.js");
const {
    createSimulatorState,
    assignRequestToGroup
} = require("../src/simulator-state.js");

const { bestDropRoute } = require("../src/route-order.js");
const { haversineKm } = require("../src/geo.js");


// --------------------------------------------------
// Test fixtures
// --------------------------------------------------

function createFixture() {
    const hub = {
        lat: 28.6139,
        lng: 77.2090
    };

    const riders = [
        {
            id: "R1",
            passengers: 1,
            requestedAt: 0,
            pickup: {
                lat: 28.6149,
                lng: 77.2090
            },
            dropoff: {
                lat: 28.6249,
                lng: 77.2090
            }
        },
        {
            id: "R2",
            passengers: 1,
            requestedAt: 0,
            pickup: {
                lat: 28.6159,
                lng: 77.2090
            },
            dropoff: {
                lat: 28.6349,
                lng: 77.2090
            }
        }
    ];

    const group = {
        riders,
        route: bestDropRoute(hub, riders)
    };

    const registry = createDriverRegistry();

    registry.add({
        id: "D1",
        lat: 28.6139,
        lng: 77.2090,
        status: "available",
        capacity: 4,
        headingDeg: 0,
        speedKmh: 20,
        lastHeartbeatAt: 0,
        lastTripEndAt: null
    });

    const h3Index = new H3DriverIndex(9);

    h3Index.insert(registry.get("D1"));

    const state = createSimulatorState({
        requests: riders
    });

    state.activeGroups.set("G1", group);

    for (const rider of riders) {
        assert.equal(
            assignRequestToGroup(state, rider.id, "G1"),
            true
        );
    }

    const groupOfferStates = new Map();

    const cfg = {
        cooldownMs: 5000
    };

    return {
        hub,
        riders,
        group,
        registry,
        h3Index,
        state,
        groupOfferStates,
        cfg
    };
}


// --------------------------------------------------
// 1. Build trip waypoints
// --------------------------------------------------

test("builds pickup and dropoff waypoints in route order", () => {
    const fixture = createFixture();

    const driver = fixture.registry.get("D1");

    const waypoints = buildTripWaypoints(
        driver,
        fixture.group
    );

    assert.equal(waypoints.length, 4);

    for (let i = 0; i < fixture.group.route.pickupOrder.length; i++) {
        assert.deepEqual(
            waypoints[i],
            fixture.group.route.pickupOrder[i].pickup
        );
    }

    for (let i = 0; i < fixture.group.route.order.length; i++) {
        assert.deepEqual(
            waypoints[i + 2],
            fixture.group.route.order[i].dropoff
        );
    }
});

test("rejects invalid group while building waypoints", () => {
    assert.throws(
        () => buildTripWaypoints({}, {}),
        TypeError
    );
});

test("rejects invalid route", () => {
    assert.throws(
        () => buildTripWaypoints(
            { lat: 0, lng: 0 },
            { riders: [], route: {} }
        ),
        TypeError
    );
});


// --------------------------------------------------
// 2. Calculate total trip distance
// --------------------------------------------------

test("calculates total distance through all waypoints", () => {
    const fixture = createFixture();

    const driver = fixture.registry.get("D1");

    const waypoints = buildTripWaypoints(
        driver,
        fixture.group
    );

    const distance = calculateTripDistance(
        driver,
        waypoints
    );

    assert.ok(distance > 0);
    assert.ok(Number.isFinite(distance));
});

test("returns zero distance for an empty waypoint list", () => {
    const distance = calculateTripDistance(
        { lat: 28.6139, lng: 77.2090 },
        []
    );

    assert.equal(distance, 0);
});


// --------------------------------------------------
// 3. Location along the route
// --------------------------------------------------

test("returns starting location when travelled distance is zero", () => {
    const fixture = createFixture();

    const result = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    assert.equal(result.success, true);

    const location = getLocationAtDistance(
        result.trip,
        0
    );

    assert.deepEqual(
        location,
        result.trip.startLocation
    );
});

test("returns final location after full route distance", () => {
    const fixture = createFixture();

    const result = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    const trip = result.trip;

    const location = getLocationAtDistance(
        trip,
        trip.totalDistanceKm
    );

    const finalWaypoint =
        trip.waypoints[trip.waypoints.length - 1];

    assert.ok(
        Math.abs(location.lat - finalWaypoint.lat) < 1e-9
    );

    assert.ok(
        Math.abs(location.lng - finalWaypoint.lng) < 1e-9
    );
});


// --------------------------------------------------
// 4. Start trip
// --------------------------------------------------

test("starts a trip and reserves the driver", () => {
    const fixture = createFixture();

    const result = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 1000,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    assert.equal(result.success, true);

    assert.equal(
        fixture.registry.get("D1").status,
        "on_trip"
    );

    assert.equal(
        fixture.state.activeTrips.has("T-G1"),
        true
    );

    assert.equal(
        fixture.state.activeGroups.has("G1"),
        false
    );

    assert.equal(
        fixture.state.driverAssignments.get("D1"),
        "G1"
    );

    for (const rider of fixture.riders) {
        assert.equal(
            fixture.state.requestStates.get(rider.id).status,
            "accepted"
        );

        assert.equal(
            fixture.state.requestStates.get(rider.id).driverId,
            "D1"
        );
    }
});

test("calculates expected duration from distance and speed", () => {
    const fixture = createFixture();

    const result = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 1000,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    const expectedDuration =
        (result.trip.totalDistanceKm / 20) * 3600000;

    assert.ok(
        Math.abs(
            result.trip.estimatedDurationMs - expectedDuration
        ) < 1e-6
    );

    assert.equal(
        result.trip.expectedEndAt,
        1000 + expectedDuration
    );
});

test("fails when group does not exist", () => {
    const fixture = createFixture();

    const result = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G999",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    assert.equal(result.success, false);
    assert.equal(result.reason, "group_not_found");
});

test("fails when driver does not exist", () => {
    const fixture = createFixture();

    const result = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D999",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    assert.equal(result.success, false);
    assert.equal(result.reason, "driver_not_found");
});

test("does not start a trip with an unavailable driver", () => {
    const fixture = createFixture();

    fixture.registry.setStatus("D1", "offline");

    const result = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    assert.equal(result.success, false);
    assert.equal(result.reason, "reservation_failed");
});

test("rejects a driver with invalid speed", () => {
    const fixture = createFixture();

    // Driver objects returned by get() are copies.
    // Update the stored driver's speed through a fresh registry fixture.
    const invalidRegistry = createDriverRegistry();

    invalidRegistry.add({
        ...fixture.registry.get("D1"),
        speedKmh: 0
    });

    assert.throws(
        () => startTrip({
            state: fixture.state,
            registry: invalidRegistry,
            h3Index: fixture.h3Index,
            groupId: "G1",
            driverId: "D1",
            now: 0,
            groupOfferStates: fixture.groupOfferStates,
            cfg: fixture.cfg
        }),
        RangeError
    );
});


// --------------------------------------------------
// 5. Driver movement
// --------------------------------------------------

test("advances driver position during trip", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    const trip = started.trip;

    const updateTime = 60000;

    const result = advanceTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: trip.id,
        now: updateTime
    });

    assert.equal(result.success, true);
    assert.equal(result.status, "in_progress");

    assert.ok(result.distanceTravelledKm > 0);

    assert.equal(
        fixture.registry.get("D1").lastHeartbeatAt,
        updateTime
    );

    assert.ok(
        trip.distanceTravelledKm > 0
    );
});

test("keeps H3 index synchronized after movement", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    const trip = started.trip;

    const location = {
        lat: trip.waypoints[0].lat,
        lng: trip.waypoints[0].lng
    };

    const result = advanceTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: trip.id,
        now: 1000
    });

    assert.equal(result.success, true);

    const expectedCell = fixture.h3Index.cellOf(
        fixture.registry.get("D1").lat,
        fixture.registry.get("D1").lng
    );

    assert.equal(
        fixture.h3Index.driverToCell.get("D1"),
        expectedCell
    );
});

test("rejects moving simulation time backwards", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 1000,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    assert.throws(
        () => advanceTrip({
            state: fixture.state,
            registry: fixture.registry,
            h3Index: fixture.h3Index,
            tripId: started.trip.id,
            now: 500
        }),
        RangeError
    );
});


// --------------------------------------------------
// 6. Trip completion
// --------------------------------------------------

test("completes trip when expected end time is reached", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    const trip = started.trip;

    const result = advanceTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: trip.id,
        now: Math.ceil(trip.expectedEndAt)
    });

    assert.equal(result.success, true);
    assert.equal(result.tripId, trip.id);

    assert.equal(
        fixture.state.activeTrips.has(trip.id),
        false
    );

    assert.equal(
        fixture.registry.get("D1").status,
        "available"
    );

    assert.equal(
        fixture.registry.get("D1").lastTripEndAt,
        Math.ceil(trip.expectedEndAt)
    );
});

test("marks all riders completed after trip completion", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    const result = completeTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: started.trip.id,
        now: Math.ceil(started.trip.expectedEndAt)
    });

    assert.equal(result.success, true);

    for (const rider of fixture.riders) {
        assert.equal(
            fixture.state.requestStates.get(rider.id).status,
            "completed"
        );
    }
});

test("does not complete a trip before its expected end time", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    assert.throws(
        () => completeTrip({
            state: fixture.state,
            registry: fixture.registry,
            h3Index: fixture.h3Index,
            tripId: started.trip.id,
            now: started.trip.startedAt + 1
        }),
        /expected end time/
    );

    assert.equal(fixture.state.activeTrips.has(started.trip.id), true);
    assert.equal(fixture.registry.get("D1").status, "on_trip");
});

test("aborts an unfinished trip and releases its driver assignment", () => {
    const fixture = createFixture();
    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    advanceTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: started.trip.id,
        now: 1000
    });
    const result = abortTrip({
        state: fixture.state,
        registry: fixture.registry,
        tripId: started.trip.id,
        now: 1000,
        reason: "drain_limit"
    });

    assert.equal(result.success, true);
    assert.equal(fixture.state.activeTrips.size, 0);
    assert.equal(fixture.state.driverAssignments.size, 0);
    assert.equal(fixture.state.groupAssignments.size, 0);
    assert.equal(fixture.registry.get("D1").status, "available");
    for (const rider of fixture.riders) {
        assert.equal(
            fixture.state.requestStates.get(rider.id).status,
            "cancelled"
        );
        assert.equal(
            fixture.state.requestStates.get(rider.id).driverId,
            null
        );
    }
    assert.ok(
        fixture.state.events.some(event => event.type === "trip_aborted")
    );
});

test("releases driver and group assignments on completion", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    completeTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: started.trip.id,
        now: Math.ceil(started.trip.expectedEndAt)
    });

    assert.equal(
        fixture.state.driverAssignments.has("D1"),
        false
    );

    assert.equal(
        fixture.state.groupAssignments.has("G1"),
        false
    );
});

test("moves driver to final dropoff after completion", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    const finalWaypoint =
        started.trip.waypoints[started.trip.waypoints.length - 1];

    completeTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: started.trip.id,
        now: Math.ceil(started.trip.expectedEndAt)
    });

    const driver = fixture.registry.get("D1");

    assert.ok(
        Math.abs(driver.lat - finalWaypoint.lat) < 1e-9
    );

    assert.ok(
        Math.abs(driver.lng - finalWaypoint.lng) < 1e-9
    );
});

test("does not complete a trip twice", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    const completionTime =
        Math.ceil(started.trip.expectedEndAt);

    completeTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: started.trip.id,
        now: completionTime
    });

    const secondResult = completeTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: started.trip.id,
        now: completionTime + 1000
    });

    assert.equal(secondResult.success, false);
    assert.equal(secondResult.reason, "trip_not_found");
});

test("rejects completion before trip start", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 1000,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    assert.throws(
        () => completeTrip({
            state: fixture.state,
            registry: fixture.registry,
            h3Index: fixture.h3Index,
            tripId: started.trip.id,
            now: 500
        }),
        RangeError
    );
});


// --------------------------------------------------
// 7. Advance all active trips
// --------------------------------------------------

test("advances every active trip", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 0,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    const results = advanceTrips({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        now: 1000
    });

    assert.equal(results.length, 1);
    assert.equal(results[0].success, true);
    assert.equal(results[0].status, "in_progress");
});

test("returns an empty result when no trips are active", () => {
    const fixture = createFixture();

    const results = advanceTrips({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        now: 1000
    });

    assert.deepEqual(results, []);
});


// --------------------------------------------------
// 8. Events
// --------------------------------------------------

test("records trip started and completed events", () => {
    const fixture = createFixture();

    const started = startTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        groupId: "G1",
        driverId: "D1",
        now: 1000,
        groupOfferStates: fixture.groupOfferStates,
        cfg: fixture.cfg
    });

    assert.ok(
        fixture.state.events.some(
            event => event.type === "trip_started"
        )
    );

    completeTrip({
        state: fixture.state,
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        tripId: started.trip.id,
        now: Math.ceil(started.trip.expectedEndAt)
    });

    assert.ok(
        fixture.state.events.some(
            event => event.type === "completed"
        )
    );
});
