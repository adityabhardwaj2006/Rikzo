
const test = require("node:test");
const assert = require("node:assert/strict");

const { createDriverRegistry } =
    require("../src/driver-registery.js");

const { reserveDriver } =
    require("../src/dispatch.js");

const now = 1000000;

function createTestRegistry() {
    const registry = createDriverRegistry();

    registry.add({
        id: "D101",
        lat: 28.6139,
        lng: 77.2090,
        status: "available",
        capacity: 4,
        headingDeg: 0,
        speedKmh: 20,
        lastHeartbeatAt: now
    });

    registry.add({
        id: "D102",
        lat: 28.6140,
        lng: 77.2090,
        status: "offline",
        capacity: 4,
        headingDeg: 0,
        speedKmh: 20,
        lastHeartbeatAt: now
    });

    return registry;
}

// 1. Successfully reserves an available driver.
test("reserves an available driver", () => {
    const registry = createTestRegistry();

    const result = reserveDriver(
        registry,
        "D101",
        "G101",
        now
    );

    assert.equal(result, true);

    const driver = registry.get("D101");

    assert.equal(driver.status, "on_trip");
});

// 2. Cannot reserve an already busy driver.
test("cannot reserve a driver already on a trip", () => {
    const registry = createTestRegistry();

    registry.setStatus("D101", "on_trip");

    const result = reserveDriver(
        registry,
        "D101",
        "G101",
        now
    );

    assert.equal(result, false);
});

// 3. Cannot reserve an offline driver.
test("cannot reserve an offline driver", () => {
    const registry = createTestRegistry();

    const result = reserveDriver(
        registry,
        "D102",
        "G101",
        now
    );

    assert.equal(result, false);
});

// 4. Cannot reserve a nonexistent driver.
test("returns false for nonexistent driver", () => {
    const registry = createTestRegistry();

    const result = reserveDriver(
        registry,
        "D999",
        "G101",
        now
    );

    assert.equal(result, false);
});

// 5. Cannot reserve the same driver twice.
test("cannot reserve the same driver twice", () => {
    const registry = createTestRegistry();

    const first = reserveDriver(
        registry,
        "D101",
        "G101",
        now
    );

    const second = reserveDriver(
        registry,
        "D101",
        "G102",
        now + 1000
    );

    assert.equal(first, true);
    assert.equal(second, false);

    assert.equal(
        registry.get("D101").status,
        "on_trip"
    );
});

// 6. Does not change other drivers.
test("does not modify unrelated drivers", () => {
    const registry = createTestRegistry();

    const before = registry.get("D102");

    reserveDriver(
        registry,
        "D101",
        "G101",
        now
    );

    const after = registry.get("D102");

    assert.deepEqual(after, before);
});

// 7. Rejects invalid reservation details.
test("rejects invalid reservation details", () => {
    const registry = createTestRegistry();

    assert.throws(
        () => reserveDriver(
            registry,
            "",
            "G101",
            now
        ),
        TypeError
    );

    assert.throws(
        () => reserveDriver(
            registry,
            "D101",
            "",
            now
        ),
        TypeError
    );

    assert.throws(
        () => reserveDriver(
            registry,
            "D101",
            "G101",
            -1
        ),
        TypeError
    );
});
