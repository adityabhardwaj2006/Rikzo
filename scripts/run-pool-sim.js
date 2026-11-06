const { generatePoissonRequests } = require("../src/arrival-process.js");
const { runSimulation } = require("../src/simulator.js");
const { calculateMetrics } = require("../src/metrics.js");
const HUB = {
    lat: 28.6139,
    lng: 77.2090
};

const DURATION_MS = 60 * 60 * 1000;
const STEP_MS = 1000;

const ARRIVAL_RATE_PER_MINUTE = 8;
const SEED = 42;

const cfg = {
    hub: HUB,
    capacity: 4,
    minGroupSize: 3,
    minSmallerGroup: 3,
    holdMaxSec: 420,
    fallbackPolicy: "solo"
};

function main() {
    
    const requests = generatePoissonRequests({
        durationMs: DURATION_MS,
        arrivalRatePerMinute: ARRIVAL_RATE_PER_MINUTE, 
        seed: SEED,
        anchor: HUB,
        startTimeMs: 0,
    });

    const result = runSimulation({
        requests,
        durationMs: DURATION_MS,
        stepMs: STEP_MS,
        cfg
    });

    const metrics = calculateMetrics(result, cfg);

    console.log("========== RIKZO POOL SIMULATION ==========");
    console.log("Simulation duration: 60 minutes");
    console.log("Generated requests:", requests.length);

    console.log("\n========== RESULTS ==========");
    console.log("Dispatched groups:", metrics.dispatchedGroups);
    console.log("Dispatched riders:", metrics.dispatchedRiders);
    console.log("Waiting riders:", result.waitingPool.length);
    console.log("Active groups:", result.activeGroups.length);

    console.log("\n========== PERFORMANCE METRICS ==========");
    console.log("Fill rate:", (metrics.fillRate * 100).toFixed(2) + "%");
    console.log("Average wait:", metrics.averageWaitMinutes.toFixed(2), "minutes");
    console.log("P95 wait:", metrics.p95WaitMinutes.toFixed(2), "minutes");
    console.log("Average group size:", metrics.averageGroupSize.toFixed(2));
    console.log("Average detour:", metrics.averageDetourKm.toFixed(2), "km");
    console.log("Average detour ratio:", metrics.averageDetourRatio.toFixed(2));
    console.log("Solo fallbacks:", metrics.soloFallbackCount);
    console.log("Cancellations:", metrics.cancellationCount);


    console.log("\n========== GROUP SIZE DISTRIBUTION ==========");
    console.log("Groups of 1:", metrics.groupSizeDistribution[1]);
    console.log("Groups of 2:", metrics.groupSizeDistribution[2]);
    console.log("Groups of 3:", metrics.groupSizeDistribution[3]);
    console.log("Groups of 4:", metrics.groupSizeDistribution[4]);
}

main();