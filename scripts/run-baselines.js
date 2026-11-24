const {
    generatePoissonRequests
} = require("../src/arrival-process.js");
const assert = require("node:assert/strict");
const { runSimulation } = require("../src/simulator.js");
const { calculateMetrics } = require("../src/metrics.js");
const { makeDrivers } = require("../src/synthetic.js");
const { createDriverRegistry } = require("../src/driver-registery.js");
const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { createSimulatorConfig } = require("../src/simulator-config.js");

const HUB = { lat: 28.6139, lng: 77.2090 };
const SEED = 42;
const DURATION_MS = 30 * 60 * 1000;
const STEP_MS = 5000;
const N_DRIVERS = 25;
const H3_RESOLUTION = 9;
const ARRIVAL_RATE_PER_MINUTE = 4;

const STRATEGIES = [
    ["Baseline A: no pooling, brute-force nearest", "no-pooling-brute-force"],
    ["Baseline B: no pooling, H3 nearest", "no-pooling-grid"],
    ["Rikzo: pooling + H3 ranked dispatch", "pooling-grid"]
];

function createFleet(registry, h3Index, drivers) {
    for (const driver of drivers) {
        registry.add(driver);
        h3Index.insert(driver);
    }
}

function createPerformanceStats() {
    return {
        dispatchSearches: 0,
        dispatchMs: 0,
        h3CandidateSearches: 0,
        h3CandidateSearchMs: 0,
        h3CellGenerationMs: 0,
        h3CellTraversalMs: 0,
        h3CandidateSortMs: 0,
        h3CellsGenerated: 0,
        h3CellsInDisks: 0,
        h3CellLookups: 0,
        h3GridDiskCacheHits: 0,
        h3GridDiskCacheMisses: 0,
        h3CandidateIds: 0,
        rawDriversScanned: 0,
        exactDistanceMs: 0,
        exactDistanceChecks: 0,
        eligibilityMs: 0,
        eligibilityChecks: 0,
        eligibleDriversFound: 0,
        driverRankingMs: 0,
        h3IndexUpdateMs: 0,
        h3IndexUpdates: 0
    };
}

function runStrategy(
    requests,
    drivers,
    cfg,
    dispatchStrategy,
    {
        durationMs = DURATION_MS,
        stepMs = STEP_MS,
        performanceStats = null
    } = {}
) {
    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex(H3_RESOLUTION);
    const setupStartedAt = process.hrtime.bigint();
    createFleet(registry, h3Index, drivers);
    h3Index.performanceStats = performanceStats;
    const setupMs = Number(
        process.hrtime.bigint() - setupStartedAt
    ) / 1e6;

    const startedAt = process.hrtime.bigint();
    const result = runSimulation({
        requests,
        durationMs,
        stepMs,
        cfg,
        registry,
        h3Index,
        dispatchStrategy,
        validateEveryTick: false,
        performanceStats
    });
    const runtimeMs = Number(
        process.hrtime.bigint() - startedAt
    ) / 1e6;

    return {
        metrics: calculateMetrics(result, cfg),
        events: result.state.events,
        setupMs,
        runtimeMs
    };
}

function createBaselineInputs() {
    const cfg = createSimulatorConfig({
        seed: SEED,
        nDrivers: N_DRIVERS,
        durationSec: DURATION_MS / 1000,
        tickSec: STEP_MS / 1000,
        arrivalPerMin: ARRIVAL_RATE_PER_MINUTE,
        hub: HUB,
        capacity: 4,
        minGroupPassengers: 3,
        holdMaxSec: 420,
        fallbackPolicy: "cancel"
    });
    const requests = generatePoissonRequests({
        durationMs: DURATION_MS,
        arrivalRatePerMinute: ARRIVAL_RATE_PER_MINUTE,
        seed: SEED,
        anchor: HUB
    });
    const drivers = makeDrivers({
        n: N_DRIVERS,
        seed: SEED + 1,
        center: HUB,
        radiusKm: cfg.driverRadiusKm,
        hotspots: cfg.hotspots
    });

    return { cfg, requests, drivers };
}

function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);

    return sorted.length % 2 === 0
        ? (sorted[middle - 1] + sorted[middle]) / 2
        : sorted[middle];
}

function runBenchmark({
    warmupRuns = 1,
    measuredRuns = 3,
    profile = false
} = {}) {
    if (
        !Number.isInteger(warmupRuns) ||
        warmupRuns < 0 ||
        !Number.isInteger(measuredRuns) ||
        measuredRuns < 1
    ) {
        throw new RangeError("Invalid benchmark run counts");
    }

    const inputsStartedAt = process.hrtime.bigint();
    const { cfg, requests, drivers } = createBaselineInputs();
    const inputGenerationMs = Number(
        process.hrtime.bigint() - inputsStartedAt
    ) / 1e6;

    const results = STRATEGIES.map(([strategy, dispatchStrategy]) => {
        console.log(`Running ${strategy}...`);
        for (let i = 0; i < warmupRuns; i++) {
            runStrategy(requests, drivers, cfg, dispatchStrategy);
        }

        const runs = Array.from({ length: measuredRuns }, () =>
            runStrategy(requests, drivers, cfg, dispatchStrategy)
        );
        const representative = runs[0];

        for (const run of runs.slice(1)) {
            assert.deepEqual(run.events, representative.events);
            assert.deepEqual(run.metrics, representative.metrics);
        }

        const performanceStats = profile
            ? createPerformanceStats()
            : null;
        const profiledRun = profile
            ? runStrategy(
                requests,
                drivers,
                cfg,
                dispatchStrategy,
                { performanceStats }
            )
            : null;
        if (profiledRun) {
            assert.deepEqual(profiledRun.events, representative.events);
            assert.deepEqual(profiledRun.metrics, representative.metrics);
        }

        const metrics = representative.metrics;
        const runtimeSamplesMs = runs.map(run => run.runtimeMs);
        const medianRuntimeMs = median(runtimeSamplesMs);
        return {
            strategy,
            servedRiders: metrics.servedRiders,
            unservedRiders: metrics.unservedRiders,
            averageWaitMinutes: Number(metrics.averageWaitMinutes.toFixed(2)),
            p90WaitMinutes: Number(metrics.p90WaitMinutes.toFixed(2)),
            completedTrips: metrics.completedTrips,
            emptyKilometres: Number(metrics.totalEmptyKm.toFixed(2)),
            seatUtilisation: Number((metrics.seatUtilisation * 100).toFixed(2)),
            driverTripGini: Number(metrics.driverTripGini.toFixed(4)),
            runtimeSamplesMs: runtimeSamplesMs.map(value =>
                Number(value.toFixed(2))
            ),
            medianRuntimeMs: Number(medianRuntimeMs.toFixed(2)),
            medianSetupMs: Number(median(
                runs.map(run => run.setupMs)
            ).toFixed(2)),
            ...(profiledRun ? {
                instrumentedRuntimeMs: Number(
                    profiledRun.runtimeMs.toFixed(2)
                ),
                instrumentationOverheadPercent: Number(
                    ((profiledRun.runtimeMs / medianRuntimeMs - 1) * 100)
                        .toFixed(2)
                ),
                performanceStats
            } : {})
        };
    });

    return {
        seed: SEED,
        durationMinutes: DURATION_MS / 60_000,
        tickSeconds: STEP_MS / 1000,
        arrivalRatePerMinute: ARRIVAL_RATE_PER_MINUTE,
        requestCount: requests.length,
        driverCount: drivers.length,
        maxDrainSeconds: cfg.maxDrainSec,
        warmupRuns,
        measuredRuns,
        inputGenerationMs: Number(inputGenerationMs.toFixed(2)),
        invariantValidation: "final snapshot (per-tick checks disabled for runtime measurement)",
        results
    };
}

function main() {
    const result = runBenchmark({
        profile: process.env.RIKZO_PROFILE === "1"
    });
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main();
}

module.exports = {
    STRATEGIES,
    createBaselineInputs,
    createPerformanceStats,
    runStrategy,
    runBenchmark
};
