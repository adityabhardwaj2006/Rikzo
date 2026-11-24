const test = require("node:test");
const assert = require("node:assert/strict");

const {
    STRATEGIES,
    createBaselineInputs,
    createPerformanceStats,
    runStrategy
} = require("../scripts/run-baselines.js");
const { createSimulatorConfig } = require("../src/simulator-config.js");

test("baseline labels identify nearest and ranked dispatch accurately", () => {
    assert.deepEqual(STRATEGIES, [
        ["Baseline A: no pooling, brute-force nearest", "no-pooling-brute-force"],
        ["Baseline B: no pooling, H3 nearest", "no-pooling-grid"],
        ["Rikzo: pooling + H3 ranked dispatch", "pooling-grid"]
    ]);
});

test("baseline inputs reproduce the same requests and initial fleet", () => {
    const first = createBaselineInputs();
    const second = createBaselineInputs();

    assert.deepEqual(first.requests, second.requests);
    assert.deepEqual(first.drivers, second.drivers);
});

test("baseline run events and metrics reproduce with the same seed", () => {
    const hub = { lat: 28.6139, lng: 77.2090 };
    const cfg = createSimulatorConfig({
        seed: 101,
        nDrivers: 1,
        durationSec: 0,
        tickSec: 1,
        maxDrainSec: 5,
        acceptProb: 0.35,
        timeoutProb: 0.25,
        offerTimeoutSec: 1,
        cooldownMs: 1000,
        radiiKm: [1],
        minEligibleDrivers: 1,
        topK: 1,
        hub
    });
    const requests = [{
        id: "R001",
        passengers: 1,
        requestedAt: 0,
        pickup: hub,
        dropoff: { lat: hub.lat + 0.0001, lng: hub.lng }
    }];
    const drivers = [{
        id: "D001",
        lat: hub.lat,
        lng: hub.lng,
        status: "available",
        capacity: 4,
        headingDeg: 0,
        speedKmh: 20,
        lastHeartbeatAt: 0,
        lastTripEndAt: null
    }];
    const options = {
        durationMs: 0,
        stepMs: 1000
    };
    const first = runStrategy(
        requests,
        drivers,
        cfg,
        "no-pooling-brute-force",
        options
    );
    const second = runStrategy(
        requests,
        drivers,
        cfg,
        "no-pooling-brute-force",
        options
    );
    const h3Nearest = runStrategy(
        requests,
        drivers,
        cfg,
        "no-pooling-grid",
        options
    );
    const performanceStats = createPerformanceStats();
    const profiledH3Nearest = runStrategy(
        requests,
        drivers,
        cfg,
        "no-pooling-grid",
        { ...options, performanceStats }
    );

    assert.deepEqual(first.events, second.events);
    assert.deepEqual(first.metrics, second.metrics);
    assert.deepEqual(first.events, h3Nearest.events);
    assert.deepEqual(first.metrics, h3Nearest.metrics);
    assert.deepEqual(h3Nearest.events, profiledH3Nearest.events);
    assert.deepEqual(h3Nearest.metrics, profiledH3Nearest.metrics);
    assert.ok(performanceStats.h3CandidateSearches > 0);
    assert.ok(performanceStats.dispatchSearches > 0);
});
