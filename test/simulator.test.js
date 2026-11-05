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
    processActiveGroups
} = require("../src/simulator.js");
//Test data
const cfg = {
    hub: { lat: 28.6139, lng: 77.2090 },
    capacity: 4,
    minGroupSize: 2,
    minSmallerGroup: 1,
    holdMaxSec: 120,
    fallbackPolicy: "solo"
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
        minGroupSize: 2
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
        minGroupSize: 2,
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
            minGroupSize: 2,
            minSmallerGroup: 1,
            holdMaxSec: 120,
            fallbackPolicy: "solo"
        }
    );

    assert.equal(result.action, "wait");
});

test("dispatches active group when hold window expires", () => {
    const activeGroup = {
        riders: [rider1, rider2],
        createdAt: 100000,
        route: {}
    };

    const result = evaluateActiveGroup(
        activeGroup,
        220000,
        {
            ...cfg,
            minGroupSize: 2,
            minSmallerGroup: 1,
            holdMaxSec: 120,
            fallbackPolicy: "solo"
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


test("dispatches a group when its hold window expires", () => {
    const group = {
        riders: [rider1, rider2],
        createdAt: 100000,
        route: {}
    };

    const result = processActiveGroups(
        [group],
        220000,
        {
            ...cfg,
            minGroupSize: 2,
            minSmallerGroup: 1,
            holdMaxSec: 120,
            fallbackPolicy: "solo"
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
            minGroupSize: 2,
            minSmallerGroup: 1,
            holdMaxSec: 120,
            fallbackPolicy: "solo"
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
            minGroupSize: 2,
            minSmallerGroup: 2,
            holdMaxSec: 120,
            fallbackPolicy: "cancel"
        }
    );

    assert.equal(result.cancelledRiders.length, 1);
    assert.equal(result.cancelledRiders[0].id, "R001");
    assert.equal(result.activeGroups.length, 0);
});