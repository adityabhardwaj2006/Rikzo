
const { performance } = require("node:perf_hooks");

const { makeDrivers } = require("../src/synthetic.js");

const {
    createDriverRegistry
} = require("../src/driver-registery.js");

const {
    bruteForceNearby
} = require("../src/candidate-search.js");

const DRIVER_COUNT = 100_000;

const HUB = {
    lat: 28.6139,
    lng: 77.2090
};

// 1. Generate 100,000 synthetic drivers.
const generationStart = performance.now();

const drivers = makeDrivers({
    n: DRIVER_COUNT,
    seed: 42,
    center: HUB,
    radiusKm: 10
});

const generationEnd = performance.now();

// 2. Register all generated drivers.
const registry = createDriverRegistry();

const registrationStart = performance.now();

for (const driver of drivers) {
    registry.add(driver);
}

const registrationEnd = performance.now();

// 3. Search for available drivers near the hub.
const searchStart = performance.now();

const nearbyDrivers = bruteForceNearby(
    registry,
    HUB.lat,
    HUB.lng,
    2
);

const searchEnd = performance.now();

// 4. Print benchmark results.
console.log("\n========== RIKZO DAY 5 BENCHMARK ==========");

console.log(`Generated drivers: ${drivers.length}`);

console.log(
    `Generation time: ${(generationEnd - generationStart).toFixed(2)} ms`
);

console.log(
    `Registry registration time: ${(registrationEnd - registrationStart).toFixed(2)} ms`
);

console.log(
    `Registered drivers: ${registry.size()}`
);

console.log(
    `Brute-force search time: ${(searchEnd - searchStart).toFixed(2)} ms`
);

console.log(
    `Nearby available drivers: ${nearbyDrivers.length}`
);

console.log(
    `Nearest driver: ${nearbyDrivers[0]?.id ?? "None"}`
);

console.log(
    `Farthest matching driver: ${
        nearbyDrivers[nearbyDrivers.length - 1]?.id ?? "None"
    }`
);

console.log("===========================================\n");
