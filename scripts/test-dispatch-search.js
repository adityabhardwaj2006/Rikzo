
const { createDriverRegistry } = require("../src/driver-registery.js");

const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { searchWithExpansion } = require("../src/dispatch-search.js");

const registry = createDriverRegistry();
const h3Index = new H3DriverIndex(9);

const NOW = Date.now();

const drivers = [
    {
        id: "D101",
        lat: 28.6140,
        lng: 77.2090,
        status: "available",
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: NOW - 5000,
        lastTripEndAt: null
    },
    {
        id: "D102",
        lat: 28.6150,
        lng: 77.2100,
        status: "available",
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: NOW - 5000,
        lastTripEndAt: null
    },
    {
        id: "D103",
        lat: 28.6160,
        lng: 77.2110,
        status: "on_trip",
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: NOW - 5000,
        lastTripEndAt: null
    },
    {
        id: "D104",
        lat: 28.6170,
        lng: 77.2120,
        status: "available",
        capacity: 2,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: NOW - 5000,
        lastTripEndAt: null
    }
];

// Register every driver in both systems.
for (const driver of drivers) {
    registry.add(driver);
    h3Index.insert(driver);
}

// Two requests, three passengers in total.
const group = [
    { id: "R1", passengers: 1 },
    { id: "R2", passengers: 2 }
];

const hub = {
    lat: 28.6139,
    lng: 77.2090
};

const result = searchWithExpansion(
    registry,
    h3Index,
    group,
    hub,
    NOW,
    {
        radiiKm: [1, 2, 4, 8],
        minEligibleDrivers: 2,
        maxHeartbeatAgeMs: 60000,
        cooldownMs: 30000,
        excludedDriverIds: []
    }
);

console.log("========== DISPATCH SEARCH ==========");
console.log(JSON.stringify(result, null, 2));
