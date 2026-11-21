
const test = require("node:test");
const assert = require("node:assert/strict");

const { estimateSec } = require("../src/eta.js");

const pickup = {
    lat: 28.6139,
    lng: 77.2090
};

const cfg = {
    assumedSpeedKmh: 20
};

test("returns a valid ETA for a driver", () => {
    const driver = {
        lat: 28.6157,
        lng: 77.2090
    };

    const eta = estimateSec(driver, pickup, cfg);

    assert.ok(Number.isFinite(eta));
    assert.ok(eta > 0);
    assert.ok(Number.isInteger(eta));
});

test("returns zero when driver is at pickup location", () => {
    const driver = {
        lat: pickup.lat,
        lng: pickup.lng
    };

    const eta = estimateSec(driver, pickup, cfg);

    assert.equal(eta, 0);
});

test("closer driver gets a lower ETA", () => {
    const closerDriver = {
        lat: 28.6145,
        lng: 77.2090
    };

    const fartherDriver = {
        lat: 28.6200,
        lng: 77.2090
    };

    const closerEta = estimateSec(closerDriver, pickup, cfg);
    const fartherEta = estimateSec(fartherDriver, pickup, cfg);

    assert.ok(closerEta < fartherEta);
});

test("same input produces the same ETA", () => {
    const driver = {
        lat: 28.6157,
        lng: 77.2090
    };

    const firstEta = estimateSec(driver, pickup, cfg);
    const secondEta = estimateSec(driver, pickup, cfg);

    assert.equal(firstEta, secondEta);
});

test("rejects an invalid driver", () => {
    assert.throws(
        () => estimateSec(null, pickup, cfg),
        TypeError
    );
});

test("rejects an invalid pickup", () => {
    const driver = {
        lat: 28.6157,
        lng: 77.2090
    };

    assert.throws(
        () => estimateSec(driver, null, cfg),
        TypeError
    );
});

test("rejects invalid coordinates", () => {
    const driver = {
        lat: 200,
        lng: 77.2090
    };

    assert.throws(
        () => estimateSec(driver, pickup, cfg),
        RangeError
    );
});

test("rejects zero assumed speed", () => {
    const driver = {
        lat: 28.6157,
        lng: 77.2090
    };

    assert.throws(
        () => estimateSec(driver, pickup, {
            assumedSpeedKmh: 0
        }),
        TypeError
    );
});

test("rejects negative assumed speed", () => {
    const driver = {
        lat: 28.6157,
        lng: 77.2090
    };

    assert.throws(
        () => estimateSec(driver, pickup, {
            assumedSpeedKmh: -10
        }),
        TypeError
    );
});
