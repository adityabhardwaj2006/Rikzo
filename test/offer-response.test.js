const test = require("node:test");
const assert = require("node:assert/strict");

const { respondToOffer } = require("../src/offer-response.js");
const { createDriverRegistry } = require("../src/driver-registery.js");

function createRegistry() {
    const registry = createDriverRegistry();

    registry.add({
        id: "D101",
        lat: 28.6139,
        lng: 77.2090,
        status: "available",
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: 1000,
        lastTripEndAt: null
    });

    registry.add({
        id: "D102",
        lat: 28.6140,
        lng: 77.2091,
        status: "offline",
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: 1000,
        lastTripEndAt: null
    });

    return registry;
}

function createState() {
    return new Map();
}

const cfg = {
    cooldownMs: 30000
};

test("accept reserves the driver", () => {
    const registry = createRegistry();

    const result = respondToOffer(
        registry, "D101", "G101",
        "accept", 2000, createState(), cfg
    );

    assert.equal(result.success, true);
    assert.equal(result.status, "accepted");
    assert.equal(registry.get("D101").status, "on_trip");
});

test("reject keeps driver available and excludes them from the group", () => {
    const registry = createRegistry();
    const states = createState();

    const result = respondToOffer(
        registry, "D101", "G101",
        "reject", 2000, states, cfg
    );

    const groupState = states.get("G101");

    assert.equal(result.status, "rejected");
    assert.equal(registry.get("D101").status, "available");
    assert.equal(groupState.excludedDriverIds.has("D101"), true);
    assert.equal(groupState.cooldownUntil.get("D101"), 32000);
});

test("timeout keeps driver available and applies cooldown", () => {
    const registry = createRegistry();
    const states = createState();

    const result = respondToOffer(
        registry, "D101", "G101",
        "timeout", 2000, states, cfg
    );

    assert.equal(result.status, "timed_out");
    assert.equal(registry.get("D101").status, "available");
    assert.equal(
        states.get("G101").cooldownUntil.get("D101"),
        32000
    );

    
});

test("rejection for one group does not exclude driver from another group", () => {
    const registry = createRegistry();
    const states = createState();

    respondToOffer(
        registry, "D101", "G101",
        "reject", 2000, states, cfg
    );

    

    assert.equal(
        states.get("G101").excludedDriverIds.has("D101"),
        true
    );

    assert.equal(states.has("G102"), false);
    assert.equal(registry.get("D101").status, "available");
});

test("cannot accept an offer when driver is already busy", () => {
    const registry = createRegistry();
    const states = createState();

    registry.setStatus("D101", "on_trip");

    const result = respondToOffer(
        registry, "D101", "G101",
        "accept", 2000, states, cfg
    );

    assert.equal(result.success, false);
    assert.equal(result.reason, "reservation_failed");
});

test("rejecting a missing driver fails", () => {
    const registry = createRegistry();

    const result = respondToOffer(
        registry, "D999", "G101",
        "reject", 2000, createState(), cfg
    );

    assert.equal(result.success, false);
    assert.equal(result.reason, "driver_not_found");
});

test("invalid response is rejected", () => {
    const registry = createRegistry();

    assert.throws(
        () => respondToOffer(
            registry, "D101", "G101",
            "maybe", 2000, createState(), cfg
        ),
        TypeError
    );
});