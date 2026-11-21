
const test = require("node:test");
const assert = require("node:assert/strict");

const { score, rank } = require("../src/ranking.js");

const now = 1000000;

const group = [
    {
        id: "R1",
        passengers: 2,
        pickup: {
            lat: 28.6139,
            lng: 77.2090
        },
        dropoff: {
            lat: 28.6200,
            lng: 77.2150
        }
    }
];

const cfg = {
    assumedSpeedKmh: 20,
    maxEtaSec: 600,
    weights: {
        eta: 0.8,
        capacityFit: 0.2
    }
};

const driver = {
    id: "D101",
    lat: 28.6145,
    lng: 77.2090,
    capacity: 2
};

// 1. Returns a valid score and breakdown.
test("calculates driver score correctly", () => {
    const result = score(driver, group, now, cfg);

    assert.equal(result.driverId, "D101");
    assert.ok(result.totalScore >= 0);
    assert.ok(result.totalScore <= 100);

    assert.ok(Number.isFinite(result.breakdown.etaScore));
    assert.ok(Number.isFinite(result.breakdown.capacityFitScore));
    assert.ok(Number.isFinite(result.etaSec));
});

// 2. Capacity fit is 100 when capacity exactly matches passengers.
test("calculates capacity fit correctly", () => {
    const result = score(driver, group, now, cfg);

    assert.equal(result.breakdown.capacityFitScore, 100);
});

// 3. Rejects driver with insufficient seats.
test("rejects driver with insufficient capacity", () => {
    const smallDriver = {
        ...driver,
        capacity: 1
    };

    assert.throws(
        () => score(smallDriver, group, now, cfg),
        RangeError
    );
});

// 4. Selects the nearest pickup from the group.
test("selects nearest pickup location", () => {
    const multiPickupGroup = [
        {
            id: "R1",
            passengers: 1,
            pickup: {
                lat: 28.6200,
                lng: 77.2090
            }
        },
        {
            id: "R2",
            passengers: 1,
            pickup: {
                lat: 28.6145,
                lng: 77.2090
            }
        }
    ];

    const result = score(
        driver,
        multiPickupGroup,
        now,
        cfg
    );

    assert.deepEqual(
        result.nearestPickup,
        multiPickupGroup[1].pickup
    );
});

// 5. Higher total score ranks first.
test("ranks higher scoring driver first", () => {
    const drivers = [
        {
            id: "D102",
            lat: 28.6200,
            lng: 77.2090,
            capacity: 4
        },
        {
            id: "D101",
            lat: 28.6145,
            lng: 77.2090,
            capacity: 2
        }
    ];

    const result = rank(drivers, group, now, cfg);

    assert.ok(
        result[0].totalScore > result[1].totalScore
    );

    assert.equal(result[0].driverId, "D101");
});

// 6. Lower ETA breaks equal-score ties.
test("uses lower ETA when scores are equal", () => {
    const equalScoreCfg = {
        ...cfg,
        weights: {
            eta: 1,
            capacityFit: 0
        }
    };

    const drivers = [
        {
            id: "D101",
            lat: 28.6200,
            lng: 77.2090,
            capacity: 2
        },
        {
            id: "D102",
            lat: 28.6145,
            lng: 77.2090,
            capacity: 2
        }
    ];

    const result = rank(
        drivers,
        group,
        now,
        equalScoreCfg
    );

    assert.equal(result[0].driverId, "D102");
    assert.ok(result[0].etaSec < result[1].etaSec);
});

// 7. Driver ID breaks equal score and ETA ties.
test("uses driver ID for final tie-breaking", () => {
    const identicalDrivers = [
        {
            id: "D102",
            lat: 28.6145,
            lng: 77.2090,
            capacity: 2
        },
        {
            id: "D101",
            lat: 28.6145,
            lng: 77.2090,
            capacity: 2
        }
    ];

    const result = rank(
        identicalDrivers,
        group,
        now,
        cfg
    );

    assert.equal(result[0].driverId, "D101");
    assert.equal(result[1].driverId, "D102");
});

// 8. Changing weights changes ranking as predicted.
test("changing weights changes ranking as predicted", () => {
    const drivers = [
        {
            id: "D101",
            lat: 28.6145,
            lng: 77.2090,
            capacity: 4
        },
        {
            id: "D102",
            lat: 28.6145,
            lng: 77.2090,
            capacity: 2
        }
    ];

    // Same location and ETA.
    // Capacity-fit should decide the result.

    const etaOnlyCfg = {
        ...cfg,
        weights: {
            eta: 1,
            capacityFit: 0
        }
    };

    const capacityOnlyCfg = {
        ...cfg,
        weights: {
            eta: 0,
            capacityFit: 1
        }
    };

    const etaOnlyResult = rank(
        drivers,
        group,
        now,
        etaOnlyCfg
    );

    const capacityOnlyResult = rank(
        drivers,
        group,
        now,
        capacityOnlyCfg
    );

    // With ETA only, both tie and ID decides.
    assert.equal(etaOnlyResult[0].driverId, "D101");

    // With capacity fit only, exact capacity match wins.
    assert.equal(capacityOnlyResult[0].driverId, "D102");
});

// 9. Ranking does not mutate input drivers.
test("does not mutate input drivers", () => {
    const drivers = [
        {
            id: "D102",
            lat: 28.6200,
            lng: 77.2090,
            capacity: 4
        },
        {
            id: "D101",
            lat: 28.6145,
            lng: 77.2090,
            capacity: 2
        }
    ];

    const original = structuredClone(drivers);

    rank(drivers, group, now, cfg);

    assert.deepEqual(drivers, original);
});

// 10. Rejects invalid driver list.
test("rejects invalid drivers input", () => {
    assert.throws(
        () => rank(null, group, now, cfg),
        TypeError
    );
});

// 11. Rejects invalid group.
test("rejects empty group", () => {
    assert.throws(
        () => score(driver, [], now, cfg),
        TypeError
    );
});

// 12. Rejects invalid ranking configuration.
test("rejects invalid ranking configuration", () => {
    assert.throws(
        () => score(driver, group, now, {
            assumedSpeedKmh: 0,
            maxEtaSec: 600
        }),
        TypeError
    );
});
