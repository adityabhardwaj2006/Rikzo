
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateRequests } = require('../src/synthetic');

const { isValidRequest,isEligible } = require('../src/eligibility');

const validRequest = {
    id: 'R001',
    pickup: { lat: 28.6219, lng: 77.0878 },
    dropoff: { lat: 28.63, lng: 77.09 },
    requestedAt: 1000,
    passengers: 2
};

test('accepts a valid request', () => {
    assert.equal(isValidRequest(validRequest), true);
});

test('rejects a missing request', () => {
    assert.equal(isValidRequest(null), false);
});

test('rejects an empty request ID', () => {
    assert.equal(
        isValidRequest({ ...validRequest, id: '' }),
        false
    );
});

test('rejects invalid pickup coordinates', () => {
    assert.equal(
        isValidRequest({
            ...validRequest,
            pickup: { lat: 100, lng: 77 }
        }),
        false
    );
});

test('rejects invalid drop-off coordinates', () => {
    assert.equal(
        isValidRequest({
            ...validRequest,
            dropoff: { lat: 28, lng: 200 }
        }),
        false
    );
});

test('rejects a negative request time', () => {
    assert.equal(
        isValidRequest({ ...validRequest, requestedAt: -1 }),
        false
    );
});

test('rejects an invalid passenger count', () => {
    assert.equal(
        isValidRequest({ ...validRequest, passengers: 0 }),
        false
    );
});

test('rejects a fractional passenger count', () => {
    assert.equal(
        isValidRequest({ ...validRequest, passengers: 1.5 }),
        false
    );
});

test('rejects more than two passengers in one request', () => {
    assert.equal(
        isValidRequest({ ...validRequest, passengers: 3 }),
        false
    );
});


test('accepts generated synthetic requests', () => {
    const requests = generateRequests({
        count: 100,
        seed: 42,
        anchor: { lat: 28.6219, lng: 77.0878 }
    });

    for (const request of requests) {
        assert.equal(isValidRequest(request), true);
    }
});









// Fixed timestamp so tests are deterministic.
const NOW = 1000000;

function makeDriver(overrides = {}) {
    return {
        id: "D101",
        status: "available",
        capacity: 4,
        lastHeartbeatAt: NOW - 10000,
        lastTripEndAt: null,
        ...overrides
    };
}

function makeGroup(requests = [
    { id: "R1", passengers: 1 },
    { id: "R2", passengers: 2 }
]) {
    return requests;
}

function makeConfig(overrides = {}) {
    return {
        maxHeartbeatAgeMs: 60000,
        cooldownMs: 30000,
        excludedDriverIds: [],
        ...overrides
    };
}

// 1. Available driver with enough seats.
test("accepts an available driver with enough seats", () => {
    const result = isEligible(
        makeDriver(),
        makeGroup(),
        NOW,
        makeConfig()
    );

    assert.deepEqual(result, {
        ok: true,
        reason: null
    });
});

// 2. Driver is already on a trip.
test("rejects a driver who is on a trip", () => {
    const result = isEligible(
        makeDriver({ status: "on_trip" }),
        makeGroup(),
        NOW,
        makeConfig()
    );

    assert.deepEqual(result, {
        ok: false,
        reason: "busy"
    });
});

// 3. Driver is offline.
test("rejects an offline driver", () => {
    const result = isEligible(
        makeDriver({ status: "offline" }),
        makeGroup(),
        NOW,
        makeConfig()
    );

    assert.deepEqual(result, {
        ok: false,
        reason: "offline"
    });
});

// 4. Driver does not have enough seats.
test("rejects a driver with insufficient capacity", () => {
    const result = isEligible(
        makeDriver({ capacity: 2 }),
        makeGroup(),
        NOW,
        makeConfig()
    );

    assert.deepEqual(result, {
        ok: false,
        reason: "seats"
    });
});

// 5. Driver has exactly enough seats.
test("accepts a driver with exactly the required capacity", () => {
    const result = isEligible(
        makeDriver({ capacity: 3 }),
        makeGroup(),
        NOW,
        makeConfig()
    );

    assert.equal(result.ok, true);
});

// 6. Driver heartbeat is too old.
test("rejects a driver with stale location", () => {
    const result = isEligible(
        makeDriver({
            lastHeartbeatAt: NOW - 70000
        }),
        makeGroup(),
        NOW,
        makeConfig()
    );

    assert.deepEqual(result, {
        ok: false,
        reason: "stale"
    });
});

// 7. Driver heartbeat is exactly at the allowed age.
test("accepts a driver at the heartbeat age limit", () => {
    const result = isEligible(
        makeDriver({
            lastHeartbeatAt: NOW - 60000
        }),
        makeGroup(),
        NOW,
        makeConfig()
    );

    assert.equal(result.ok, true);
});

// 8. Driver ID is excluded.
test("rejects an excluded driver using an array", () => {
    const result = isEligible(
        makeDriver(),
        makeGroup(),
        NOW,
        makeConfig({
            excludedDriverIds: ["D101", "D102"]
        })
    );

    assert.deepEqual(result, {
        ok: false,
        reason: "excluded"
    });
});

// 9. Exclusion also supports Set.
test("rejects an excluded driver using a Set", () => {
    const result = isEligible(
        makeDriver(),
        makeGroup(),
        NOW,
        makeConfig({
            excludedDriverIds: new Set(["D101"])
        })
    );

    assert.equal(result.reason, "excluded");
});

// 10. Driver is still in cooldown.
test("rejects a driver whose cooldown has not ended", () => {
    const result = isEligible(
        makeDriver({
            lastTripEndAt: NOW - 20000
        }),
        makeGroup(),
        NOW,
        makeConfig({
            cooldownMs: 30000
        })
    );

    assert.deepEqual(result, {
        ok: false,
        reason: "cooldown"
    });
});

// 11. Cooldown has ended.
test("accepts a driver after cooldown ends", () => {
    const result = isEligible(
        makeDriver({
            lastTripEndAt: NOW - 40000
        }),
        makeGroup(),
        NOW,
        makeConfig({
            cooldownMs: 30000
        })
    );

    assert.equal(result.ok, true);
});

// 12. Multiple passengers in one request.
test("calculates seats using passenger count, not request count", () => {
    const group = [
        { id: "R1", passengers: 3 }
    ];

    const result = isEligible(
        makeDriver({ capacity: 2 }),
        group,
        NOW,
        makeConfig()
    );

    assert.equal(result.reason, "seats");
});

// 13. Invalid group.
test("throws for an empty group", () => {
    assert.throws(
        () => isEligible(
            makeDriver(),
            [],
            NOW,
            makeConfig()
        ),
        TypeError
    );
});

// 14. Invalid driver.
test("throws for an invalid driver", () => {
    assert.throws(
        () => isEligible(
            null,
            makeGroup(),
            NOW,
            makeConfig()
        ),
        TypeError
    );
});

// 15. Invalid timestamp.
test("throws for an invalid current timestamp", () => {
    assert.throws(
        () => isEligible(
            makeDriver(),
            makeGroup(),
            NaN,
            makeConfig()
        ),
        TypeError
    );
});

// 16. Missing heartbeat.
test("rejects a driver with missing heartbeat", () => {
    const result = isEligible(
        makeDriver({ lastHeartbeatAt: undefined }),
        makeGroup(),
        NOW,
        makeConfig()
    );

    assert.equal(result.reason, "stale");
});