
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createSimulatorConfig
} = require("../src/simulator-config.js");


test("creates configuration with default values", () => {
    const cfg = createSimulatorConfig();

    assert.equal(cfg.seed, 42);
    assert.equal(cfg.nDrivers, 100);
    assert.equal(cfg.capacity, 4);
    assert.equal(cfg.minGroupPassengers, 4);
    assert.equal(cfg.acceptProb, 0.8);
    assert.equal(cfg.batchAssignment, true);
    assert.equal(cfg.groupAgeWeight, 30);
    assert.equal(cfg.idleWeight, 0);
});


test("allows custom configuration", () => {
    const cfg = createSimulatorConfig({
        seed: 123,
        nDrivers: 200,
        durationSec: 1800
    });

    assert.equal(cfg.seed, 123);
    assert.equal(cfg.nDrivers, 200);
    assert.equal(cfg.durationSec, 1800);
});


test("merges nested weights correctly", () => {
    const cfg = createSimulatorConfig({
        weights: {
            eta: 0.6
        }
    });

    assert.equal(cfg.weights.eta, 0.6);
    assert.equal(cfg.weights.capacityFit, 0.2);
});


test("rejects invalid share rate", () => {
    assert.throws(
        () => createSimulatorConfig({ shareRate: 1.5 }),
        RangeError
    );
});


test("rejects invalid driver count", () => {
    assert.throws(
        () => createSimulatorConfig({ nDrivers: -1 }),
        RangeError
    );
});


test("rejects invalid dispatch radii", () => {
    assert.throws(
        () => createSimulatorConfig({
            radiiKm: [1, 4, 2]
        }),
        RangeError
    );
});


test("rejects invalid acceptance probability", () => {
    assert.throws(
        () => createSimulatorConfig({ acceptProb: -0.1 }),
        RangeError
    );
});

test("rejects solo fallback because the simulator only supports cancellation", () => {
    assert.throws(
        () => createSimulatorConfig({ fallbackPolicy: "solo" }),
        /fallbackPolicy must be cancel/
    );
});

test("validates batch assignment fairness weights", () => {
    assert.throws(
        () => createSimulatorConfig({ groupAgeWeight: -1 }),
        RangeError
    );
    assert.throws(
        () => createSimulatorConfig({ idleWeight: Infinity }),
        RangeError
    );
    assert.throws(
        () => createSimulatorConfig({ batchAssignment: "yes" }),
        TypeError
    );
});
