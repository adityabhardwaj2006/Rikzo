
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    pairCompatible,
    groupCompatible,
    formGroup,
    groupScore,
    exactBestPartition,
    decideFillPolicy
} = require("../src/grouping.js");
 
// Helper to create a ride request from pickup and drop-off coordinates.
function makeRider(id, pickup, dropoff) {
    return {
        id,
        pickup: { lat: pickup[0], lng: pickup[1] },
        dropoff: { lat: dropoff[0], lng: dropoff[1] },
        requestedAt: 100,
        passengers: 1
    };
}

test("compatible riders travelling in nearly the same direction", () => {
    const a = makeRider(
        "A",
        [28.6100, 77.2000],
        [28.6200, 77.2000]
    );

    const b = makeRider(
        "B",
        [28.6110, 77.2010],
        [28.6210, 77.2010]
    );

    assert.equal(pairCompatible(a, b), true);
});

test("rejects riders travelling in opposite directions", () => {
    const a = makeRider(
        "A",
        [28.6100, 77.2000],
        [28.6200, 77.2000]
    );

    const b = makeRider(
        "B",
        [28.6200, 77.2000],
        [28.6100, 77.2000]
    );

    assert.equal(pairCompatible(a, b), false);
});

test("identical destinations have zero destination spread", () => {
    const destination = [28.6200, 77.2100];

    const a = makeRider(
        "A",
        [28.6100, 77.2100],
        destination
    );

    const b = makeRider(
        "B",
        [28.6120, 77.2100],
        destination
    );

    assert.equal(pairCompatible(a, b), true);
});

test("tiny trips do not fail because of unreliable bearings", () => {
    const a = makeRider(
        "A",
        [28.6100, 77.2000],
        [28.6101, 77.2000]
    );

    const b = makeRider(
        "B",
        [28.6100, 77.2000],
        [28.6101, 77.2000]
    );

    assert.equal(pairCompatible(a, b), true);
});

test("rejects riders whose destinations are too far apart", () => {
    const a = makeRider(
        "A",
        [28.6100, 77.2000],
        [28.6200, 77.2000]
    );

    const b = makeRider(
        "B",
        [28.6100, 77.2000],
        [28.6200, 77.2300]
    );

    assert.equal(pairCompatible(a, b), false);
});

test("handles bearings across the 0/360-degree boundary", () => {
    // One rider heads almost north, the other heads almost north
    // on the opposite side of the north direction.
    const a = makeRider(
        "A",
        [28.6000, 77.2000],
        [28.6100, 77.1990]
    );

    const b = makeRider(
        "B",
        [28.6000, 77.2000],
        [28.6100, 77.2010]
    );

    assert.equal(pairCompatible(a, b), true);
});











const hub = { lat: 28.6100, lng: 77.2000 };

const cfg = {
    hub,
    minGroupSize: 2,
    capacity: 4
};

function makeRequest(id, requestedAt, passengers, pickup, dropoff) {
    return {
        id,
        requestedAt,
        passengers,
        pickup: { lat: pickup[0], lng: pickup[1] },
        dropoff: { lat: dropoff[0], lng: dropoff[1] }
    };
}

test("returns null when pool has fewer than minGroupSize riders", () => {
    const a = makeRequest(
        "A", 10, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2000]
    );

    assert.equal(formGroup([a], 100, cfg), null);
});

test("uses the oldest request as the group seed", () => {
    const a = makeRequest(
        "A", 30, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2000]
    );

    const b = makeRequest(
        "B", 10, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2010]
    );

    const c = makeRequest(
        "C", 20, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2005]
    );

    const group = formGroup([a, b, c], 100, cfg);

    assert.ok(group);
    assert.equal(group[0].id, "B");
});

test("does not exceed passenger capacity", () => {
    const a = makeRequest(
        "A", 10, 2,
        [28.6100, 77.2000],
        [28.6200, 77.2000]
    );

    const b = makeRequest(
        "B", 20, 2,
        [28.6100, 77.2000],
        [28.6200, 77.2005]
    );

    const c = makeRequest(
        "C", 30, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2002]
    );

    const group = formGroup([a, b, c], 100, cfg);

    assert.ok(group);

    const totalPassengers = group.reduce(
        (sum, rider) => sum + rider.passengers,
        0
    );

    assert.ok(totalPassengers <= cfg.capacity);
});

test("does not include requests that have not arrived yet", () => {
    const a = makeRequest(
        "A", 10, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2000]
    );

    const future = makeRequest(
        "B", 200, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2005]
    );

    assert.equal(formGroup([a, future], 100, cfg), null);
});

test("returns null if no legal group reaches minGroupSize", () => {
    const a = makeRequest(
        "A", 10, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2000]
    );

    const b = makeRequest(
        "B", 20, 1,
        [28.6200, 77.2000],
        [28.6100, 77.2000]
    );

    assert.equal(formGroup([a, b], 100, cfg), null);
});

test("groupCompatible rejects a group with one incompatible pair", () => {
    const a = makeRequest(
        "A", 10, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2000]
    );

    const b = makeRequest(
        "B", 20, 1,
        [28.6100, 77.2000],
        [28.6200, 77.2005]
    );

    const c = makeRequest(
        "C", 30, 1,
        [28.6200, 77.2000],
        [28.6100, 77.2000]
    );

    assert.equal(groupCompatible([a, b, c]), false);
});






const scoringCfg = {
    waitCostKmPerMinute: 0.1
};

test("calculates route distance plus average waiting penalty", () => {
    const group = [
        { requestedAt: 0 },
        { requestedAt: 0 }
    ];

    const route = { totalDistance: 5 };

    // Both riders waited 10 minutes.
    const score = groupScore(
        group,
        route,
        10 * 60 * 1000,
        scoringCfg
    );

    assert.equal(score, 6);
});

test("uses average waiting time rather than total waiting time", () => {
    const group = [
        { requestedAt: 0 },
        { requestedAt: 5 * 60 * 1000 }
    ];

    const route = { totalDistance: 4 };

    // Average wait = 2.5 minutes.
    const score = groupScore(
        group,
        route,
        10 * 60 * 1000,
        scoringCfg
    );

    assert.equal(score, 4.75);
});

test("zero waiting weight makes score equal to route distance", () => {
    const group = [
        { requestedAt: 0 }
    ];

    const score = groupScore(
        group,
        { totalDistance: 7 },
        10 * 60 * 1000,
        { waitCostKmPerMinute: 0 }
    );

    assert.equal(score, 7);
});







test("keeps riders unassigned when no valid group can be formed and assigned when valid group can be formed", () => {
    const riderA = {
        id: "A",
        requestedAt: 0,
        passengers: 1,
        pickup: { lat: 28.6139, lng: 77.2090 },
        dropoff: { lat: 28.6140, lng: 77.2100 }
    };
    const riderB = {
        id: "B",
        requestedAt: 0,
        passengers: 3,
        pickup: { lat: 28.6137, lng: 77.2091 },
        dropoff: { lat: 28.6140, lng: 77.2101 }
    }

    const result = exactBestPartition(
        [riderA],
        10 * 60 * 1000,
        {
            hub: { lat: 28.6139, lng: 77.2090 },
            minGroupSize: 2,
            capacity: 4,
            waitCostKmPerMinute: 0.1
        }
    );

    const result2 = exactBestPartition(
        [riderA,riderB],
        10 * 60 * 1000,
        {
            hub: { lat: 28.6139, lng: 77.2090 },
            minGroupSize: 2,
            capacity: 4,
            waitCostKmPerMinute: 0.1
        }
    );

    assert.equal(result.groups.length, 0);
    assert.equal(result.unassigned.length, 1);
    assert.equal(result.unassigned[0].id, "A");


    assert.equal(result2.groups.length, 1);
    assert.equal(result2.groups[0].length, 2);
    assert.equal(result2.unassigned.length, 0);

});






//Test for decideFillPolicy

const cfg2 = {
    capacity: 4,
    minGroupSize: 3,
    minSmallerGroup: 2,
    holdMaxSec: 120,
    fallbackPolicy: "solo"
};

const rider = (passengers) => ({ passengers });

test("dispatches immediately when vehicle is full", () => {
    const result = decideFillPolicy(
        [rider(2), rider(2)],
        20,
        cfg2
    );

    assert.deepEqual(result, {
        action: "dispatch",
        mode: "full"
    });
});

test("waits while hold window has not expired", () => {
    const result = decideFillPolicy(
        [rider(1), rider(1)],
        60,
        cfg2
    );

    assert.deepEqual(result, { action: "wait" });
});

test("dispatches normal group after hold expires", () => {
    const result = decideFillPolicy(
        [rider(1), rider(1), rider(1)],
        120,
        cfg2
    );

    assert.deepEqual(result, {
        action: "dispatch",
        mode: "normal"
    });
});

test("dispatches smaller group after hold expires", () => {
    const result = decideFillPolicy(
        [rider(1), rider(1)],
        120,
        cfg2
    );

    assert.deepEqual(result, {
        action: "dispatch",
        mode: "smaller"
    });
});

test("uses solo fallback when minimum group size is not reached", () => {
    const result = decideFillPolicy(
        [rider(1)],
        120,
        cfg2
    );

    assert.deepEqual(result, { action: "solo_fallback" });
});

test("uses cancellation fallback when configured", () => {
    const result = decideFillPolicy(
        [rider(1)],
        120,
        { ...cfg2, fallbackPolicy: "cancel" }
    );

    assert.deepEqual(result, { action: "cancel" });
});
test("rejects groups exceeding vehicle capacity", () => {
    assert.throws(
        () => decideFillPolicy(
            [rider(2), rider(3)],
            120,
            cfg2
        ),
        RangeError
    );
});