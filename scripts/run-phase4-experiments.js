const { calculateMetrics } = require("../src/metrics.js");
const { createDriverRegistry } = require("../src/driver-registery.js");
const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { destinationPoint } = require("../src/geo.js");
const { runSimulation } = require("../src/simulator.js");
const { createSimulatorConfig } = require("../src/simulator-config.js");

const HUB = { lat: 28.6139, lng: 77.2090 };
const SEED = 415;
const DURATION_MS = 15 * 60 * 1000;
const STEP_MS = 5000;
const DRIVER_COUNT = 3;
const IDLE_WEIGHTS = [0, 30];
const ACCEPTANCE_PROBABILITIES = [0.9, 0.7, 0.5];
const GROUP_BEARINGS = [0, 90, 180, 270];

function createBatchedRequests() {
    const requests = [];

    for (let groupIndex = 0; groupIndex < GROUP_BEARINGS.length; groupIndex++) {
        const bearing = GROUP_BEARINGS[groupIndex];
        for (let riderIndex = 0; riderIndex < 6; riderIndex++) {
            const pickup = destinationPoint(
                HUB.lat,
                HUB.lng,
                bearing + (riderIndex - 3.5) * 2,
                0.2 + (riderIndex % 4) * 0.05
            );
            requests.push({
                id: `R${String(requests.length + 1).padStart(3, "0")}`,
                pickup,
                dropoff: destinationPoint(
                    pickup.lat,
                    pickup.lng,
                    bearing,
                    riderIndex < 3 ? 3 : 6
                ),
                requestedAt: 0,
                passengers: 1
            });
        }
    }

    return requests;
}

function createDrivers() {
    return GROUP_BEARINGS.map((bearing, index) => {
        const location = destinationPoint(
            HUB.lat,
            HUB.lng,
            bearing + 35,
            1.5 + (index % 2) * 0.4
        );
        return {
            id: `D${String(index + 1).padStart(2, "0")}`,
            ...location,
            status: "available",
            capacity: 4,
            headingDeg: bearing,
            speedKmh: 25,
            lastHeartbeatAt: 0,
            lastTripEndAt: null
        };
    }).slice(0, DRIVER_COUNT);
}

function runScenario({ assignment, acceptProb, idleWeight, requests, drivers }) {
    const cfg = createSimulatorConfig({
        seed: SEED,
        nDrivers: DRIVER_COUNT,
        durationSec: DURATION_MS / 1000,
        tickSec: STEP_MS / 1000,
        maxDrainSec: 60 * 60,
        acceptProb,
        timeoutProb: 0.1,
        offerTimeoutSec: 15,
        holdMaxSec: 180,
        topK: DRIVER_COUNT,
        minEligibleDrivers: DRIVER_COUNT,
        batchAssignment: assignment === "hungarian",
        groupAgeWeight: 30,
        idleWeight
    });
    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex();

    for (const driver of drivers) {
        registry.add(driver);
        h3Index.insert(driver);
    }

    const result = runSimulation({
        requests,
        durationMs: DURATION_MS,
        stepMs: STEP_MS,
        cfg,
        registry,
        h3Index
    });
    const metrics = calculateMetrics(result, cfg);
    const batchAssignmentEvents = result.state.events.filter(event =>
        event.type === "batch_assignment"
    );
    const batchAssignmentDiagnostics = assignment === "hungarian"
        ? {
            windows: batchAssignmentEvents.length,
            windowsMatchingEveryCandidateDriver:
                batchAssignmentEvents.filter(event =>
                    event.candidateDriverCount > 0 &&
                    event.assignedCount === event.candidateDriverCount
                ).length,
            windowsWithUnmatchedCandidateDrivers:
                batchAssignmentEvents
                    .filter(event =>
                        event.candidateDriverCount > event.assignedCount
                    )
                    .map(event => ({
                        groupCount: event.groupCount,
                        candidateDriverCount: event.candidateDriverCount,
                        assignedCount: event.assignedCount,
                        assignments: event.assignments
                    })),
            maximumGroupAgeSpreadMinutes: Number(
                batchAssignmentEvents.reduce(
                    (maximum, event) =>
                        Math.max(maximum, event.groupAgeSpreadMinutes),
                    0
                ).toFixed(2)
            )
        }
        : null;

    return {
        assignment,
        acceptProb,
        idleWeight,
        servedPercent: Number(metrics.servedPercentage.toFixed(2)),
        maxWaitMinutes: Number(metrics.maxWaitMinutes.toFixed(2)),
        driverTripGini: Number(metrics.driverTripGini.toFixed(4)),
        groupsNeedingThreePlusOffers:
            metrics.groupsNeedingThreePlusOffers,
        groupsNeedingThreePlusOffersPercent:
            Number((metrics.shareGroupsNeedingThreePlusOffers * 100).toFixed(2)),
        batchAssignmentDiagnostics,
        readyGroups: result.state.events.filter(event =>
            event.type === "group_ready_for_dispatch"
        ).length,
        completedTrips: metrics.completedTrips,
        drainStatus: result.drainStatus
    };
}

function main() {
    const requests = createBatchedRequests();
    const drivers = createDrivers();

    const rows = [];
    for (const acceptProb of ACCEPTANCE_PROBABILITIES) {
        for (const idleWeight of IDLE_WEIGHTS) {
            for (const assignment of ["greedy-arrival", "hungarian"]) {
                rows.push(runScenario({
                    assignment,
                    acceptProb,
                    idleWeight,
                    requests,
                    drivers
                }));
            }
        }
    }

    console.log(JSON.stringify({
        experiment: "Phase 4 batch assignment fairness",
        seed: SEED,
        workload: "8 compatible three-rider groups become dispatch-ready in one window",
        requests: requests.length,
        drivers: DRIVER_COUNT,
        durationMinutes: DURATION_MS / 60000,
        stepSeconds: STEP_MS / 1000,
        positiveIdleWeight: {
            value: 30,
            unit: "seconds of assignment-cost reduction per idle minute"
        },
        groupAgeWeight: {
            value: 30,
            unit: "seconds of assignment-cost reduction per waiting minute"
        },
        metrics: {
            servedPercent: "completed requests / all generated requests",
            maxWaitMinutes: "maximum request-to-trip-start wait among served requests",
            driverTripGini: "completed trips per driver, including zero-trip drivers",
            groupsNeedingThreePlusOffers:
                "count of ready groups receiving at least 3 offer events",
            groupsNeedingThreePlusOffersPercent:
                "percentage of ready groups receiving at least 3 offer events",
            batchAssignmentDiagnostics:
                "candidate saturation, unmatched candidate windows and relative group-age spread"
        },
        rows
    }, null, 2));
}

main();
