
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createDriverRegistry
} = require("../src/driver-registery.js");

function makeTestDriver(overrides = {}) {
    return {
        id: "D001",
        lat: 28.6139,
        lng: 77.2090,
        status: "available",
        capacity: 4,
        headingDeg: 120,
        speedKmh: 25,
        lastHeartbeatAt: 0,
        lastTripEndAt: null,
        ...overrides
    };
}

// 1. Add and retrieve a driver.
test("adds and retrieves a driver", () => {
    const registry = createDriverRegistry();
    const driver = makeTestDriver();

    registry.add(driver);

    assert.deepEqual(registry.get("D001"), driver);
});

// 2. Duplicate IDs should not be allowed.
test("rejects duplicate driver IDs", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver());

    assert.throws(
        () => registry.add(makeTestDriver()),
        /already exists/
    );
});

// 3. Missing driver should return undefined.
test("returns undefined for an unknown driver", () => {
    const registry = createDriverRegistry();

    assert.equal(registry.get("D999"), undefined);
});

// 4. Remove a driver.
test("removes a driver", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver());

    assert.equal(registry.remove("D001"), true);
    assert.equal(registry.get("D001"), undefined);
    assert.equal(registry.size(), 0);
});

// 5. Update driver location.
test("updates driver location and heartbeat", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver());

    registry.updateLocation(
        "D001",
        28.6200,
        77.2200,
        5000
    );

    const driver = registry.get("D001");

    assert.equal(driver.lat, 28.6200);
    assert.equal(driver.lng, 77.2200);
    assert.equal(driver.lastHeartbeatAt, 5000);
});

// 6. Available -> on_trip.
test("allows available driver to start a trip", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver());

    registry.setStatus("D001", "on_trip");

    assert.equal(registry.get("D001").status, "on_trip");
});

// 7. Available -> offline.
test("allows available driver to go offline", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver());

    registry.setStatus("D001", "offline");

    assert.equal(registry.get("D001").status, "offline");
});

// 8. Offline -> available.
test("allows offline driver to become available", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver({ status: "offline" }));

    registry.setStatus("D001", "available");

    assert.equal(registry.get("D001").status, "available");
});

// 9. Offline -> on_trip is illegal.
test("rejects offline driver starting a trip", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver({ status: "offline" }));

    assert.throws(
        () => registry.setStatus("D001", "on_trip"),
        /Cannot change status/
    );
});

// 10. on_trip -> available must use completeTrip().
test("rejects direct on_trip to available transition", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver({ status: "on_trip" }));

    assert.throws(
        () => registry.setStatus("D001", "available"),
        /Cannot change status/
    );
});

// 11. Complete a trip correctly.
test("completes a trip and records its completion time", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver({ status: "on_trip" }));

    registry.completeTrip("D001", 8000);

    const driver = registry.get("D001");

    assert.equal(driver.status, "available");
    assert.equal(driver.lastTripEndAt, 8000);
});

// 12. Cannot complete a trip if driver is not on a trip.
test("rejects completing a trip for an available driver", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver());

    assert.throws(
        () => registry.completeTrip("D001", 8000),
        /not currently on a trip/
    );
});

// 13. Registry size and values.
test("returns correct registry size and drivers", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver({ id: "D001" }));
    registry.add(makeTestDriver({ id: "D002" }));

    assert.equal(registry.size(), 2);
    assert.equal(registry.values().length, 2);
});

// 14. Returned objects must not modify internal data.
test("protects stored driver from external object modification", () => {
    const registry = createDriverRegistry();

    registry.add(makeTestDriver());

    const driver = registry.get("D001");

    driver.status = "offline";

    assert.equal(
        registry.get("D001").status,
        "available"
    );
});
