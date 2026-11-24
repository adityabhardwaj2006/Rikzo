const test = require("node:test");
const assert = require("node:assert/strict");
const { bestDropRoute } = require("../src/route-order.js"); 
const {
    simulateTime,
    getArrivedRequests,
    tryAddRider,
    createActiveGroup,
    evaluateActiveGroup,
    removeAssignedRiders,
    tryJoinActiveGroup,
    processArrival,
    processActiveGroups,
    runSimulation,
    dispatchReadyGroups,
    getOfferOutcome,
    getNextDispatchAttemptAt
} = require("../src/simulator.js");
const { createSimulatorConfig } = require("../src/simulator-config.js");
const { createDriverRegistry } = require("../src/driver-registery.js");
const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { calculateMetrics } = require("../src/metrics.js");
const { generatePoissonRequests } = require("../src/arrival-process.js");
const { makeDrivers } = require("../src/synthetic.js");

const HUB = { lat: 28.6139, lng: 77.2090 };

function simulationFixture({
    requests = [],
    durationMs = 10_000,
    maxDrainSec = 120,
    driverCount = 1,
    seed = 41,
    holdMaxSec = 0,
    dispatchStrategy = "pooling-grid"
} = {}) {
    const cfg = createSimulatorConfig({
        seed,
        nDrivers: driverCount,
        durationSec: durationMs / 1000,
        tickSec: 1,
        maxDrainSec,
        hub: HUB,
        minGroupPassengers: 3,
        holdMaxSec,
        acceptProb: 1,
        timeoutProb: 0
    });
    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex(9);

    for (let i = 0; i < driverCount; i++) {
        const driver = {
            id: `D${String(i + 1).padStart(3, "0")}`,
            lat: HUB.lat,
            lng: HUB.lng,
            status: "available",
            capacity: 4,
            headingDeg: 0,
            speedKmh: 35,
            lastHeartbeatAt: 0,
            lastTripEndAt: null
        };
        registry.add(driver);
        h3Index.insert(driver);
    }

    const result = runSimulation({
        requests,
        durationMs,
        stepMs: 1000,
        cfg,
        registry,
        h3Index,
        dispatchStrategy
    });

    return { result, cfg, registry, h3Index };
}

function request(id, requestedAt, passengers = 1) {
    return {
        id,
        pickup: HUB,
        dropoff: { lat: HUB.lat + 0.01, lng: HUB.lng },
        passengers,
        requestedAt
    };
}
//Test data
const cfg = {
    hub: { lat: 28.6139, lng: 77.2090 },
    capacity: 4,
    minGroupPassengers: 2,
    minSmallerGroup: 1,
    holdMaxSec: 120,
    fallbackPolicy: "cancel"
};

const rider1 = {
    id: "R001",
    pickup: { lat: 28.6139, lng: 77.2090 },
    dropoff: { lat: 28.6230, lng: 77.2090 },
    passengers: 1,
    requestedAt: 100000
};

const rider2 = {
    id: "R002",
    pickup: { lat: 28.6140, lng: 77.2090 },
    dropoff: { lat: 28.6231, lng: 77.2090 },
    passengers: 1,
    requestedAt: 110000
};

const compatibleRider = {
    id: "R003",
    pickup: { lat: 28.6141, lng: 77.2090 },
    dropoff: { lat: 28.6232, lng: 77.2090 },
    passengers: 1,
    requestedAt: 120000
};
const incompatibleRider = {
    id: "R004",
    pickup: { lat: 28.6139, lng: 77.2090 },
    dropoff: { lat: 28.5800, lng: 77.2500 },
    passengers: 1,
    requestedAt: 130000
};

const activeGroup = {
    id: "G001",
    riders: [rider1, rider2],
    createdAt: 180000,
    route: null
};




test("advances simulated time by the given step", () => {
    const times = [];

    simulateTime(5000, 1000, (time) => {
        times.push(time);
    });

    assert.deepEqual(times, [
        0, 1000, 2000, 3000, 4000, 5000
    ]);
});

test("returns only requests that have arrived", () => {
    const requests = [
        { id: "R001", requestedAt: 120000 },
        { id: "R002", requestedAt: 300000 },
        { id: "R003", requestedAt: 330000 }
    ];

    const arrived = getArrivedRequests(requests, 300000);

    assert.deepEqual(
        arrived.map(request => request.id),
        ["R001", "R002"]
    );
});




//Test for adding new rider
test("adds a compatible rider without resetting group creation time", () => {
    const originalCreatedAt = activeGroup.createdAt;

    const result = tryAddRider(
        activeGroup,
        compatibleRider,
        cfg
    );

    assert.equal(result, true);
    assert.equal(activeGroup.riders.length, 3);
    assert.equal(activeGroup.createdAt, originalCreatedAt);
});

 
//Test for making a group when valid riders are available
test("creates an active group with riders, creation time and route", () => {
    const pool = [rider1, rider2];
    const currentTime = 200000;

    const result = createActiveGroup(pool, currentTime, {
        ...cfg,
        minGroupPassengers: 2
    });
 
    assert.notEqual(result, null);

    assert.deepEqual(result.riders, [rider1, rider2]);
    assert.equal(result.createdAt, currentTime);
    assert.notEqual(result.route, null);
});


//Dont create grp and return null when riders can't form group
test("returns null when an active group cannot be formed", () => {
    const pool = [];

    const result = createActiveGroup(pool, 200000, {
        ...cfg,
        minGroupPassengers: 2,
        capacity: 4
    });

    assert.equal(result, null);
});


test("waits when active group hold window has not expired", () => {
    const activeGroup = {
        riders: [rider1, rider2],
        createdAt: 100000,
        route: {}
    };

    const result = evaluateActiveGroup(
        activeGroup,
        130000,
        {
            ...cfg,
            minGroupPassengers: 2,
            minSmallerGroup: 1,
            holdMaxSec: 120,
            fallbackPolicy: "cancel"
        }
    );

    assert.equal(result.action, "wait");
});

test("dispatches a three-passenger active group when hold window expires", () => {
    const activeGroup = {
        riders: [rider1, rider2, compatibleRider],
        createdAt: 100000,
        route: {}
    };

    const result = evaluateActiveGroup(
        activeGroup,
        220000,
        {
            ...cfg,
            minGroupPassengers: 3,
            holdMaxSec: 120,
            fallbackPolicy: "cancel"
        }
    );

    assert.equal(result.action, "dispatch");
});

test("removes assigned riders from the waiting pool", () => {
    const pool = [rider1, rider2, compatibleRider];

    const assignedRiders = [rider1, rider2];

    const remainingPool = removeAssignedRiders(
        pool,
        assignedRiders
    );

    assert.deepEqual(remainingPool, [compatibleRider]);
});

test("does not modify the original waiting pool", () => {
    const pool = [rider1, rider2, compatibleRider];

    const originalPool = [...pool];

    removeAssignedRiders(pool, [rider1, rider2]);

    assert.deepEqual(pool, originalPool);
});

//Try join active group test case
test("joins the active group with the least additional route distance", () => {
    const groupA = {
        riders: [rider1],
        createdAt: 100000,
        route: null
    };

    const groupB = {
        riders: [rider2],
        createdAt: 110000,
        route: null
    };

    const activeGroups = [groupA, groupB];

    // Calculate the extra route distance for each group.
    const routeA = bestDropRoute(
        cfg.hub,
        [rider1, compatibleRider]
    );

    const currentRouteA = bestDropRoute(
        cfg.hub,
        [rider1]
    );

    const routeB = bestDropRoute(
        cfg.hub,
        [rider2, compatibleRider]
    );

    const currentRouteB = bestDropRoute(
        cfg.hub,
        [rider2]
    );

    const extraA =
        routeA.totalDistance - currentRouteA.totalDistance;

    const extraB =
        routeB.totalDistance - currentRouteB.totalDistance;

    const expectedGroup = extraA <= extraB ? groupA : groupB;

    const result = tryJoinActiveGroup(
        activeGroups,
        compatibleRider,
        cfg
    );

    assert.equal(result, expectedGroup);
    assert.equal(result.riders.length, 2);

    // The rider must not be added to both groups.
    const totalOccurrences = activeGroups.reduce(
        (total, group) =>
            total + group.riders.filter(
                rider => rider.id === compatibleRider.id
            ).length,
        0
    );

    assert.equal(totalOccurrences, 1);
});

//Now test case for process arrival
test("joins an existing group when the rider is compatible", () => {
    const group = {
        riders: [rider1, rider2],
        createdAt: 100000,
        route: null
    };

    const activeGroups = [group];
    const waitingPool = [];

    const result = processArrival(
        compatibleRider,
        waitingPool,
        activeGroups,
        120000,
        cfg
    );

    assert.equal(result.status, "grouped");
    assert.equal(result.group, group);

    // Rider should be added to the existing group.
    assert.equal(group.riders.length, 3);

    // Rider should not enter the waiting pool.
    assert.equal(waitingPool.length, 0);

    // No new group should be created.
    assert.equal(activeGroups.length, 1);
});

test("creates a separate active group when no existing group can accept the rider", () => {
    const group = {
        riders: [rider1, rider2],
        createdAt: 100000,
        route: null
    };

    const activeGroups = [group];
    const waitingPool = [];

    const result = processArrival(
        incompatibleRider,
        waitingPool,
        activeGroups,
        130000,
        cfg
    );

    assert.equal(result.status, "grouped");
    assert.notEqual(result.group, null);

    // The incompatible rider starts a separate active group.
    assert.equal(result.group.riders.length, 1);
    assert.equal(result.group.riders[0].id, "R004");

    // Rider is removed from the waiting pool after group creation.
    assert.equal(waitingPool.length, 0);

    // Existing group should remain unchanged.
    assert.equal(group.riders.length, 2);
    assert.equal(activeGroups.length, 2);
});

test("creates a new group when waiting pool has enough compatible riders", () => {
    const activeGroups = [];
    const waitingPool = [rider1, rider2];

    const result = processArrival(
        compatibleRider,
        waitingPool,
        activeGroups,
        130000,
        cfg
    );

    assert.equal(result.status, "grouped");
    assert.notEqual(result.group, null);

    // New group should contain all three riders.
    assert.equal(result.group.riders.length, 3);

    // New group should be added to active groups.
    assert.equal(activeGroups.length, 1);

    // Assigned riders should be removed from waiting pool.
    assert.equal(waitingPool.length, 0);
});


test("dispatches a three-passenger group when its hold window expires", () => {
    const group = {
        riders: [rider1, rider2, compatibleRider],
        createdAt: 100000,
        route: {}
    };

    const result = processActiveGroups(
        [group],
        220000,
        {
            ...cfg,
            minGroupPassengers: 3,
            holdMaxSec: 120,
            fallbackPolicy: "cancel"
        }
    );

    assert.equal(result.dispatchedGroups.length, 1);
    assert.equal(result.activeGroups.length, 0);
    assert.equal(result.dispatchedGroups[0].dispatchMode, "normal");
    assert.equal(result.dispatchedGroups[0].dispatchedAt, 220000);
});


test("keeps a group active while its hold window remains", () => {
    const group = {
        riders: [rider1, rider2],
        createdAt: 100000,
        route: {}
    };

    const result = processActiveGroups(
        [group],
        130000,
        {
            ...cfg,
            minGroupPassengers: 2,
            minSmallerGroup: 1,
            holdMaxSec: 120,
            fallbackPolicy: "cancel"
        }
    );

    assert.equal(result.activeGroups.length, 1);
    assert.equal(result.dispatchedGroups.length, 0);
});


test("cancels riders when cancellation fallback applies", () => {
    const group = {
        riders: [rider1],
        createdAt: 100000,
        route: {}
    };

    const result = processActiveGroups(
        [group],
        220000,
        {
            ...cfg,
            minGroupPassengers: 2,
            minSmallerGroup: 2,
            holdMaxSec: 120,
            fallbackPolicy: "cancel"
        }
    );

    assert.equal(result.cancelledRiders.length, 1);
    assert.equal(result.cancelledRiders[0].id, "R001");
    assert.equal(result.activeGroups.length, 0);
});

test("completes trips started near the request-window end during drain", () => {
    const { result } = simulationFixture({
        requests: [
            request("R101", 9000, 2),
            request("R102", 9000, 1)
        ],
        durationMs: 10_000,
        maxDrainSec: 180
    });

    assert.equal(result.activeTrips.size, 0);
    assert.equal(result.drainLimitReached, false);
    assert.equal(result.drainStatus, "completed");
    assert.equal(
        result.state.events.some(event => event.type === "completed"),
        true
    );
    assert.ok(result.clockResult.finalTime > 10_000);
    assert.ok(result.clockResult.finalTime < 190_000);
    assert.equal(result.state.driverAssignments.size, 0);
    assert.equal(result.state.groupAssignments.size, 0);
    assert.ok(
        Array.from(result.state.requestStates.values())
            .every(requestState => requestState.status !== "accepted")
    );
});

test("does not create rider events for requests after the request window", () => {
    const { result } = simulationFixture({
        requests: [request("R103", 15_000, 1)],
        durationMs: 10_000,
        maxDrainSec: 2
    });

    assert.equal(
        result.state.events.some(
            event => event.type === "request_created"
        ),
        false
    );
    assert.equal(
        result.state.requestStates.get("R103").status,
        "unserved"
    );
});

test("stops draining as soon as all trips and groups are finished", () => {
    const { result } = simulationFixture({
        requests: [
            request("R104", 0, 2),
            request("R105", 0, 1)
        ],
        durationMs: 10_000,
        maxDrainSec: 180
    });

    assert.equal(result.activeTrips.size, 0);
    assert.equal(result.activeGroups.length, 0);
    assert.equal(result.drainLimitReached, false);
    assert.ok(result.clockResult.finalTime < 190_000);
});

test("bounds drain and cancels groups that cannot find a driver", () => {
    const { result } = simulationFixture({
        requests: [
            request("R106", 0, 2),
            request("R107", 0, 1)
        ],
        durationMs: 0,
        maxDrainSec: 3,
        driverCount: 0
    });

    assert.equal(result.activeTrips.size, 0);
    assert.equal(result.activeGroups.length, 0);
    assert.equal(result.drainLimitReached, true);
    assert.ok(result.clockResult.finalTime <= 3000);
    assert.deepEqual(
        ["R106", "R107"].map(id =>
            result.state.requestStates.get(id).status
        ),
        ["cancelled", "cancelled"]
    );
});

test("aborts active trips consistently when the drain limit expires", () => {
    const { result, registry } = simulationFixture({
        requests: [
            request("R115", 0, 2),
            request("R116", 0, 1)
        ],
        durationMs: 0,
        maxDrainSec: 1
    });

    assert.equal(result.drainStatus, "limit_reached_aborted");
    assert.equal(result.drainLimitReached, true);
    assert.equal(result.activeTrips.size, 0);
    assert.equal(result.abortedTrips.length, 1);
    assert.equal(result.state.driverAssignments.size, 0);
    assert.equal(result.state.groupAssignments.size, 0);
    assert.equal(registry.get("D001").status, "available");
    assert.ok(
        ["R115", "R116"].every(
            id => result.state.requestStates.get(id).status === "cancelled"
        )
    );
    assert.ok(
        result.state.events.some(event => event.type === "trip_aborted")
    );
    assert.equal(
        result.state.events.some(event => event.type === "completed"),
        false
    );
});

test("handles zero drivers without starting trips", () => {
    const { result } = simulationFixture({
        requests: [
            request("R108", 0, 2),
            request("R109", 0, 1)
        ],
        durationMs: 0,
        maxDrainSec: 1,
        driverCount: 0
    });

    assert.equal(result.activeTrips.size, 0);
    assert.equal(
        result.state.events.some(event => event.type === "trip_started"),
        false
    );
    assert.ok(
        ["cancelled", "unserved"].includes(
            result.state.requestStates.get("R108").status
        )
    );
});

test("handles zero riders with no trips or served riders", () => {
    const { result, cfg } = simulationFixture({
        requests: [],
        durationMs: 10_000
    });
    const metrics = calculateMetrics(result, cfg);

    assert.equal(result.activeTrips.size, 0);
    assert.equal(metrics.completedTrips, 0);
    assert.equal(metrics.servedRiders, 0);
});

test("same seed produces identical simulation events and metrics", () => {
    const requests = [
        request("R110", 0, 1),
        request("R111", 0, 1),
        request("R112", 0, 1)
    ];
    const first = simulationFixture({
        requests,
        durationMs: 10_000,
        seed: 56,
        driverCount: 3
    });

    test("offer outcomes are stable for a request, driver and attempt", () => {
        const cfg = {
            seed: 56,
            acceptProb: 0.6,
            timeoutProb: 0.2
        };
        const args = [cfg.seed, ["R110"], "D001", 0, cfg];

        assert.equal(
            getOfferOutcome(...args),
            getOfferOutcome(...args)
        );
        const firstOutcome = getOfferOutcome(...args);
        getOfferOutcome(cfg.seed, ["R111"], "D001", 0, cfg);
        assert.equal(getOfferOutcome(...args), firstOutcome);
    });

    test("computes retry time from the earliest relevant active trip", () => {
        const registry = createDriverRegistry();
        const driver1 = {
            id: "D201",
            lat: HUB.lat,
            lng: HUB.lng,
            status: "on_trip",
            capacity: 4
        };
        const driver2 = {
            ...driver1,
            id: "D202"
        };
        registry.add(driver1);
        registry.add(driver2);

        const rider = request("R117", 0, 1);
        const activeGroup = { riders: [rider] };
        const state = {
            activeTrips: new Map([
                ["T1", {
                    driverId: "D201",
                    expectedEndAt: 50_000,
                    waypoints: [HUB]
                }],
                ["T2", {
                    driverId: "D202",
                    expectedEndAt: 20_000,
                    waypoints: [HUB]
                }]
            ])
        };
        const retryAt = getNextDispatchAttemptAt({
            group: activeGroup,
            state,
            registry,
            groupId: "G117",
            now: 0,
            cfg: {
                hub: HUB,
                radiiKm: [1],
                cooldownMs: 10_000
            },
            dispatchStrategy: "pooling-grid",
            groupOfferStates: new Map()
        });

        assert.equal(retryAt, 30_000);
    });

    test("schedules retries for relevant available drivers in cooldown", () => {
        const registry = createDriverRegistry();
        registry.add({
            id: "D203",
            lat: HUB.lat,
            lng: HUB.lng,
            status: "available",
            capacity: 4,
            lastTripEndAt: 5000
        });

        const retryAt = getNextDispatchAttemptAt({
            group: { riders: [request("R118", 0, 1)] },
            state: { activeTrips: new Map() },
            registry,
            groupId: "G118",
            now: 6000,
            cfg: {
                hub: HUB,
                radiiKm: [1],
                cooldownMs: 10_000
            },
            dispatchStrategy: "pooling-grid",
            groupOfferStates: new Map()
        });

        assert.equal(retryAt, 15_000);
    });

    test("throws when a ready group is missing its active-group ID", () => {
        assert.throws(
            () => dispatchReadyGroups({
                state: { activeGroups: new Map() },
                groups: [{ riders: [rider1] }],
                registry: createDriverRegistry(),
                h3Index: {},
                now: 0,
                groupOfferStates: new Map(),
                pendingOffers: new Map(),
                cfg: {},
                readyGroupIds: new Set(),
                dispatchStrategy: "pooling-grid",
                cancelledRiders: []
            }),
            /Ready group is missing its ID/
        );
    });
    const second = simulationFixture({
        requests,
        durationMs: 10_000,
        seed: 56,
        driverCount: 3
    });

    assert.deepEqual(
        first.result.state.events,
        second.result.state.events
    );
    assert.deepEqual(
        calculateMetrics(first.result, first.cfg),
        calculateMetrics(second.result, second.cfg)
    );
});

test("different seeds generate different simulation data", () => {
    function generatedData(seed) {
        return {
            requests: generatePoissonRequests({
                durationMs: 60_000,
                arrivalRatePerMinute: 20,
                seed,
                anchor: HUB
            }),
            drivers: makeDrivers({
                n: 5,
                seed: seed + 1,
                center: HUB,
                radiusKm: 2
            })
        };
    }

    assert.notDeepEqual(generatedData(61), generatedData(62));
});

test("no-pooling strategies dispatch individual riders with either search", () => {
    const requests = [
        request("R113", 0, 1),
        request("R114", 0, 1)
    ];

    for (const dispatchStrategy of [
        "no-pooling-brute-force",
        "no-pooling-grid"
    ]) {
        const { result, cfg } = simulationFixture({
            requests,
            durationMs: 0,
            maxDrainSec: 180,
            driverCount: 2,
            dispatchStrategy
        });
        const metrics = calculateMetrics(result, cfg);

        assert.equal(metrics.servedRiders, 2, dispatchStrategy);
        assert.equal(metrics.completedTrips, 2, dispatchStrategy);
        assert.ok(
            result.dispatchedGroups.every(group => group.riders.length === 1),
            dispatchStrategy
        );
    }
});