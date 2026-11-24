
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createSimulatorState,
    setRequestStatus,
    assignRequestToGroup,
    assignDriverToGroup,
    releaseDriverAssignment,
    recordEvent
} = require("../src/simulator-state.js");


const requests = [
    {
        id: "R001",
        pickup: { lat: 28.6139, lng: 77.2090 },
        dropoff: { lat: 28.6200, lng: 77.2150 },
        requestedAt: 1000,
        passengers: 2
    },
    {
        id: "R002",
        pickup: { lat: 28.6140, lng: 77.2091 },
        dropoff: { lat: 28.6210, lng: 77.2160 },
        requestedAt: 2000,
        passengers: 1
    }
];


test("creates an empty simulator state", () => {
    const state = createSimulatorState();

    assert.equal(state.now, 0);
    assert.equal(state.waitingPool.length, 0);
    assert.equal(state.activeGroups.size, 0);
    assert.equal(state.activeTrips.size, 0);
    assert.equal(state.events.length, 0);
    assert.equal(state.nextGroupId, 1);
});


test("registers requests with pending status", () => {
    const state = createSimulatorState({ requests });

    assert.equal(state.requestStates.size, 2);

    assert.deepEqual(
        state.requestStates.get("R001"),
        {
            status: "pending",
            groupId: null,
            driverId: null
        }
    );
});


test("rejects duplicate request IDs", () => {
    assert.throws(
        () => createSimulatorState({
            requests: [requests[0], requests[0]]
        }),
        /Duplicate request ID/
    );
});


test("updates request status", () => {
    const state = createSimulatorState({ requests });

    const updated = setRequestStatus(
        state,
        "R001",
        "waiting"
    );

    assert.equal(updated.status, "waiting");
    assert.equal(
        state.requestStates.get("R001").status,
        "waiting"
    );
});


test("assigns a request to a group only once", () => {
    const state = createSimulatorState({ requests });

    assert.equal(
        assignRequestToGroup(state, "R001", "G001"),
        true
    );

    assert.equal(
        assignRequestToGroup(state, "R001", "G002"),
        false
    );

    assert.equal(
        state.requestStates.get("R001").groupId,
        "G001"
    );
});


test("does not assign one driver to two groups", () => {
    const state = createSimulatorState();

    assert.equal(
        assignDriverToGroup(state, "D001", "G001"),
        true
    );

    assert.equal(
        assignDriverToGroup(state, "D001", "G002"),
        false
    );
});


test("does not assign one group to two drivers", () => {
    const state = createSimulatorState();

    assert.equal(
        assignDriverToGroup(state, "D001", "G001"),
        true
    );

    assert.equal(
        assignDriverToGroup(state, "D002", "G001"),
        false
    );
});


test("releases a driver assignment", () => {
    const state = createSimulatorState();

    assignDriverToGroup(state, "D001", "G001");

    assert.equal(
        releaseDriverAssignment(state, "D001"),
        true
    );

    assert.equal(state.driverAssignments.has("D001"), false);
    assert.equal(state.groupAssignments.has("G001"), false);

    // Releasing an already released driver returns false.
    assert.equal(
        releaseDriverAssignment(state, "D001"),
        false
    );
});


test("records events using the current simulation time", () => {
    const state = createSimulatorState();

    state.now = 5000;

    const event = recordEvent(
        state,
        "request_created",
        { requestId: "R001" }
    );

    assert.deepEqual(event, {
        type: "request_created",
        at: 5000,
        requestId: "R001"
    });

    assert.equal(state.events.length, 1);
});
