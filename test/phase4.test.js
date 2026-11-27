const test = require("node:test");
const assert = require("node:assert/strict");

const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { createDriverRegistry } = require("../src/driver-registery.js");
const { bestDropRoute } = require("../src/route-order.js");
const {
    assignRequestToGroup,
    createSimulatorState
} = require("../src/simulator-state.js");
const {
    cancelRequest,
    dispatchReadyGroups,
    runSimulation
} = require("../src/simulator.js");
const { startTrip } = require("../src/trip-lifecycle.js");
const { createSimulatorConfig } = require("../src/simulator-config.js");

const hub = { lat: 28.6139, lng: 77.2090 };

function createRiders(prefix, offsetLng = 0) {
    return [
        {
            id: `${prefix}-1`,
            passengers: 2,
            requestedAt: 0,
            pickup: { lat: hub.lat, lng: hub.lng + offsetLng },
            dropoff: { lat: hub.lat + 0.01, lng: hub.lng + offsetLng }
        },
        {
            id: `${prefix}-2`,
            passengers: 1,
            requestedAt: 0,
            pickup: { lat: hub.lat + 0.0001, lng: hub.lng + offsetLng },
            dropoff: { lat: hub.lat + 0.011, lng: hub.lng + offsetLng }
        }
    ];
}

function createGroup(riders, cfg, createdAt = 0) {
    return {
        riders,
        createdAt,
        route: bestDropRoute(cfg.hub, riders)
    };
}

function createRegistry(driverCount = 2) {
    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex();

    for (let index = 0; index < driverCount; index++) {
        const driver = {
            id: `D${index + 1}`,
            lat: hub.lat + index * 0.001,
            lng: hub.lng,
            status: "available",
            capacity: 4,
            headingDeg: 0,
            speedKmh: 20,
            lastHeartbeatAt: 0,
            lastTripEndAt: null
        };
        registry.add(driver);
        h3Index.insert(driver);
    }

    return { registry, h3Index };
}

function dispatchGroupsInBatch({ entries, drivers, now, overrides = {} }) {
    const cfg = createSimulatorConfig({
        hub,
        acceptProb: 1,
        timeoutProb: 0,
        topK: drivers.length,
        minEligibleDrivers: drivers.length,
        ...overrides
    });
    const requests = entries.flatMap(entry => entry.riders);
    const state = createSimulatorState({ requests });
    const groups = entries.map(entry => ({
        ...createGroup(entry.riders, cfg, entry.createdAt),
        id: entry.id
    }));

    for (let index = 0; index < groups.length; index++) {
        const group = groups[index];
        state.activeGroups.set(group.id, group);
        for (const rider of group.riders) {
            assignRequestToGroup(state, rider.id, group.id);
        }
    }

    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex();
    for (const driver of drivers) {
        registry.add(driver);
        h3Index.insert(driver);
    }

    dispatchReadyGroups({
        state,
        groups,
        registry,
        h3Index,
        now,
        groupOfferStates: new Map(),
        pendingOffers: new Map(),
        cfg,
        readyGroupIds: new Set(),
        dispatchStrategy: "pooling-grid",
        cancelledRiders: [],
        performanceStats: null
    });

    return state;
}

test("batch dispatch assigns distinct drivers to simultaneous groups", () => {
    const cfg = createSimulatorConfig({
        hub,
        acceptProb: 1,
        timeoutProb: 0,
        batchAssignment: true
    });
    const ridersA = createRiders("A", 0);
    const ridersB = createRiders("B", 0.002);
    const state = createSimulatorState({
        requests: [...ridersA, ...ridersB]
    });
    const groupA = createGroup(ridersA, cfg);
    const groupB = createGroup(ridersB, cfg);
    state.activeGroups.set("GA", groupA);
    state.activeGroups.set("GB", groupB);
    for (const [groupId, riders] of [["GA", ridersA], ["GB", ridersB]]) {
        for (const rider of riders) {
            assignRequestToGroup(state, rider.id, groupId);
        }
    }
    const { registry, h3Index } = createRegistry();
    const groupOfferStates = new Map();
    const pendingOffers = new Map();

    dispatchReadyGroups({
        state,
        groups: [groupA, groupB],
        registry,
        h3Index,
        now: 1000,
        groupOfferStates,
        pendingOffers,
        cfg,
        readyGroupIds: new Set(),
        dispatchStrategy: "pooling-grid",
        cancelledRiders: [],
        performanceStats: null
    });

    const assignmentEvent = state.events.find(event =>
        event.type === "batch_assignment"
    );
    assert.equal(assignmentEvent.assignedCount, 2);
    assert.equal(
        new Set(assignmentEvent.assignments.map(item => item.driverId)).size,
        2
    );
    assert.equal(state.activeTrips.size, 2);
});

test("idle weight can select a longer-idle driver over the faster driver", () => {
    const now = 120000;
    const rider = {
        id: "IDLE-R1",
        passengers: 1,
        requestedAt: 0,
        pickup: hub,
        dropoff: { lat: hub.lat + 0.01, lng: hub.lng }
    };
    const drivers = [
        {
            id: "D-older",
            lat: hub.lat + 0.0015,
            lng: hub.lng,
            status: "available",
            capacity: 4,
            headingDeg: 0,
            speedKmh: 20,
            lastHeartbeatAt: now,
            lastTripEndAt: now - 60000
        },
        {
            id: "D-faster",
            lat: hub.lat + 0.001,
            lng: hub.lng,
            status: "available",
            capacity: 4,
            headingDeg: 0,
            speedKmh: 20,
            lastHeartbeatAt: now,
            lastTripEndAt: now - 30000
        }
    ];
    const entries = [{
        id: "GI",
        riders: [rider],
        createdAt: now
    }];
    const noIdleWeight = dispatchGroupsInBatch({
        entries,
        drivers,
        now,
        overrides: { idleWeight: 0, cooldownMs: 30000 }
    });
    const positiveIdleWeight = dispatchGroupsInBatch({
        entries,
        drivers,
        now,
        overrides: { idleWeight: 30, cooldownMs: 30000 }
    });

    assert.equal(
        noIdleWeight.events.find(event => event.type === "batch_assignment")
            .assignments[0].driverId,
        "D-faster"
    );
    assert.equal(
        positiveIdleWeight.events.find(event => event.type === "batch_assignment")
            .assignments[0].driverId,
        "D-older"
    );
});

test("group aging prioritizes an older waiting group over a faster newcomer", () => {
    const now = 120000;
    const oldRider = {
        id: "AGE-OLD",
        passengers: 1,
        requestedAt: 0,
        pickup: { lat: hub.lat + 0.001, lng: hub.lng },
        dropoff: { lat: hub.lat + 0.01, lng: hub.lng }
    };
    const newRider = {
        id: "AGE-NEW",
        passengers: 1,
        requestedAt: 60000,
        pickup: hub,
        dropoff: { lat: hub.lat + 0.01, lng: hub.lng }
    };
    const drivers = [{
        id: "D1",
        lat: hub.lat,
        lng: hub.lng,
        status: "available",
        capacity: 4,
        headingDeg: 0,
        speedKmh: 20,
        lastHeartbeatAt: now,
        lastTripEndAt: null
    }];
    const entries = [
        { id: "G-OLD", riders: [oldRider], createdAt: 0 },
        { id: "G-NEW", riders: [newRider], createdAt: 60000 }
    ];
    const noAging = dispatchGroupsInBatch({
        entries,
        drivers,
        now,
        overrides: { groupAgeWeight: 0 }
    });
    const withAging = dispatchGroupsInBatch({
        entries,
        drivers,
        now,
        overrides: { groupAgeWeight: 30 }
    });

    assert.equal(
        noAging.events.find(event => event.type === "batch_assignment")
            .assignments[0].groupId,
        "G-NEW"
    );
    assert.equal(
        withAging.events.find(event => event.type === "batch_assignment")
            .assignments[0].groupId,
        "G-OLD"
    );
});

test("cancelling a grouped rider dissolves the group and returns others to the pool", () => {
    const cfg = createSimulatorConfig({ hub });
    const riders = createRiders("C");
    const state = createSimulatorState({ requests: riders });
    const group = createGroup(riders, cfg);
    state.activeGroups.set("GC", group);
    for (const rider of riders) {
        assignRequestToGroup(state, rider.id, "GC");
    }
    const cancelledRiders = [];

    const result = cancelRequest({
        state,
        registry: createRegistry().registry,
        requestId: riders[0].id,
        now: 1000,
        cancelledRiders
    });

    assert.equal(result.success, true);
    assert.equal(state.activeGroups.size, 0);
    assert.deepEqual(state.waitingPool.map(rider => rider.id), [riders[1].id]);
    assert.equal(state.requestStates.get(riders[0].id).status, "cancelled");
    assert.equal(state.requestStates.get(riders[1].id).status, "waiting");
    assert.deepEqual(cancelledRiders.map(rider => rider.id), [riders[0].id]);
});

test("cancelling a rider on an active trip releases the driver", () => {
    const cfg = createSimulatorConfig({ hub });
    const riders = createRiders("T");
    const state = createSimulatorState({ requests: riders });
    const group = createGroup(riders, cfg);
    state.activeGroups.set("GT", group);
    for (const rider of riders) {
        assignRequestToGroup(state, rider.id, "GT");
    }
    const { registry, h3Index } = createRegistry(1);
    const groupOfferStates = new Map();
    const pendingOffers = new Map();

    const started = startTrip({
        state,
        registry,
        h3Index,
        groupId: "GT",
        driverId: "D1",
        now: 1000,
        groupOfferStates,
        cfg
    });
    assert.equal(started.success, true);

    const result = cancelRequest({
        state,
        registry,
        requestId: riders[0].id,
        now: 2000,
        pendingOffers,
        groupOfferStates,
        cancelledRiders: []
    });

    assert.equal(result.success, true);
    assert.equal(registry.get("D1").status, "available");
    assert.equal(state.driverAssignments.size, 0);
    assert.equal(state.activeTrips.size, 0);
    assert.deepEqual(state.waitingPool.map(rider => rider.id), [riders[1].id]);
    assert.equal(state.requestStates.get(riders[0].id).status, "cancelled");
    assert.equal(state.requestStates.get(riders[1].id).status, "waiting");
});

test("simulation cancellation events dissolve a trip and release its driver", () => {
    const cfg = createSimulatorConfig({
        hub,
        acceptProb: 1,
        timeoutProb: 0,
        holdMaxSec: 0,
        maxDrainSec: 0
    });
    const riders = createRiders("S");
    const { registry, h3Index } = createRegistry(1);

    const result = runSimulation({
        requests: riders,
        cancellations: [{ requestId: riders[0].id, at: 1000 }],
        durationMs: 5000,
        stepMs: 1000,
        cfg,
        registry,
        h3Index
    });

    assert.equal(registry.get("D1").status, "available");
    assert.equal(result.state.requestStates.get(riders[0].id).status, "cancelled");
    assert.ok(result.state.events.some(event =>
        event.type === "group_dissolved_after_cancellation" &&
        event.returnedRequestIds.includes(riders[1].id)
    ));
    assert.ok(result.state.events.some(event =>
        event.type === "trip_aborted" &&
        event.reason === "rider_cancelled"
    ));
});

test("offer cascades apply a separate timeout to every candidate", () => {
    const cfg = createSimulatorConfig({
        hub,
        acceptProb: 0,
        timeoutProb: 1,
        offerTimeoutSec: 15,
        holdMaxSec: 0,
        maxDrainSec: 60,
        topK: 4,
        minEligibleDrivers: 4
    });
    const riders = createRiders("O");
    const thirdRider = {
        ...riders[1],
        id: "O-3",
        passengers: 1
    };
    const requests = [riders[0], riders[1], thirdRider];
    const { registry, h3Index } = createRegistry(4);
    const result = runSimulation({
        requests,
        durationMs: 0,
        stepMs: 1000,
        cfg,
        registry,
        h3Index
    });

    const offeredAt = result.state.events
        .filter(event => event.type === "offered")
        .map(event => event.at);

    assert.deepEqual(offeredAt.slice(0, 4), [0, 15000, 30000, 45000]);
});

test("a driver with an unanswered offer is not offered to another group", () => {
    const cfg = createSimulatorConfig({
        hub,
        batchAssignment: false,
        acceptProb: 0,
        timeoutProb: 1,
        topK: 1
    });
    const ridersA = createRiders("P");
    const ridersB = createRiders("Q");
    const state = createSimulatorState({
        requests: [ridersA[0], ridersB[0]]
    });
    const groupA = createGroup([ridersA[0]], cfg);
    const groupB = createGroup([ridersB[0]], cfg);
    state.activeGroups.set("GP", groupA);
    state.activeGroups.set("GQ", groupB);
    assignRequestToGroup(state, ridersA[0].id, "GP");
    assignRequestToGroup(state, ridersB[0].id, "GQ");
    const { registry, h3Index } = createRegistry(1);
    const pendingOffers = new Map();
    const resultEvents = state.events;

    dispatchReadyGroups({
        state,
        groups: [groupA, groupB],
        registry,
        h3Index,
        now: 1000,
        groupOfferStates: new Map(),
        pendingOffers,
        cfg,
        readyGroupIds: new Set(),
        dispatchStrategy: "pooling-grid",
        cancelledRiders: [],
        performanceStats: null
    });

    assert.equal(
        resultEvents.filter(event => event.type === "offered").length,
        1
    );
    assert.equal(pendingOffers.get("GP").driverId, "D1");
    assert.equal(groupB.nextDispatchAttemptAt, 16000);
});
