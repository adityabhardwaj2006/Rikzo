const { generatePoissonRequests } = require("../src/arrival-process.js");
const { runSimulation } = require("../src/simulator.js");
const { calculateMetrics } = require("../src/metrics.js");

const HUB = { lat: 28.6139, lng: 77.2090 };

const DURATION_MS = 60 * 60 * 1000;
const STEP_MS = 1000;
const ARRIVAL_RATE_PER_MINUTE = 5;
const SEED = 42;

const HOLD_WINDOWS = [0, 30, 60, 120, 180];
const MIN_GROUP_SIZES = [2, 3, 4];

const baseCfg = {
    hub: HUB,
    capacity: 4,
    minGroupSize: 2,
    minSmallerGroup: 1,
    holdMaxSec: 120,
    fallbackPolicy: "solo"
};

function main() {
    // Generate traffic only once.
    const requests = generatePoissonRequests({
        durationMs: DURATION_MS,
        arrivalRatePerMinute: ARRIVAL_RATE_PER_MINUTE,
        seed: SEED,
        anchor: HUB,
        startTimeMs: 0
    });

    console.log("Generated requests:", requests.length);
    console.log("\n========== PARAMETER SWEEP ==========");

    console.log(
        "Hold | Min Group | Groups | Fill Rate | Avg Wait | P95 Wait | Pending"
    );

    for (const holdMaxSec of HOLD_WINDOWS) {
        for (const minGroupSize of MIN_GROUP_SIZES) {

            const cfg = {
                ...baseCfg,
                holdMaxSec,
                minGroupSize
            };

            const result = runSimulation({
                requests,
                durationMs: DURATION_MS,
                stepMs: STEP_MS,
                cfg
            });

            const metrics = calculateMetrics(result, cfg);

            console.log(
                `${holdMaxSec}s | ` +
                `${minGroupSize} | ` +
                `${metrics.dispatchedGroups} | ` +
                `${(metrics.fillRate * 100).toFixed(2)}% | ` +
                `${metrics.averageWaitMinutes.toFixed(2)}m | ` +
                `${metrics.p95WaitMinutes.toFixed(2)}m | ` +
                `${result.waitingPool.length}`
            );
        }
    }
}

main();