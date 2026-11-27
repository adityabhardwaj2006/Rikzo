
const test = require("node:test");
const assert = require("node:assert/strict");

const { createDriverRegistry } = require("../src/driver-registery.js");
const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { searchWithExpansion } = require("../src/dispatch-search.js");
const { bruteForceNearby } = require("../src/candidate-search.js");
const { isEligible } = require("../src/eligibility.js");

const NOW = 1000000;

const HUB = {
    lat: 28.6139,
    lng: 77.2090
};

function makeDriver(id, latOffset = 0.001, overrides = {}) {
    return {
        id,
        lat: HUB.lat + latOffset,
        lng: HUB.lng,
        status: "available",
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: NOW - 5000,
        lastTripEndAt: null,
        ...overrides
    };
}

function makeGroup() {
    return [
        { id: "R1", passengers: 1 },
        { id: "R2", passengers: 2 }
    ];
}

function makeConfig(overrides = {}) {
    return {
        radiiKm: [1, 2, 4, 8],
        minEligibleDrivers: 2,
        maxHeartbeatAgeMs: 60000,
        cooldownMs: 30000,
        excludedDriverIds: [],
        ...overrides
    };
}

function setup(drivers = []) {
    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex(9);

    for (const driver of drivers) {
        registry.add(driver);
        h3Index.insert(driver);
    }

    return { registry, h3Index };
}

function runSearch(drivers, cfg = makeConfig()) {
    const { registry, h3Index } = setup(drivers);

    return searchWithExpansion(
        registry,
        h3Index,
        makeGroup(),
        HUB,
        NOW,
        cfg
    );
}

// 1. Stops at the first radius when enough drivers are found.
test("stops at the first radius when enough drivers are found", () => {
    const result = runSearch([
        makeDriver("D1", 0.001),
        makeDriver("D2", 0.002),
        makeDriver("D3", 0.003)
    ]);

    assert.equal(result.radiusUsedKm, 1);
    assert.equal(result.eligible, 3);
    assert.equal(result.foundEnough, true);
});

// 2. Expands when the first radius has insufficient drivers.
test("expands radius when more drivers are needed", () => {
    const result = runSearch([
        makeDriver("D1", 0.001),
        makeDriver("D2", 0.015)
    ]);

    assert.equal(result.radiusUsedKm, 2);
    assert.equal(result.eligible, 2);
    assert.equal(result.foundEnough, true);
});

// 3. Searches until maximum radius when necessary.
test("uses maximum radius when enough drivers are not found", () => {
    const result = runSearch([
        makeDriver("D1", 0.001)
    ]);

    assert.equal(result.radiusUsedKm, 8);
    assert.equal(result.eligible, 1);
    assert.equal(result.foundEnough, false);
});

// 4. Returns no drivers when none are available.
test("returns no eligible drivers when all drivers are busy", () => {
    const result = runSearch([
        makeDriver("D1", 0.001, { status: "on_trip" }),
        makeDriver("D2", 0.002, { status: "on_trip" })
    ]);

    assert.equal(result.eligible, 0);
    assert.equal(result.foundEnough, false);
    assert.equal(result.rejectedBy.busy, 2);
});

// 5. Does not process the same driver twice during expansion.
test("does not count a driver again at larger radii", () => {
    const result = runSearch([
        makeDriver("D1", 0.001)
    ]);

    assert.equal(result.rawScanned, 1);
    assert.equal(result.eligible, 1);
});

test("tracks the largest searched disk across radius expansions", () => {
    const registry = createDriverRegistry();
    const cellCounts = [7, 19, 37];
    let searchCount = 0;
    const h3Index = {
        insert() {},
        remove() { return false; },
        move() { return false; },
        candidatesWithin() {
            return {
                regionsVisited: cellCounts[searchCount++],
                candidatesScanned: 0,
                candidateIds: []
            };
        }
    };
    const result = searchWithExpansion(
        registry,
        h3Index,
        makeGroup(),
        HUB,
        NOW,
        makeConfig({
            radiiKm: [1, 2, 4],
            minEligibleDrivers: 1
        })
    );

    assert.equal(searchCount, cellCounts.length);
    assert.equal(result.cellsVisited, 37);
    assert.ok(Number.isSafeInteger(result.cellsVisited));
    assert.ok(result.cellsVisited >= 0);
});

// 6. Counts different rejection reasons.
test("counts driver rejection reasons correctly", () => {
    const result = runSearch([
        makeDriver("D1", 0.001, { status: "on_trip" }),
        makeDriver("D2", 0.002, { status: "offline" }),
        makeDriver("D3", 0.003, { capacity: 2 }),
        makeDriver("D4", 0.004, {
            lastHeartbeatAt: NOW - 100000
        }),
        makeDriver("D5", 0.005, {
            lastTripEndAt: NOW - 10000
        }),
        makeDriver("D6", 0.006)
    ], makeConfig({
        excludedDriverIds: ["D6"]
    }));

    assert.equal(result.rejectedBy.busy, 1);
    assert.equal(result.rejectedBy.offline, 1);
    assert.equal(result.rejectedBy.seats, 1);
    assert.equal(result.rejectedBy.stale, 1);
    assert.equal(result.rejectedBy.cooldown, 1);
    assert.equal(result.rejectedBy.excluded, 1);
});

// 7. Results are sorted nearest first.
test("returns eligible drivers sorted by distance", () => {
    const result = runSearch([
        makeDriver("D2", 0.003),
        makeDriver("D1", 0.001)
    ]);

    assert.equal(result.drivers[0].id, "D1");
    assert.equal(result.drivers[1].id, "D2");
});

test("H3 expansion selects the same nearest eligible driver as brute force", () => {
    const drivers = [
        makeDriver("D4", 0.02),
        makeDriver("D2", 0.003),
        makeDriver("D1", 0.001),
        makeDriver("D3", 0.011)
    ];
    const { registry, h3Index } = setup(drivers);
    const group = makeGroup();
    const cfg = makeConfig({ minEligibleDrivers: 1 });
    const h3Result = searchWithExpansion(
        registry,
        h3Index,
        group,
        HUB,
        NOW,
        cfg
    );
    const bruteForceResult = bruteForceNearby(
        registry,
        HUB.lat,
        HUB.lng,
        cfg.radiiKm[cfg.radiiKm.length - 1]
    ).filter(candidate => isEligible(
        registry.get(candidate.id),
        group,
        NOW,
        cfg
    ).ok);

    assert.equal(h3Result.drivers[0].id, bruteForceResult[0].id);
    assert.equal(
        new Set(h3Result.drivers.map(driver => driver.id)).size,
        h3Result.drivers.length
    );
});

// 8. Rejects an empty radius ladder.
test("rejects an empty radius ladder", () => {
    const { registry, h3Index } = setup([
        makeDriver("D1")
    ]);

    assert.throws(
        () => searchWithExpansion(
            registry,
            h3Index,
            makeGroup(),
            HUB,
            NOW,
            makeConfig({ radiiKm: [] })
        ),
        TypeError
    );
});

// 9. Rejects unordered radius values.
test("rejects unordered radius values", () => {
    const { registry, h3Index } = setup([
        makeDriver("D1")
    ]);

    assert.throws(
        () => searchWithExpansion(
            registry,
            h3Index,
            makeGroup(),
            HUB,
            NOW,
            makeConfig({ radiiKm: [1, 4, 2] })
        ),
        RangeError
    );
});

// 10. Rejects invalid minimum driver count.
test("rejects invalid minimum eligible driver count", () => {
    const { registry, h3Index } = setup([
        makeDriver("D1")
    ]);

    assert.throws(
        () => searchWithExpansion(
            registry,
            h3Index,
            makeGroup(),
            HUB,
            NOW,
            makeConfig({ minEligibleDrivers: 0 })
        ),
        TypeError
    );
});
