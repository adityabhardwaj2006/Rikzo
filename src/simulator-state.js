
const { isValidRequest } = require("./eligibility.js");

const VALID_REQUEST_STATES = [
    "pending",
    "waiting",
    "grouped",
    "offered",
    "accepted",
    "completed",
    "cancelled",
    "expired",
    "unserved"
];


function createSimulatorState({ requests = [] } = {}) {
    if (!Array.isArray(requests)) {
        throw new TypeError("Requests must be an array");
    }

    const requestStates = new Map();

    // Register every request at the beginning.
    for (const request of requests) {
        if (!isValidRequest(request)) {
            throw new TypeError("Invalid request");
        }

        if (requestStates.has(request.id)) {
            throw new Error(`Duplicate request ID: ${request.id}`);
        }

        requestStates.set(request.id, {
            status: "pending",
            groupId: null,
            driverId: null
        });
    }

    return {
        // Simulation clock, in milliseconds.
        now: 0,

        // Riders who have not yet joined a group.
        waitingPool: [],

        // Groups waiting to be dispatched.
        activeGroups: new Map(),

        // Groups currently being served by drivers.
        activeTrips: new Map(),

        // Request ID -> request status and assignments.
        requestStates,

        // Driver ID -> group ID.
        driverAssignments: new Map(),

        // Group ID -> driver ID.
        groupAssignments: new Map(),

        // History of important simulation events.
        events: [],

        // Used to generate unique group IDs.
        nextGroupId: 1
    };
}


// Update the status of an existing request.
function setRequestStatus(state, requestId, status) {
    if (!state || !(state.requestStates instanceof Map)) {
        throw new TypeError("Invalid simulator state");
    }

    if (!VALID_REQUEST_STATES.includes(status)) {
        throw new TypeError("Invalid request status");
    }

    const requestState = state.requestStates.get(requestId);

    if (!requestState) {
        throw new Error(`Request ${requestId} not found`);
    }

    requestState.status = status;

    return { ...requestState };
}


// Assign a request to a group.
function assignRequestToGroup(state, requestId, groupId) {
    if (!state || !(state.requestStates instanceof Map)) {
        throw new TypeError("Invalid simulator state");
    }

    if (
        typeof groupId !== "string" ||
        !groupId.trim()
    ) {
        throw new TypeError("Invalid group ID");
    }

    const requestState = state.requestStates.get(requestId);

    if (!requestState) {
        throw new Error(`Request ${requestId} not found`);
    }

    // A request cannot belong to two groups.
    if (requestState.groupId !== null) {
        return false;
    }

    requestState.groupId = groupId;
    requestState.status = "grouped";

    return true;
}


// Assign one driver to one group.
function assignDriverToGroup(state, driverId, groupId) {
    if (
        !state ||
        !(state.driverAssignments instanceof Map) ||
        !(state.groupAssignments instanceof Map)
    ) {
        throw new TypeError("Invalid simulator state");
    }

    if (
        typeof driverId !== "string" ||
        !driverId.trim() ||
        typeof groupId !== "string" ||
        !groupId.trim()
    ) {
        throw new TypeError("Invalid driver or group ID");
    }

    // A driver cannot hold two active groups.
    if (state.driverAssignments.has(driverId)) {
        return false;
    }

    // A group cannot be assigned to two drivers.
    if (state.groupAssignments.has(groupId)) {
        return false;
    }

    state.driverAssignments.set(driverId, groupId);
    state.groupAssignments.set(groupId, driverId);

    return true;
}


// Release a driver's assignment after a trip ends.
function releaseDriverAssignment(state, driverId) {
    if (
        !state ||
        !(state.driverAssignments instanceof Map) ||
        !(state.groupAssignments instanceof Map)
    ) {
        throw new TypeError("Invalid simulator state");
    }

    const groupId = state.driverAssignments.get(driverId);

    if (groupId === undefined) {
        return false;
    }

    state.driverAssignments.delete(driverId);
    state.groupAssignments.delete(groupId);

    return true;
}


// Add an event to the simulation history.
function recordEvent(state, type, details = {}) {
    if (!state || !Array.isArray(state.events)) {
        throw new TypeError("Invalid simulator state");
    }

    if (
        typeof type !== "string" ||
        !type.trim()
    ) {
        throw new TypeError("Invalid event type");
    }

    const event = {
        ...details,
        type,
        at: state.now
    };

    state.events.push(event);

    return event;
}


module.exports = {
    createSimulatorState,
    setRequestStatus,
    assignRequestToGroup,
    assignDriverToGroup,
    releaseDriverAssignment,
    recordEvent
};
