
const { createDriverRegistry } = require("../src/driver-registery.js");
const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { searchWithExpansion } = require("../src/dispatch-search.js");

const NOW = Date.now();

const HUB = {
    lat: 28.6139,
    lng: 77.2090
};

const group = [
    { id: "R1", passengers: 1 },
    { id: "R2", passengers: 1 },
    { id: "R3", passengers: 1 }
];

// Convert approximate distance in km into latitude offset.
function makeDriver(id, distanceKm) {
    return {
        id,
        lat: HUB.lat + (distanceKm / 111.195),
        lng: HUB.lng,
        status: "available",
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: NOW - 5000,
        lastTripEndAt: null
    };
}

function runScenario(name, drivers) {
    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex(9);

    // Register every driver in both indexes.
    for (const driver of drivers) {
        registry.add(driver);
        h3Index.insert(driver);
    }

    const result = searchWithExpansion(
        registry,
        h3Index,
        group,
        HUB,
        NOW,
        {
            radiiKm: [1, 2, 4, 8],
            minEligibleDrivers: 3,
            maxHeartbeatAgeMs: 60000,
            cooldownMs: 30000,
            excludedDriverIds: []
        }
    );

    console.log(`\n========== ${name} ==========`);
    console.log(`Total drivers: ${drivers.length}`);
    console.log(JSON.stringify(result, null, 2));
}

// Scenario A: Many nearby drivers.
const busyHubDrivers = Array.from(
    { length: 10 },
    (_, i) => makeDriver(`B${i + 1}`, 0.1 + i * 0.05)
);

// Scenario B: Only a few drivers, spread farther away.
const sparseHubDrivers = [
    makeDriver("S1", 1.5),
    makeDriver("S2", 3),
    makeDriver("S3", 3.5)
];

runScenario("BUSY HUB", busyHubDrivers);
runScenario("SPARSE HUB", sparseHubDrivers);
