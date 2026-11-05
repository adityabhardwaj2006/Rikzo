
const test = require("node:test");
const assert = require("node:assert/strict");

const { calculateMetrics } = require("../src/metrics.js");
const { haversineKm } = require("../src/geo.js");

const hub = { lat: 0, lng: 0 };

const cfg = {
    hub,
    capacity: 4
};

function createRider(id, pickup, dropoff, requestedAt) {
    return {
        id,
        pickup,
        dropoff,
        requestedAt,
        passengers: 1
    };
}

function createResult(groups = []) {
    return {
        dispatchedGroups: groups,
        soloRiders: [],
        cancelledRiders: []
    };
}

test("calculates fill rate, waiting time and group size", () => {
    const riderA = createRider(
        "R001",
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0.02 },
        0
    );

    const riderB = createRider(
        "R002",
        { lat: 0, lng: 0.01 },
        { lat: 0, lng: 0.03 },
        60000
    );

    const group = {
        riders: [riderA, riderB],

        route: {
            pickupOrder: [riderA, riderB],
            order: [riderB, riderA],
            totalDistance: 0
        },

        dispatchedAt: 120000
    };

    const metrics = calculateMetrics(
        createResult([group]),
        cfg
    );

    assert.equal(metrics.fillRate, 0.5);
    assert.equal(metrics.averageWaitMinutes, 1.5);
    assert.equal(metrics.p95WaitMinutes, 2);
    assert.equal(metrics.averageGroupSize, 2);
    assert.equal(metrics.dispatchedGroups, 1);
    assert.equal(metrics.dispatchedRiders, 2);
});


test("calculates passenger detour using optimized route orders", () => {
    const riderA = createRider(
        "A",
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0.0015 },
        0
    );

    const riderB = createRider(
        "B",
        { lat: 0, lng: 0.001 },
        { lat: 0, lng: 0.002 },
        0
    );

    const group = {
        riders: [riderA, riderB],
        dispatchedAt: 60000,
        route: {
            pickupOrder: [riderA, riderB],
            order: [riderB, riderA]
        }
    };

    const result = createResult([group]);
    const metrics = calculateMetrics(result, cfg);

    const extraDistance = haversineKm(
        0, 0.001,
        0, 0.002
    );

    const expectedAverageDetour = extraDistance / 2;

    assert.ok(
        Math.abs(metrics.averageDetourKm - expectedAverageDetour) < 0.000001
    );

    assert.ok(metrics.averageDetourRatio > 1);
});


test("returns zero metrics when no groups are dispatched", () => {
    const metrics = calculateMetrics(
        createResult(),
        cfg
    );

    assert.equal(metrics.fillRate, 0);
    assert.equal(metrics.averageWaitMinutes, 0);
    assert.equal(metrics.p95WaitMinutes, 0);
    assert.equal(metrics.averageGroupSize, 0);
    assert.equal(metrics.averageDetourKm, 0);
    assert.equal(metrics.averageDetourRatio, 0);
    assert.equal(metrics.dispatchedGroups, 0);
    assert.equal(metrics.dispatchedRiders, 0);
});

test("counts solo fallbacks and cancellations", () => {
    const result = createResult();

    result.soloRiders = [
        { id: "R001" },
        { id: "R002" }
    ];

    result.cancelledRiders = [
        { id: "R003" }
    ];

    const metrics = calculateMetrics(result, cfg);

    assert.equal(metrics.soloFallbackCount, 2);
    assert.equal(metrics.cancellationCount, 1);
});

test("rejects invalid metrics input", () => {
    assert.throws(
        () => calculateMetrics(null, cfg),
        TypeError
    );

    assert.throws(
        () => calculateMetrics(
            {
                dispatchedGroups: [],
                soloRiders: [],
                cancelledRiders: []
            },
            { capacity: 0, hub }
        ),
        TypeError
    );
});
