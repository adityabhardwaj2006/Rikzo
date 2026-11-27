const test = require("node:test");
const assert = require("node:assert/strict");

const { createDriverRegistry } = require("../src/driver-registery.js");
const { dispatchGroup } = require("../src/dispatch.js");
const { respondToOffer } = require("../src/offer-response.js");

test("rejected driver is excluded until cooldown expires", () => {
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
        status: "available",
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: 1000,
        lastTripEndAt: null
    });

    const groupOfferStates = new Map();

    const h3Index = {
        insert() {},
        remove() { return false; },
        move() { return false; },
        candidatesWithin() {
            return {
                regionsVisited: 1,
                candidatesScanned: 2,
                candidateIds: ["D101", "D102"]
            };
        }
    };

    const group = [
    {
        id: "R101",
        passengers: 2,
        pickup: { lat: 28.6139, lng: 77.2090 },
        dropoff: { lat: 28.6200, lng: 77.2150 },
        requestedAt: 1000
    }
];

    const cfg = {
        groupId: "G101",
        groupOfferStates,
        h3Index,
        hub: { lat: 28.6139, lng: 77.2090 },
        topK: 2,
        radiiKm: [1, 2, 4, 8],
        minEligibleDrivers: 2,
        maxHeartbeatAgeMs: 60000,
        assumedSpeedKmh: 20,
        maxEtaSec: 600,
        weights: { eta: 0.8, capacityFit: 0.2 }
    };

    // First dispatch: both drivers are eligible.
    const first = dispatchGroup(registry, group, 2000, cfg);

    assert.equal(first.offers.length, 2);

    // D101 rejects.
    const response = respondToOffer(
        registry,
        "D101",
        "G101",
        "reject",
        2000,
        groupOfferStates,
        { cooldownMs: 30000 }
    );

    assert.equal(response.success, true);
    assert.equal(registry.get("D101").status, "available");

    // Second dispatch: D101 must be excluded.
    const second = dispatchGroup(registry, group, 3000, cfg);


        console.log("Second dispatch status:", second.status);
        console.log("Second dispatch offers:", second.offers);
        console.log("Second dispatch diagnostics:", second.diagnostics);
        console.log("D102 in registry:", registry.get("D102"));
        console.log("Group offer state:", groupOfferStates.get("G101"));

    assert.equal(
        second.offers.some(offer => offer.driverId === "D101"),
        false
    );

    assert.equal(
        second.offers.some(offer => offer.driverId === "D102"),
        true
    );


    // Cooldown expires at 32000.
    const third = dispatchGroup(registry, group, 32000, cfg);

    assert.equal(
        third.offers.some(offer => offer.driverId === "D101"),
        true
    );

    
});