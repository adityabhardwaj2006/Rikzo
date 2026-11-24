
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    assertSimulationInvariants
} = require("../src/invariant-checker.js");

const {
    createDriverRegistry
} = require("../src/driver-registery.js");

const {
    H3DriverIndex
} = require("../src/h3-driver-index.js");

function createFixture() {
    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex(9);

    const driver = {
        id: "D001",
        lat: 28.6139,
        lng: 77.2090,
        status: "available",
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: 0,
        lastTripEndAt: null
    };

    registry.add(driver);
    h3Index.insert(driver);

    const state = {
        now: 0,
        waitingPool: [],
        activeGroups: new Map(),
        activeTrips: new Map(),
        requestStates: new Map(),
        driverAssignments: new Map(),
        groupAssignments: new Map(),
        events: [],
        nextGroupId: 1
    };

    return {
        state,
        registry,
        h3Index,
        cfg: { capacity: 4 }
    };
}

function createRider(id, passengers = 1) {
    return {
        id,
        passengers,
        pickup: { lat: 28.614, lng: 77.209 },
        dropoff: { lat: 28.620, lng: 77.209 },
        requestedAt: 0
    };
}

test("accepts a valid empty simulator state", () => {
    const fixture = createFixture();

    assert.equal(
        assertSimulationInvariants(fixture),
        true
    );
});

test("accepts a valid active group", () => {
    const fixture = createFixture();

    const rider = createRider("R001");

    fixture.state.requestStates.set("R001", {
        status: "grouped",
        groupId: "G001",
        driverId: null
    });

    fixture.state.activeGroups.set("G001", {
        riders: [rider],
        createdAt: 0
    });

    assert.equal(
        assertSimulationInvariants(fixture),
        true
    );
});

test("rejects a group exceeding configured capacity", () => {
    const fixture = createFixture();

    fixture.cfg.capacity = 2;

    const rider = createRider("R001", 3);

    fixture.state.requestStates.set("R001", {
        status: "grouped",
        groupId: "G001",
        driverId: null
    });

    fixture.state.activeGroups.set("G001", {
        riders: [rider],
        createdAt: 0
    });

    assert.throws(
        () => assertSimulationInvariants(fixture),
        /exceeds configured capacity/
    );
});

test("rejects a rider assigned to two active groups", () => {
    const fixture = createFixture();

    const rider = createRider("R001");

    fixture.state.requestStates.set("R001", {
        status: "grouped",
        groupId: "G001",
        driverId: null
    });

    fixture.state.activeGroups.set("G001", {
        riders: [rider],
        createdAt: 0
    });

    fixture.state.activeGroups.set("G002", {
        riders: [rider],
        createdAt: 0
    });

    assert.throws(
        () => assertSimulationInvariants(fixture),
        /more than one active group or trip|incorrect group assignment/
    );
});

test("rejects a driver missing from the H3 index", () => {
    const fixture = createFixture();

    fixture.h3Index.remove("D001");

    assert.throws(
        () => assertSimulationInvariants(fixture),
        /different numbers of drivers/
    );
});

test("rejects a driver indexed in the wrong H3 cell", () => {
    const fixture = createFixture();

    fixture.h3Index.remove("D001");

    fixture.h3Index.insert({
        id: "D001",
        lat: 28.7000,
        lng: 77.3000
    });

    assert.throws(
        () => assertSimulationInvariants(fixture),
        /wrong H3 cell/
    );
});

test("rejects an invalid request status", () => {
    const fixture = createFixture();

    fixture.state.requestStates.set("R001", {
        status: "unknown",
        groupId: null,
        driverId: null
    });

    assert.throws(
        () => assertSimulationInvariants(fixture),
        /invalid status/
    );
});

test("detects an active trip missing its driver reservation", () => {
    const fixture = createFixture();
    const rider = createRider("R002");

    fixture.state.requestStates.set("R002", {
        status: "accepted",
        groupId: "G002",
        driverId: "D001"
    });
    fixture.state.activeTrips.set("T-G002", {
        id: "T-G002",
        groupId: "G002",
        driverId: "D001",
        riders: [rider]
    });
    fixture.registry.setStatus("D001", "on_trip");

    assert.throws(
        () => assertSimulationInvariants(fixture),
        /no matching driver assignment/
    );
});
