
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    calculateMetrics,
    calculateGini,
    percentile
} = require("../src/metrics.js");

const { haversineKm } = require("../src/geo.js");

const hub = { lat: 0, lng: 0 };

const cfg = {
    hub,
    capacity: 4
};



test("calculates percentiles using nearest-rank method", () => {
    const values = [50, 10, 40, 20, 30];

    assert.equal(percentile(values, 0), 10);
    assert.equal(percentile(values, 50), 30);
    assert.equal(percentile(values, 90), 50);
    assert.equal(percentile(values, 100), 50);
});

test("returns zero percentile for empty arrays", () => {
    assert.equal(percentile([], 50), 0);
});

test("does not modify the original percentile array", () => {
    const values = [30, 10, 20];

    percentile(values, 50);

    assert.deepEqual(values, [30, 10, 20]);
});

test("rejects invalid percentile inputs", () => {
    assert.throws(
        () => percentile("invalid", 50),
        TypeError
    );

    assert.throws(
        () => percentile([10, 20], -1),
        RangeError
    );

    assert.throws(
        () => percentile([10, 20], 101),
        RangeError
    );

    assert.throws(
        () => percentile([10, Infinity], 50),
        TypeError
    );
});



test("calculates P50, P90 and P99 dispatch wait", () => {
    const riders = Array.from({ length: 100 }, (_, index) =>
        createRider(
            `R${index}`,
            { lat: 0, lng: 0 },
            { lat: 0, lng: 0.01 },
            0
        )
    );

    const group = {
        riders,
        dispatchedAt: 100000,
        route: {
            pickupOrder: riders,
            order: riders
        }
    };

    const metrics = calculateMetrics(
        {
            ...createResult([group]),
            state: {
                events: [{
                    type: "trip_completed",
                    requestIds: riders.map(rider => rider.id)
                }]
            }
        },
        cfg
    );

    assert.equal(metrics.p50WaitMinutes, 100 / 60);
    assert.equal(metrics.p90WaitMinutes, 100 / 60);
    assert.equal(metrics.p99WaitMinutes, 100 / 60);
    assert.equal(metrics.maxWaitMinutes, 100 / 60);
});

test("measures wait through actual trip start rather than group readiness", () => {
    const rider = createRider(
        "R-start",
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0.01 },
        0
    );
    const metrics = calculateMetrics(
        {
            ...createResult([{
                riders: [rider],
                dispatchedAt: 100000,
                route: {
                    pickupOrder: [rider],
                    order: [rider]
                }
            }]),
            state: {
                requestStates: new Map([
                    [rider.id, { status: "completed", groupId: "G1" }]
                ]),
                events: [
                    { type: "trip_started", groupId: "G1", at: 200000 },
                    {
                        type: "completed",
                        tripId: "T1",
                        requestIds: [rider.id]
                    }
                ]
            }
        },
        cfg
    );

    assert.equal(metrics.maxWaitMinutes, 200000 / 60000);
});


test("counts served and unserved riders", () => {
    const state = {
        requestStates: new Map([
            ["R001", { status: "completed" }],
            ["R002", { status: "completed" }],
            ["R003", { status: "cancelled" }],
            ["R004", { status: "waiting" }]
        ]),
        events: [
            {
                type: "completed",
                tripId: "T-G1",
                driverId: "D1",
                requestIds: ["R001", "R002"],
                passengerCount: 2,
                seatCapacity: 4,
                emptyDistanceKm: 0.5
            }
        ]
    };

    const metrics = calculateMetrics(
        {
            ...createResult(),
            state,
            driverIds: ["D1", "D2"]
        },
        cfg
    );

    assert.equal(metrics.servedRiders, 2);
    assert.equal(metrics.unservedRiders, 2);
    assert.equal(metrics.servedPercentage, 50);
    assert.equal(metrics.completedTrips, 1);
});


test("calculates average offers per group", () => {
    const state = {
        requestStates: new Map(),
        events: [
            { type: "offered", groupId: "G1", driverId: "D1" },
            { type: "offered", groupId: "G1", driverId: "D2" },
            { type: "offered", groupId: "G2", driverId: "D3" }
        ]
    };

    const metrics = calculateMetrics(
        {
            ...createResult(),
            state,
            driverIds: []
        },
        cfg
    );

    assert.equal(metrics.totalOffers, 3);
    assert.equal(metrics.averageOffersPerGroup, 1.5);
});

test("reports the share of ready groups receiving at least three offers", () => {
    const state = {
        requestStates: new Map(),
        events: [
            { type: "group_ready_for_dispatch", groupId: "G1" },
            { type: "group_ready_for_dispatch", groupId: "G2" },
            { type: "group_ready_for_dispatch", groupId: "G3" },
            { type: "group_ready_for_dispatch", groupId: "G4" },
            { type: "offered", groupId: "G1", driverId: "D1" },
            { type: "offered", groupId: "G1", driverId: "D2" },
            { type: "offered", groupId: "G1", driverId: "D3" },
            { type: "offered", groupId: "G2", driverId: "D1" },
            { type: "offered", groupId: "G2", driverId: "D2" },
            { type: "offered", groupId: "G2", driverId: "D3" },
            { type: "offered", groupId: "G2", driverId: "D4" },
            { type: "offered", groupId: "G3", driverId: "D1" },
            { type: "offered", groupId: "G3", driverId: "D2" }
        ]
    };

    const metrics = calculateMetrics(
        {
            ...createResult(),
            state,
            driverIds: []
        },
        cfg
    );

    assert.equal(metrics.groupsNeedingThreePlusOffers, 2);
    assert.equal(metrics.shareGroupsNeedingThreePlusOffers, 0.5);
});


test("calculates seat utilisation and empty kilometres", () => {
    const state = {
        requestStates: new Map(),
        events: [
            {
                type: "completed",
                tripId: "T1",
                driverId: "D1",
                requestIds: ["R1", "R2", "R3"],
                passengerCount: 3,
                seatCapacity: 4,
                emptyDistanceKm: 1.2
            },
            {
                type: "completed",
                tripId: "T2",
                driverId: "D2",
                requestIds: ["R4", "R5"],
                passengerCount: 2,
                seatCapacity: 4,
                emptyDistanceKm: 0.8
            }
        ]
    };

    const metrics = calculateMetrics(
        {
            ...createResult(),
            state,
            driverIds: ["D1", "D2"]
        },
        cfg
    );

    assert.equal(metrics.seatUtilisation, 5 / 8);
    assert.ok(Math.abs(metrics.totalEmptyKm - 2) < 1e-10);
});


test("calculates driver trip fairness including zero-trip drivers", () => {
    const state = {
        requestStates: new Map(),
        events: [
            {
                type: "completed",
                tripId: "T1",
                driverId: "D1",
                requestIds: ["R1"],
                passengerCount: 1,
                seatCapacity: 4,
                emptyDistanceKm: 0
            },
            {
                type: "completed",
                tripId: "T2",
                driverId: "D1",
                requestIds: ["R2"],
                passengerCount: 1,
                seatCapacity: 4,
                emptyDistanceKm: 0
            },
            {
                type: "completed",
                tripId: "T3",
                driverId: "D2",
                requestIds: ["R3"],
                passengerCount: 1,
                seatCapacity: 4,
                emptyDistanceKm: 0
            }
        ]
    };

    const metrics = calculateMetrics(
        {
            ...createResult(),
            state,
            driverIds: ["D1", "D2", "D3"]
        },
        cfg
    );

    assert.deepEqual(
        metrics.driverTripCounts,
        [2, 1, 0]
    );

    assert.ok(
        Math.abs(metrics.driverTripGini - 4 / 9) < 1e-10
    );
});


test("calculates zero Gini when all drivers have equal trip counts", () => {
    assert.equal(
        calculateGini([3, 3, 3, 3]),
        0
    );
});


test("returns zero Gini when no driver has completed a trip", () => {
    assert.equal(
        calculateGini([0, 0, 0]),
        0
    );
});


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
        {
            ...createResult([group]),
            state: {
                events: [{
                    type: "trip_completed",
                    requestIds: [riderA.id, riderB.id]
                }]
            }
        },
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
