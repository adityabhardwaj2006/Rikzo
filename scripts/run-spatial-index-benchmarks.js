const { performance } = require("node:perf_hooks");
const { makeDrivers } = require("../src/synthetic.js");
const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { GeohashSpatialIndex } = require("../src/geohash-index.js");
const { SpatialGridIndex } = require("../src/spatial-grid.js");
const {
    assertValidLatLng,
    destinationPoint,
    haversineKm
} = require("../src/geo.js");
const { mulberry32 } = require("../src/rng.js");
const { percentile } = require("../src/metrics.js");
const { boundingBoxForRadius } = require("../src/spatial-index.js");

const HUB = { lat: 28.6139, lng: 77.2090 };
const DRIVER_COUNT = 5000;
const QUERY_COUNT = 200;
const SEARCH_RADIUS_KM = 1;
const WARMUP_QUERIES = 25;
const MEASUREMENT_ROUNDS = 5;

const HOTSPOTS = [45, 135, 225, 315].map(bearing => ({
    center: destinationPoint(HUB.lat, HUB.lng, bearing, 5),
    radiusKm: 1.2,
    weight: 6
}));

function createWorkloadLocations(count, seed, areas) {
    const random = mulberry32(seed);
    const totalWeight = areas.reduce(
        (total, area) => total + area.weight,
        0
    );
    const locations = [];

    for (let index = 0; index < count; index++) {
        let selection = random() * totalWeight;
        let area = areas[0];
        for (const candidate of areas) {
            selection -= candidate.weight;
            if (selection < 0) {
                area = candidate;
                break;
            }
        }

        locations.push(destinationPoint(
            area.center.lat,
            area.center.lng,
            random() * 360,
            Math.sqrt(random()) * area.radiusKm
        ));
    }

    return locations;
}

class RBushSpatialIndex {
    constructor(RBush) {
        this.tree = new RBush();
        this.itemsById = new Map();
    }

    insert(driver) {
        if (
            !driver ||
            typeof driver.id !== "string" ||
            !driver.id.trim()
        ) {
            throw new TypeError("Invalid driver");
        }
        assertValidLatLng(driver.lat, driver.lng);
        if (this.itemsById.has(driver.id)) {
            throw new Error("Driver already exists in spatial index");
        }

        const item = {
            minX: driver.lng,
            minY: driver.lat,
            maxX: driver.lng,
            maxY: driver.lat,
            id: driver.id
        };
        this.itemsById.set(driver.id, item);
        this.tree.insert(item);
    }

    remove(id) {
        const item = this.itemsById.get(id);
        if (!item) {
            return false;
        }

        this.tree.remove(item);
        this.itemsById.delete(id);
        return true;
    }

    move(id, lat, lng) {
        const item = this.itemsById.get(id);
        if (!item) {
            throw new Error("Driver not found in spatial index");
        }
        assertValidLatLng(lat, lng);
        if (item.minY === lat && item.minX === lng) {
            return false;
        }

        this.tree.remove(item);
        const updated = {
            minX: lng,
            minY: lat,
            maxX: lng,
            maxY: lat,
            id
        };
        this.itemsById.set(id, updated);
        this.tree.insert(updated);
        return true;
    }

    candidatesWithin(lat, lng, radiusKm) {
        const bounds = boundingBoxForRadius(lat, lng, radiusKm);
        const candidateIds = new Set();
        let candidatesScanned = 0;

        for (const [minLng, maxLng] of bounds.longitudeRanges) {
            const matches = this.tree.search({
                minX: minLng,
                minY: bounds.minLat,
                maxX: maxLng,
                maxY: bounds.maxLat
            });
            candidatesScanned += matches.length;
            for (const item of matches) {
                candidateIds.add(item.id);
            }
        }

        return {
            candidateIds: Array.from(candidateIds).sort(),
            regionsVisited: bounds.longitudeRanges.length,
            candidatesScanned
        };
    }
}

function expectedCandidates(drivers, queries) {
    return queries.map(query => drivers
        .filter(driver =>
            haversineKm(
                query.lat,
                query.lng,
                driver.lat,
                driver.lng
            ) <= SEARCH_RADIUS_KM
        )
        .map(driver => driver.id));
}

function buildIndex(createIndex, drivers) {
    const index = createIndex();
    for (const driver of drivers) {
        index.insert(driver);
    }
    return index;
}

function benchmarkIndex({
    name,
    createIndex,
    drivers,
    queries,
    destinations,
    expectedIds
}) {
    buildIndex(createIndex, drivers);
    const insertRates = [];
    let spatialIndex;
    for (let round = 0; round < MEASUREMENT_ROUNDS; round++) {
        spatialIndex = createIndex();
        const buildStartedAt = performance.now();
        for (const driver of drivers) {
            spatialIndex.insert(driver);
        }
        const buildMs = performance.now() - buildStartedAt;
        insertRates.push(drivers.length / (buildMs / 1000));
    }

    for (let queryIndex = 0; queryIndex < WARMUP_QUERIES; queryIndex++) {
        const query = queries[queryIndex % queries.length];
        spatialIndex.candidatesWithin(
            query.lat,
            query.lng,
            SEARCH_RADIUS_KM
        );
    }

    const latencyMs = [];
    let totalCandidatesScanned = 0;
    let totalExpected = 0;
    let totalFound = 0;
    for (let round = 0; round < MEASUREMENT_ROUNDS; round++) {
        for (let queryIndex = 0; queryIndex < queries.length; queryIndex++) {
            const query = queries[queryIndex];
            const startedAt = performance.now();
            const result = spatialIndex.candidatesWithin(
                query.lat,
                query.lng,
                SEARCH_RADIUS_KM
            );
            latencyMs.push(performance.now() - startedAt);

            if (round === 0) {
                totalCandidatesScanned += result.candidatesScanned;
                const candidateIds = new Set(result.candidateIds);
                for (const id of expectedIds[queryIndex]) {
                    totalExpected++;
                    if (candidateIds.has(id)) {
                        totalFound++;
                    }
                }
            }
        }
    }

    const updateWarmup = buildIndex(createIndex, drivers);
    for (let driverIndex = 0; driverIndex < drivers.length; driverIndex++) {
        const driver = drivers[driverIndex];
        const destination = destinations[driverIndex];
        updateWarmup.move(driver.id, destination.lat, destination.lng);
        updateWarmup.move(driver.id, driver.lat, driver.lng);
    }

    const updateRates = [];
    const movedEntries = [];
    for (let round = 0; round < MEASUREMENT_ROUNDS; round++) {
        const updateIndex = buildIndex(createIndex, drivers);
        const updateStartedAt = performance.now();
        let moved = 0;
        for (let driverIndex = 0; driverIndex < drivers.length; driverIndex++) {
            const driver = drivers[driverIndex];
            const destination = destinations[driverIndex];
            moved += Number(
                updateIndex.move(driver.id, destination.lat, destination.lng)
            );
        }
        const updateMs = performance.now() - updateStartedAt;
        updateRates.push(drivers.length / (updateMs / 1000));
        movedEntries.push(moved);
    }

    return {
        index: name,
        insertThroughputPerSecond: Number(
            percentile(insertRates, 50).toFixed(0)
        ),
        moveUpdatesPerSecond: Number(
            percentile(updateRates, 50).toFixed(0)
        ),
        movedEntriesPerBatch: Number(
            percentile(movedEntries, 50).toFixed(0)
        ),
        queryLatencyMs: {
            p50: Number(percentile(latencyMs, 50).toFixed(4)),
            p90: Number(percentile(latencyMs, 90).toFixed(4))
        },
        averageCandidatesScanned: Number(
            (totalCandidatesScanned / queries.length).toFixed(2)
        ),
        candidateRecallPercent: totalExpected > 0
            ? Number((100 * totalFound / totalExpected).toFixed(4))
            : 100
    };
}

async function main() {
    const { default: RBush } = await import("rbush");
    const workloads = [
        {
            name: "uniform",
            areas: [{ center: HUB, radiusKm: 10, weight: 1 }],
            seed: 4201
        },
        {
            name: "clustered",
            areas: [
                { center: HUB, radiusKm: 10, weight: 1 },
                ...HOTSPOTS
            ],
            seed: 4202
        }
    ];
    const results = [];

    for (const workload of workloads) {
        const drivers = makeDrivers({
            n: DRIVER_COUNT,
            seed: workload.seed,
            center: HUB,
            radiusKm: 10,
            hotspots: workload.name === "clustered" ? HOTSPOTS : []
        });
        const queries = createWorkloadLocations(
            QUERY_COUNT,
            workload.seed + 100,
            workload.areas
        );
        const expectedIds = expectedCandidates(drivers, queries);
        const destinations = drivers.map((driver, index) =>
            destinationPoint(
                driver.lat,
                driver.lng,
                (index * 47) % 360,
                1.5
            )
        );
        const indexFactories = [
            { name: "grid", createIndex: () => new SpatialGridIndex() },
            { name: "geohash", createIndex: () => new GeohashSpatialIndex() },
            { name: "h3", createIndex: () => new H3DriverIndex(9) },
            {
                name: "rbush",
                createIndex: () => new RBushSpatialIndex(RBush)
            }
        ];

        for (const indexFactory of indexFactories) {
            results.push({
                workload: workload.name,
                ...benchmarkIndex({
                    ...indexFactory,
                    drivers,
                    queries,
                    destinations,
                    expectedIds
                })
            });
        }
    }

    console.log(JSON.stringify({
        benchmark: "Phase 5 spatial index comparison",
        driversPerWorkload: DRIVER_COUNT,
        queriesPerWorkload: QUERY_COUNT,
        measurementRounds: MEASUREMENT_ROUNDS,
        measuredQueriesPerIndex: QUERY_COUNT * MEASUREMENT_ROUNDS,
        searchRadiusKm: SEARCH_RADIUS_KM,
        warmupQueries: WARMUP_QUERIES,
        seeds: workloads.map(({ name, seed }) => ({ name, seed })),
        metrics: {
            queryLatencyMs:
                "p50 and p90 per candidatesWithin call; warmup executions excluded",
            insertThroughputPerSecond:
                "median insertions per second across timed batches after one warmup batch",
            moveUpdatesPerSecond:
                "median move calls per second across timed batches after one warmup move batch",
            movedEntriesPerBatch:
                "median number of move calls that changed an indexed region",
            averageCandidatesScanned:
                "candidate IDs evaluated for exact distance checks per query",
            candidateRecallPercent:
                "exact in-radius drivers present in the candidate set"
        },
        results
    }, null, 2));
}

if (require.main === module) {
    main().catch(error => {
        console.error(error);
        process.exitCode = 1;
    });
}

module.exports = { RBushSpatialIndex };
