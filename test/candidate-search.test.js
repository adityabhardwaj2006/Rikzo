
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createDriverRegistry
} = require("../src/driver-registery.js");

const {
    bruteForceNearby
} = require("../src/candidate-search.js");

// Common location for our test drivers.
const PASSENGER_LOCATION = {
    lat: 28.6139,
    lng: 77.2090
};

// Helper to create test drivers.
function makeTestDriver(overrides = {}) {
    return {
        id: "D001",
        lat: PASSENGER_LOCATION.lat,
        lng: PASSENGER_LOCATION.lng,
        status: "available",
        capacity: 4,
        headingDeg: 120,
        speedKmh: 25,
        lastHeartbeatAt: 0,
        lastTripEndAt: null,
        ...overrides
    };
}

// 1. Finds a driver at the passenger's location.
test("finds a driver at the exact passenger location", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver());

    const result = bruteForceNearby(
        registry,
        PASSENGER_LOCATION.lat,
        PASSENGER_LOCATION.lng,
        2
    );

    assert.equal(result.length, 1);
    assert.equal(result[0].id, "D001");
    assert.equal(result[0].distanceKm, 0);
});

// 2. Finds multiple nearby drivers.
test("finds multiple available drivers within radius", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver({
        id: "D001",
        lat: 28.6140,
        lng: 77.2090
    }));

    registry.add(makeTestDriver({
        id: "D002",
        lat: 28.6150,
        lng: 77.2090
    }));

    const result = bruteForceNearby(
        registry,
        PASSENGER_LOCATION.lat,
        PASSENGER_LOCATION.lng,
        2
    );

    assert.equal(result.length, 2);
});

// 3. Excludes drivers outside the radius.
test("excludes drivers outside the search radius", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver({
        id: "D001",
        lat: 28.6140,
        lng: 77.2090
    }));

    registry.add(makeTestDriver({
        id: "D002",
        lat: 28.7000,
        lng: 77.2090
    }));

    const result = bruteForceNearby(
        registry,
        PASSENGER_LOCATION.lat,
        PASSENGER_LOCATION.lng,
        1
    );

    assert.equal(result.length, 1);
    assert.equal(result[0].id, "D001");
});

// 4. Includes only available drivers.
test("ignores offline and on-trip drivers", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver({
        id: "D001",
        status: "available"
    }));

    registry.add(makeTestDriver({
        id: "D002",
        status: "offline"
    }));

    registry.add(makeTestDriver({
        id: "D003",
        status: "on_trip"
    }));

    const result = bruteForceNearby(
        registry,
        PASSENGER_LOCATION.lat,
        PASSENGER_LOCATION.lng,
        2
    );

    assert.equal(result.length, 1);
    assert.equal(result[0].id, "D001");
});

// 5. Sorts drivers by distance.
test("sorts nearby drivers from nearest to farthest", () => {
    const registry = createDriverRegistry();

    // Add the farthest driver first.
    registry.add(makeTestDriver({
        id: "D003",
        lat: 28.6200,
        lng: 77.2090
    }));

    registry.add(makeTestDriver({
        id: "D002",
        lat: 28.6150,
        lng: 77.2090
    }));

    registry.add(makeTestDriver({
        id: "D001",
        lat: 28.6140,
        lng: 77.2090
    }));

    const result = bruteForceNearby(
        registry,
        PASSENGER_LOCATION.lat,
        PASSENGER_LOCATION.lng,
        2
    );

    assert.deepEqual(
        result.map(driver => driver.id),
        ["D001", "D002", "D003"]
    );
});

// 6. Uses driver ID to break equal-distance ties.
test("sorts equal-distance drivers by ID", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver({
        id: "D003"
    }));

    registry.add(makeTestDriver({
        id: "D001"
    }));

    registry.add(makeTestDriver({
        id: "D002"
    }));

    const result = bruteForceNearby(
        registry,
        PASSENGER_LOCATION.lat,
        PASSENGER_LOCATION.lng,
        2
    );

    assert.deepEqual(
        result.map(driver => driver.id),
        ["D001", "D002", "D003"]
    );
});

// 7. Empty registry returns an empty array.
test("returns an empty array for an empty registry", () => {
    const registry = createDriverRegistry();

    const result = bruteForceNearby(
        registry,
        PASSENGER_LOCATION.lat,
        PASSENGER_LOCATION.lng,
        2
    );

    assert.deepEqual(result, []);
});

// 8. Zero radius includes drivers at the exact location.
test("supports zero radius", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver());

    const result = bruteForceNearby(
        registry,
        PASSENGER_LOCATION.lat,
        PASSENGER_LOCATION.lng,
        0
    );

    assert.equal(result.length, 1);
    assert.equal(result[0].distanceKm, 0);
});

// 9. Rejects invalid search radius.
test("rejects an invalid search radius", () => {
    const registry = createDriverRegistry();

    assert.throws(
        () => bruteForceNearby(
            registry,
            PASSENGER_LOCATION.lat,
            PASSENGER_LOCATION.lng,
            -1
        ),
        RangeError
    );
});

// 10. Rejects invalid passenger coordinates.
test("rejects invalid passenger coordinates", () => {
    const registry = createDriverRegistry();

    assert.throws(
        () => bruteForceNearby(
            registry,
            100,
            77.2090,
            2
        ),
        RangeError
    );
});

// 11. Rejects an invalid registry.
test("rejects an invalid driver registry", () => {
    assert.throws(
        () => bruteForceNearby(
            {},
            PASSENGER_LOCATION.lat,
            PASSENGER_LOCATION.lng,
            2
        ),
        TypeError
    );
});
