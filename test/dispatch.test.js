
const test = require("node:test");
const assert = require("node:assert/strict");

const { createDriverRegistry } = require("../src/driver-registery.js");
const { dispatchGroup } = require("../src/dispatch.js");

const now = 1000000;

const hub = {
    lat: 28.6139,
    lng: 77.2090
};

const group = [
    {
        id: "R1",
        passengers: 2,
        pickup: {
            lat: 28.6140,
            lng: 77.2090
        },
        dropoff: {
            lat: 28.6200,
            lng: 77.2150
        }
    }
];

const cfg = {
    h3Index: null,
    hub,

    radiiKm: [1, 2, 4, 8],
    minEligibleDrivers: 2,

    maxHeartbeatAgeMs: 60000,

    assumedSpeedKmh: 20,
    maxEtaSec: 600,

    weights: {
        eta: 0.8,
        capacityFit: 0.2
    },

    topK: 2
};

function createTestDriver(id, lat, lng, capacity = 2) {
    return {
        id,
        lat,
        lng,
        status: "available",
        capacity,
        headingDeg: 0,
        speedKmh: 20,
        lastHeartbeatAt: now
    };
}

// Fake spatial index.
// It returns the registered driver IDs as candidates.
function createFakeH3Index(ids) {
    return {
        insert() {},
        remove() { return false; },
        move() { return false; },
        candidatesWithin() {
            return {
                regionsVisited: 2,
                candidatesScanned: ids.length,
                candidateIds: [...ids]
            };
        }
    };
}

function createTestRegistry() {
    const registry = createDriverRegistry();

    registry.add(
        createTestDriver("D101", 28.6140, 77.2090, 2)
    );

    registry.add(
        createTestDriver("D102", 28.6145, 77.2090, 2)
    );

    registry.add(
        createTestDriver("D103", 28.6200, 77.2090, 4)
    );

    return registry;
}

// 1. Returns top K offers.
test("returns only the top K ranked drivers", () => {
    const registry = createTestRegistry();

    const h3Index = createFakeH3Index([
        "D101",
        "D102",
        "D103"
    ]);

    const result = dispatchGroup(
        registry,
        group,
        now,
        {
            ...cfg,
            h3Index
        }
    );

    assert.equal(result.status, "ok");
    assert.equal(result.offers.length, 2);

    assert.equal(result.offers[0].driverId, "D101");
    assert.equal(result.offers[1].driverId, "D102");
});

// 2. Returns search and ranking diagnostics.
test("returns dispatch diagnostics", () => {
    const registry = createTestRegistry();

    const h3Index = createFakeH3Index([
        "D101",
        "D102",
        "D103"
    ]);

    const result = dispatchGroup(
        registry,
        group,
        now,
        {
            ...cfg,
            h3Index
        }
    );

    assert.ok(result.diagnostics);

    assert.equal(result.diagnostics.eligible, 3);
    assert.equal(result.diagnostics.ranked, 3);

    assert.ok(result.diagnostics.radiusUsedKm > 0);
    assert.ok(Number.isSafeInteger(result.diagnostics.cellsVisited));
    assert.ok(result.diagnostics.cellsVisited >= 0);
    assert.ok(result.diagnostics.cellsVisited > 0);
    assert.ok(result.diagnostics.rawScanned > 0);
});

// 3. Returns no_driver when no candidates exist.
test("returns no_driver when no eligible drivers exist", () => {
    const registry = createDriverRegistry();

    const h3Index = createFakeH3Index([]);

    const result = dispatchGroup(
        registry,
        group,
        now,
        {
            ...cfg,
            h3Index
        }
    );

    assert.equal(result.status, "no_driver");
    assert.deepEqual(result.offers, []);
    assert.equal(result.diagnostics.eligible, 0);
});

// 4. Does not mutate registry.
test("does not modify driver registry", () => {
    const registry = createTestRegistry();

    const h3Index = createFakeH3Index([
        "D101",
        "D102",
        "D103"
    ]);

    const before = registry.values();

    dispatchGroup(
        registry,
        group,
        now,
        {
            ...cfg,
            h3Index
        }
    );  

    const after = registry.values();

    assert.deepEqual(after, before);
});

// 5. Does not include busy drivers.
test("does not include drivers who are on a trip", () => {
    const registry = createTestRegistry();

    registry.setStatus("D101", "on_trip");

    const h3Index = createFakeH3Index([
        "D101",
        "D102",
        "D103"
    ]);

    const result = dispatchGroup(
        registry,
        group,
        now,
        {
            ...cfg,
            h3Index
        }
    );

    const offeredIds = result.offers.map(
        offer => offer.driverId
    );

    assert.ok(!offeredIds.includes("D101"));
});

// 6. Returns fewer offers when fewer drivers are eligible.
test("returns fewer than top K when fewer drivers are eligible", () => {
    const registry = createDriverRegistry();

    registry.add(
        createTestDriver("D101", 28.6140, 77.2090, 2)
    );

    const h3Index = createFakeH3Index(["D101"]);

    const result = dispatchGroup(
        registry,
        group,
        now,
        {
            ...cfg,
            h3Index
        }
    );

    assert.equal(result.status, "ok");
    assert.equal(result.offers.length, 1);
});

// 7. Same input produces same offer order.
test("produces deterministic offer ordering", () => {
    const registry = createTestRegistry();

    const h3Index = createFakeH3Index([
        "D103",
        "D102",
        "D101"
    ]);

    const first = dispatchGroup(
        registry,
        group,
        now,
        {
            ...cfg,
            h3Index
        }
    );

    const second = dispatchGroup(
        registry,
        group,
        now,
        {
            ...cfg,
            h3Index
        }
    );

    assert.deepEqual(
        first.offers.map(offer => offer.driverId),
        second.offers.map(offer => offer.driverId)
    );
});
