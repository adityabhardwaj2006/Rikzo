const {
    createSearchBenchmarkFixture,
    createSearchLocations
} = require("./search-benchmark-fixture.js");

const {
    validateSearchCorrectness
} = require("./validate-search-correctness.js");

const {
    bruteForceNearby,
    h3Nearby
} = require("../src/candidate-search.js");

const { measure } = require("../src/benchmark.js");

const CENTER = {
    lat: 28.6139,
    lng: 77.2090
};

const FLEET_SIZES = [
    1000,
    10000,
    50000,
    100000
];

const FLEET_SEED = 42;
const LOCATION_SEED = 20261010;
const LOCATION_COUNT = 100;
const LOCATION_RADIUS_KM = 8;
const SEARCH_RADIUS_KM = 2;
const RESOLUTION = 9;

const WARMUP = 20;
const ITERATIONS = 100;

function toMs(ns) {
    return Number((ns / 1e6).toFixed(3));
}

function summarizeWork(registry, h3Index, locations) {
    const measurements = locations.map(location => {
        const search = h3Index.candidateSearch(
            location.lat,
            location.lng,
            SEARCH_RADIUS_KM,
            { includeCells: false }
        );

        const exactDistanceChecks = search.candidateIds.filter(id => {
            const driver = registry.get(id);
            return driver && driver.status === "available";
        }).length;

        return {
            candidateDrivers: search.candidateIds.length,
            exactDistanceChecks,
            occupiedCellsTraversed: h3Index.cellToDrivers.size,
            h3DiskCells: search.cellCount
        };
    });

    return measurements.reduce((total, item) => ({
        candidateDrivers: total.candidateDrivers + item.candidateDrivers,
        exactDistanceChecks:
            total.exactDistanceChecks + item.exactDistanceChecks,
        occupiedCellsTraversed:
            total.occupiedCellsTraversed + item.occupiedCellsTraversed,
        h3DiskCells: total.h3DiskCells + item.h3DiskCells
    }), {
        candidateDrivers: 0,
        exactDistanceChecks: 0,
        occupiedCellsTraversed: 0,
        h3DiskCells: 0
    });
}

function validateScenario({
    registry,
    h3Index,
    locations,
    fleetSize,
    scenario
}) {
    const results = locations.map(({ name, lat, lng }) => ({
        name,
        result: validateSearchCorrectness({
            registry,
            h3Index,
            lat,
            lng,
            radiusKm: SEARCH_RADIUS_KM
        })
    }));

    const bruteForceCount = results.reduce(
        (total, item) => total + item.result.bruteForceCount,
        0
    );
    const missingCount = results.reduce(
        (total, item) => total + item.result.missingIds.length,
        0
    );
    const recall = bruteForceCount === 0
        ? 1
        : (bruteForceCount - missingCount) / bruteForceCount;
    const failures = results.filter(item => !item.result.correct);

    if (failures.length > 0) {
        const details = failures.map(({ name, result }) =>
            `${name}: recall=${(result.recall * 100).toFixed(2)}%, ` +
            `missingIds=${JSON.stringify(result.missingIds)}, ` +
            `extraIds=${JSON.stringify(result.extraIds)}, ` +
            `distancesMatch=${result.distancesMatch}`
        );

        throw new Error(
            `Correctness failed for fleet size ${fleetSize}, ` +
            `${scenario} scenario:\n${details.join("\n")}`
        );
    }

    return {
        queryCount: locations.length,
        recall,
        missingIds: [],
        extraIds: []
    };
}

function createSearchRun(search, registry, h3Index, locations) {
    let locationIndex = 0;

    return () => {
        const location = locations[locationIndex % locations.length];
        locationIndex++;

        return search(
            registry,
            h3Index,
            location.lat,
            location.lng,
            SEARCH_RADIUS_KM
        );
    };
}

function createBruteRun(registry, locations) {
    let locationIndex = 0;

    return () => {
        const location = locations[locationIndex % locations.length];
        locationIndex++;

        return bruteForceNearby(
            registry,
            location.lat,
            location.lng,
            SEARCH_RADIUS_KM
        );
    };
}

function createResultRow({
    fleetSize,
    scenario,
    method,
    timing,
    recordsScanned,
    exactDistanceChecks,
    candidateDrivers,
    occupiedCellsTraversed,
    h3DiskCells,
    recall
}) {
    return {
        fleetSize,
        scenario,
        method,
        p50Ms: toMs(timing.p50Ns),
        p90Ms: toMs(timing.p90Ns),
        p99Ms: toMs(timing.p99Ns),
        opsPerSecond: Math.round(timing.opsPerSecond),
        recordsScanned,
        exactDistanceChecks: Math.round(exactDistanceChecks),
        h3Candidates: candidateDrivers === null
            ? "-"
            : Number(candidateDrivers.toFixed(1)),
        occupiedCellsTraversed: occupiedCellsTraversed === null
            ? "-"
            : Number(occupiedCellsTraversed.toFixed(1)),
        h3DiskCells: h3DiskCells === null
            ? "-"
            : Number(h3DiskCells.toFixed(1)),
        recall: `${(recall * 100).toFixed(2)}%`
    };
}

function prepareFixtures(variableLocations) {
    const fixtures = [];

    for (const n of FLEET_SIZES) {
        console.log(`\nBuilding fleet and validating queries: ${n} drivers`);

        const fixture = createSearchBenchmarkFixture({
            n,
            seed: FLEET_SEED,
            center: CENTER,
            radiusKm: 10,
            resolution: RESOLUTION
        });

        const fixedCorrectness = validateScenario({
            ...fixture,
            locations: [{ name: "fixed-center", ...CENTER }],
            fleetSize: n,
            scenario: "fixed"
        });

        const variableCorrectness = validateScenario({
            ...fixture,
            locations: variableLocations.map((location, index) => ({
                name: `location-${index + 1}`,
                ...location
            })),
            fleetSize: n,
            scenario: "variable"
        });

        console.log(
            `Fixed: ${fixedCorrectness.queryCount} query, ` +
            `recall ${(fixedCorrectness.recall * 100).toFixed(2)}%, ` +
            `missingIds=${JSON.stringify(fixedCorrectness.missingIds)}, ` +
            `extraIds=${JSON.stringify(fixedCorrectness.extraIds)}`
        );
        console.log(
            `Variable: ${variableCorrectness.queryCount} queries, ` +
            `recall ${(variableCorrectness.recall * 100).toFixed(2)}%, ` +
            `missingIds=${JSON.stringify(variableCorrectness.missingIds)}, ` +
            `extraIds=${JSON.stringify(variableCorrectness.extraIds)}`
        );

        fixtures.push({
            ...fixture,
            n,
            fixedCorrectness,
            variableCorrectness
        });
    }

    return fixtures;
}

function benchmarkScenario(fixture, scenario, locations, correctness) {
    const { registry, h3Index, drivers, n } = fixture;
    const availableDrivers = drivers.filter(
        driver => driver.status === "available"
    ).length;
    const work = summarizeWork(registry, h3Index, locations);
    const divisor = locations.length;
    const warmup = divisor === 1 ? WARMUP : LOCATION_COUNT;

    const bruteTiming = measure(
        createBruteRun(registry, locations),
        warmup,
        ITERATIONS
    );
    const h3Timing = measure(
        createSearchRun(h3Nearby, registry, h3Index, locations),
        warmup,
        ITERATIONS
    );

    return [
        createResultRow({
            fleetSize: n,
            scenario,
            method: "Brute Force",
            timing: bruteTiming,
            recordsScanned: n,
            exactDistanceChecks: availableDrivers,
            candidateDrivers: null,
            occupiedCellsTraversed: null,
            h3DiskCells: null,
            recall: correctness.recall
        }),
        createResultRow({
            fleetSize: n,
            scenario,
            method: "H3",
            timing: h3Timing,
            recordsScanned: "-",
            exactDistanceChecks: work.exactDistanceChecks / divisor,
            candidateDrivers: work.candidateDrivers / divisor,
            occupiedCellsTraversed:
                work.occupiedCellsTraversed / divisor,
            h3DiskCells: work.h3DiskCells / divisor,
            recall: correctness.recall
        })
    ];
}

function main() {
    const variableLocations = createSearchLocations({
        count: LOCATION_COUNT,
        seed: LOCATION_SEED,
        center: CENTER,
        radiusKm: LOCATION_RADIUS_KM
    });
    const fixtures = prepareFixtures(variableLocations);
    const results = [];

    for (const fixture of fixtures) {
        results.push(...benchmarkScenario(
            fixture,
            "Fixed (warm-cache)",
            [CENTER],
            fixture.fixedCorrectness
        ));
        results.push(...benchmarkScenario(
            fixture,
            "Variable (warm-cache, 100 locations)",
            variableLocations,
            fixture.variableCorrectness
        ));
    }

    console.log("\n========== SEARCH BENCHMARK RESULTS ==========");
    console.log(
        "Variable queries rotate through 100 seeded locations; both " +
        "scenarios are warmed before timing."
    );
    console.table(results);
}

if (require.main === module) {
    main();
}
