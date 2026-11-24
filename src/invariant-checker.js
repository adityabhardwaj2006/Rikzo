
const TERMINAL_REQUEST_STATES = new Set([
    "completed",
    "cancelled",
    "expired",
    "unserved"
]);

const VALID_REQUEST_STATES = new Set([
    "pending",
    "waiting",
    "grouped",
    "offered",
    "accepted",
    ...TERMINAL_REQUEST_STATES
]);

function assert(condition, message) {
    if (!condition) {
        throw new Error(`Invariant violation: ${message}`);
    }
}

function getPassengerCount(riders) {
    assert(
        Array.isArray(riders),
        "Group riders must be an array"
    );

    return riders.reduce((total, rider) => {
        assert(
            rider &&
            Number.isInteger(rider.passengers) &&
            rider.passengers > 0,
            "Every rider must have a positive integer passenger count"
        );

        return total + rider.passengers;
    }, 0);
}


// --------------------------------------------------
// 1. REQUEST AND GROUP ASSIGNMENTS
// --------------------------------------------------

function checkGroupAssignments(state, cfg,registry) {
    const seenRequestIds = new Set();

    function inspectGroup(groupId, group, type, driver = null) {
        assert(
            group && Array.isArray(group.riders),
            `${type} ${groupId} has invalid riders`
        );

        const passengerCount = getPassengerCount(group.riders);

        if (driver) {
            assert(
                passengerCount <= driver.capacity,
                `Group ${groupId} exceeds driver ${driver.id}'s capacity`
            );
        } else if (Number.isInteger(cfg.capacity)) {
            assert(
                passengerCount <= cfg.capacity,
                `Group ${groupId} exceeds configured capacity`
            );
        }

        for (const rider of group.riders) {
            assert(
                rider && typeof rider.id === "string",
                `${type} ${groupId} contains an invalid rider`
            );

            assert(
                state.requestStates.has(rider.id),
                `Unknown request ${rider.id} found in ${type} ${groupId}`
            );

            assert(
                !seenRequestIds.has(rider.id),
                `Request ${rider.id} appears in more than one active group or trip`
            );

            seenRequestIds.add(rider.id);

            const requestState = state.requestStates.get(rider.id);

            assert(
                requestState.groupId === groupId,
                `Request ${rider.id} has an incorrect group assignment`
            );

            assert(
                !TERMINAL_REQUEST_STATES.has(requestState.status),
                `Terminal request ${rider.id} is still in an active ${type}`
            );
        }
    }

    // Groups waiting for a driver.
    for (const [groupId, group] of state.activeGroups) {
        inspectGroup(groupId, group, "active group");
    }

    // Groups currently being served.
    for (const trip of state.activeTrips.values()) {
        assert(
            trip && typeof trip.groupId === "string",
            "Active trip has an invalid group ID"
        );

        const driver = registry.get(trip.driverId);

        assert(
            driver,
            `Active trip references unknown driver ${trip.driverId}`
        );

        inspectGroup(
            trip.groupId,
            trip,
            "active trip",
            driver
        );
    }

    for (const [requestId, requestState] of state.requestStates) {
        if (requestState.status === "accepted") {
            assert(
                seenRequestIds.has(requestId),
                `Accepted request ${requestId} has no active trip`
            );
        }
    }

    return seenRequestIds;
}


// --------------------------------------------------
// 2. DRIVER AND GROUP ASSIGNMENT MAPS
// --------------------------------------------------

function checkDriverAssignments(state, registry) {
    assert(
        state.driverAssignments instanceof Map &&
        state.groupAssignments instanceof Map,
        "Driver assignment maps are invalid"
    );

    assert(
        state.driverAssignments.size === state.groupAssignments.size,
        "Driver and group assignment maps have different sizes"
    );

    for (const [driverId, groupId] of state.driverAssignments) {
        assert(
            state.groupAssignments.get(groupId) === driverId,
            `Assignment maps disagree for driver ${driverId}`
        );

        const driver = registry.get(driverId);

        assert(
            driver,
            `Assigned driver ${driverId} is not registered`
        );

        assert(
            driver.status === "on_trip",
            `Assigned driver ${driverId} is not on a trip`
        );

        const matchingTrip = Array.from(
            state.activeTrips.values()
        ).some(
            trip =>
                trip.driverId === driverId &&
                trip.groupId === groupId
        );

        assert(
            matchingTrip,
            `Driver ${driverId} has an assignment without a matching active trip`
        );
    }

    for (const [groupId, driverId] of state.groupAssignments) {
        assert(
            state.driverAssignments.get(driverId) === groupId,
            `Group assignment maps disagree for group ${groupId}`
        );
    }

    // Every active trip must have matching assignment entries.
    for (const trip of state.activeTrips.values()) {
        assert(
            state.driverAssignments.get(trip.driverId) === trip.groupId,
            `Active trip ${trip.id} has no matching driver assignment`
        );
    }
}


// --------------------------------------------------
// 3. REQUEST CONSERVATION
// --------------------------------------------------

function checkRequestConservation(state) {
    assert(
        state.requestStates instanceof Map,
        "Request states must be a Map"
    );

    for (const [requestId, requestState] of state.requestStates) {
        assert(
            requestState &&
            VALID_REQUEST_STATES.has(requestState.status),
            `Request ${requestId} has an invalid status`
        );

        if (TERMINAL_REQUEST_STATES.has(requestState.status)) {
            assert(
                !state.waitingPool.some(
                    rider => rider.id === requestId
                ),
                `Terminal request ${requestId} remains in the waiting pool`
            );
        }
    }

    const waitingIds = new Set();

    for (const rider of state.waitingPool) {
        assert(
            rider && state.requestStates.has(rider.id),
            "Waiting pool contains an unknown request"
        );

        assert(
            !waitingIds.has(rider.id),
            `Request ${rider.id} appears more than once in the waiting pool`
        );

        waitingIds.add(rider.id);

        const requestState = state.requestStates.get(rider.id);

        assert(
            requestState.status === "waiting",
            `Request ${rider.id} is in the waiting pool with status ${requestState.status}`
        );

        assert(
            requestState.groupId === null,
            `Waiting request ${rider.id} is already assigned to a group`
        );
    }

    return true;
}


// --------------------------------------------------
// 4. REGISTRY AND H3 INDEX CONSISTENCY
// --------------------------------------------------

function checkH3Consistency(registry, h3Index) {
    assert(
        h3Index &&
        h3Index.driverToCell instanceof Map &&
        h3Index.cellToDrivers instanceof Map,
        "Invalid H3 index"
    );

    const drivers = registry.values();
    const registeredIds = new Set(
        drivers.map(driver => driver.id)
    );

    assert(
        h3Index.driverToCell.size === registeredIds.size,
        "Registry and H3 index contain different numbers of drivers"
    );

    const indexedIds = new Set();

    for (const driver of drivers) {
        const expectedCell = h3Index.cellOf(
            driver.lat,
            driver.lng
        );

        const indexedCell = h3Index.driverToCell.get(driver.id);

        assert(
            indexedCell === expectedCell,
            `Driver ${driver.id} is indexed in the wrong H3 cell`
        );

        const cellDrivers = h3Index.cellToDrivers.get(indexedCell);

        assert(
            cellDrivers instanceof Set &&
            cellDrivers.has(driver.id),
            `Driver ${driver.id} is missing from its H3 cell`
        );
    }

    for (const [cell, driverIds] of h3Index.cellToDrivers) {
        assert(
            driverIds instanceof Set && driverIds.size > 0,
            `H3 cell ${cell} is empty or invalid`
        );

        for (const driverId of driverIds) {
            assert(
                registeredIds.has(driverId),
                `H3 index contains unknown driver ${driverId}`
            );

            assert(
                !indexedIds.has(driverId),
                `Driver ${driverId} appears in multiple H3 cells`
            );

            indexedIds.add(driverId);

            assert(
                h3Index.driverToCell.get(driverId) === cell,
                `H3 cell mapping disagrees for driver ${driverId}`
            );
        }
    }

    assert(
        indexedIds.size === registeredIds.size,
        "Some registered drivers are missing from the H3 cells"
    );

    return true;
}


// --------------------------------------------------
// PUBLIC CHECKER
// --------------------------------------------------

function assertSimulationInvariants({
    state,
    registry,
    h3Index,
    cfg
}) {
    assert(state, "Simulator state is required");
    assert(registry, "Driver registry is required");
    assert(h3Index, "H3 index is required");
    assert(cfg, "Simulator config is required");




    checkGroupAssignments(state, cfg,registry);
    checkDriverAssignments(state, registry);
    checkRequestConservation(state);
    checkH3Consistency(registry, h3Index);

    return true;
}

module.exports = {
    assertSimulationInvariants,
    checkGroupAssignments,
    checkDriverAssignments,
    checkRequestConservation,
    checkH3Consistency
};
