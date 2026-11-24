
const {
    generatePoissonRequests
} = require("../src/arrival-process.js");

const {
    runSimulation
} = require("../src/simulator.js");

const {
    calculateMetrics
} = require("../src/metrics.js");

const {
    makeDrivers
} = require("../src/synthetic.js");

const {
    createDriverRegistry
} = require("../src/driver-registery.js");

const {
    H3DriverIndex
} = require("../src/h3-driver-index.js");

const {
    createSimulatorConfig
} = require("../src/simulator-config.js");

// ---------------- CONFIGURATION ----------------

const HUB = {
    lat: 28.6139,
    lng: 77.2090
};

const SEED = 42;

const DURATION_MS = 60 * 60 * 1000;
const STEP_MS = 1000;

const ARRIVAL_RATE_PER_MINUTE = 8;

const N_DRIVERS = 100;
const DRIVER_SEED = SEED + 1;
const DRIVER_RADIUS_KM = 8;

const H3_RESOLUTION = 9;

// ---------------- MAIN ----------------

function main() {
    // 1. Create validated simulation configuration.
    const cfg = createSimulatorConfig({
        seed: SEED,

        nDrivers: N_DRIVERS,
        durationSec: DURATION_MS / 1000,
        tickSec: STEP_MS / 1000,

        arrivalPerMin: ARRIVAL_RATE_PER_MINUTE,

        hub: HUB,

        capacity: 4,
        minGroupSize: 3,
        holdMaxSec: 420,
        fallbackPolicy: "cancel"
    });

    // 2. Generate rider requests.
    const requests = generatePoissonRequests({
        durationMs: DURATION_MS,
        arrivalRatePerMinute: ARRIVAL_RATE_PER_MINUTE,
        seed: SEED,
        anchor: HUB,
        startTimeMs: 0
    });

    // 3. Generate synthetic drivers.
    const drivers = makeDrivers({
        n: N_DRIVERS,
        seed: DRIVER_SEED,
        center: HUB,
        radiusKm: DRIVER_RADIUS_KM,
        hotspots: cfg.hotspots
    });

    // 4. Create driver registry.
    const registry = createDriverRegistry();

    // 5. Create H3 spatial index.
    const h3Index = new H3DriverIndex(H3_RESOLUTION);

    // 6. Register drivers in both systems.
    for (const driver of drivers) {
        registry.add(driver);
        h3Index.insert(driver);
    }

    console.log("\n========== RIKZO POOL SIMULATION ==========");

    console.log("\n========== CONFIGURATION ==========");
    console.log("Seed:", cfg.seed);
    console.log("Simulation duration:", cfg.durationSec / 60, "minutes");
    console.log("Tick interval:", cfg.tickSec, "seconds");
    console.log("Arrival rate:", cfg.arrivalPerMin, "riders/minute");

    console.log("\n========== GENERATED DATA ==========");
    console.log("Generated requests:", requests.length);
    console.log("Generated drivers:", drivers.length);
    console.log("Registered drivers:", registry.size());

    if (requests.length > 0) {
        console.log("First generated request:", requests[0]);
    }

    // 7. Run simulation.
    const result = runSimulation({
        requests,
        durationMs: DURATION_MS,
        stepMs: STEP_MS,
        cfg,
        registry,
        h3Index
    });

    // 8. Calculate metrics.
    const metrics = calculateMetrics(result, cfg);

    // 9. Display results.
    console.log("\n========== SIMULATION RESULTS ==========");

    console.log(
        "Dispatched groups:",
        metrics.dispatchedGroups
    );

    console.log(
        "Dispatched riders:",
        metrics.dispatchedRiders
    );

    console.log(
        "Served riders:",
        metrics.servedRiders
    );

    console.log(
        "Unserved riders:",
        metrics.unservedRiders
    );

    console.log(
        "Waiting riders:",
        result.waitingPool.length
    );

    console.log(
        "Active groups:",
        result.activeGroups.length
    );

    console.log(
        "Active trips:",
        result.activeTrips.size
    );

    console.log("\n========== PERFORMANCE METRICS ==========");

    console.log(
        "Group fill rate:",
        (metrics.fillRate * 100).toFixed(2) + "%"
    );

    console.log(
        "Average wait:",
        metrics.averageWaitMinutes.toFixed(2),
        "minutes"
    );

    console.log(
        "P50 wait:",
        metrics.p50WaitMinutes.toFixed(2),
        "minutes"
    );

    console.log(
        "P90 wait:",
        metrics.p90WaitMinutes.toFixed(2),
        "minutes"
    );

    console.log(
        "P95 wait:",
        metrics.p95WaitMinutes.toFixed(2),
        "minutes"
    );

    console.log(
        "P99 wait:",
        metrics.p99WaitMinutes.toFixed(2),
        "minutes"
    );

    console.log(
        "Average group size:",
        metrics.averageGroupSize.toFixed(2)
    );

    console.log(
        "Average detour:",
        metrics.averageDetourKm.toFixed(2),
        "km"
    );

    console.log(
        "Average detour ratio:",
        metrics.averageDetourRatio.toFixed(2)
    );

    console.log(
        "Average offers per group:",
        metrics.averageOffersPerGroup.toFixed(2)
    );

    console.log(
        "Seat utilisation:",
        (metrics.seatUtilisation * 100).toFixed(2) + "%"
    );

    console.log(
        "Empty kilometres:",
        metrics.totalEmptyKm.toFixed(2),
        "km"
    );

    console.log(
        "Driver trip Gini:",
        metrics.driverTripGini.toFixed(4)
    );

    console.log("\n========== OTHER RESULTS ==========");

    console.log(
        "Solo fallbacks (unsupported; expected 0):",
        metrics.soloFallbackCount
    );

    console.log(
        "Cancellations:",
        metrics.cancellationCount
    );

    console.log(
        "Completed trips:",
        metrics.completedTrips
    );

    console.log("\n========== GROUP SIZE DISTRIBUTION ==========");

    console.log(
        "Groups of 1:",
        metrics.groupSizeDistribution[1]
    );

    console.log(
        "Groups of 2:",
        metrics.groupSizeDistribution[2]
    );

    console.log(
        "Groups of 3:",
        metrics.groupSizeDistribution[3]
    );

    console.log(
        "Groups of 4:",
        metrics.groupSizeDistribution[4]
    );

    console.log("\n========== EVENT LOG ==========");

    console.log(
        "Total events:",
        result.state.events.length
    );

    const eventCounts = {};

    for (const event of result.state.events) {
        eventCounts[event.type] =
            (eventCounts[event.type] ?? 0) + 1;
    }

    console.table(eventCounts);
}

main();
