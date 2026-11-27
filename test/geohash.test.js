const test = require("node:test");
const assert = require("node:assert/strict");

const { decode, encode, neighbours } = require("../src/geohash.js");
const { GeohashSpatialIndex } = require("../src/geohash-index.js");
const { destinationPoint, haversineKm } = require("../src/geo.js");

const RADIUS_TEST_CENTER = { lat: 28.6139, lng: 77.209 };

function addDistantBuckets(index, prefix, count = 1600) {
    const drivers = [];
    for (let driverIndex = 0; driverIndex < count; driverIndex++) {
        const driver = {
            id: `${prefix}-${driverIndex}`,
            lat: -70 + (driverIndex % 100) * 0.1,
            lng: -170 + Math.floor(driverIndex / 100) * 5
        };
        index.insert(driver);
        drivers.push(driver);
    }

    return drivers;
}

test("encodes and decodes the standard geohash example", () => {
    const hash = encode(42.6, -5.6, 5);
    assert.equal(hash, "ezs42");

    const decoded = decode(hash);
    assert.ok(decoded.lat >= decoded.bounds.minLat);
    assert.ok(decoded.lat <= decoded.bounds.maxLat);
    assert.ok(decoded.lng >= decoded.bounds.minLng);
    assert.ok(decoded.lng <= decoded.bounds.maxLng);
    assert.equal(encode(decoded.lat, decoded.lng, 5), hash);
});

test("returns the eight adjacent geohash cells", () => {
    const hash = encode(28.6139, 77.209, 6);
    const adjacent = neighbours(hash);

    assert.equal(adjacent.length, 8);
    assert.equal(new Set(adjacent).size, 8);
    assert.ok(!adjacent.includes(hash));
});

test("neighbor search prevents a false negative across a geohash boundary", () => {
    const queryCell = encode(28.6139, 77.209, 6);
    const { lat, bounds } = decode(queryCell);
    const query = {
        lat,
        lng: bounds.maxLng - 0.00005
    };
    const driver = {
        id: "D-boundary",
        lat,
        lng: bounds.maxLng + 0.00005
    };
    const driverCell = encode(driver.lat, driver.lng, 6);

    assert.notEqual(queryCell, driverCell);
    assert.ok(haversineKm(
        query.lat,
        query.lng,
        driver.lat,
        driver.lng
    ) < 0.05);

    const index = new GeohashSpatialIndex(6);
    index.insert(driver);
    for (let driverIndex = 0; driverIndex < 100; driverIndex++) {
        index.insert({
            id: `far-${driverIndex}`,
            lat: 20 + driverIndex % 10,
            lng: 20 + Math.floor(driverIndex / 10)
        });
    }

    const centralCellOnly = index.bucketToIds.get(queryCell) ?? new Set();
    assert.equal(centralCellOnly.has(driver.id), false);
    assert.ok(neighbours(queryCell).includes(driverCell));
    assert.ok(
        index.candidatesWithin(query.lat, query.lng, 0.05)
            .candidateIds.includes(driver.id)
    );
});

for (const radiusKm of [1, 5, 10]) {
    test(`searches enough geohash cells for ${radiusKm} km`, () => {
        const index = new GeohashSpatialIndex(6);
        const drivers = addDistantBuckets(index, `far-${radiusKm}`);

        for (let bearing = 0; bearing < 360; bearing += 15) {
            const point = destinationPoint(
                RADIUS_TEST_CENTER.lat,
                RADIUS_TEST_CENTER.lng,
                bearing,
                radiusKm * 0.99
            );
            const driver = {
                id: `within-${radiusKm}-${bearing}`,
                ...point
            };
            index.insert(driver);
            drivers.push(driver);
        }

        const result = index.candidatesWithin(
            RADIUS_TEST_CENTER.lat,
            RADIUS_TEST_CENTER.lng,
            radiusKm
        );
        const candidates = new Set(result.candidateIds);
        const exactMatches = drivers.filter(driver =>
            haversineKm(
                RADIUS_TEST_CENTER.lat,
                RADIUS_TEST_CENTER.lng,
                driver.lat,
                driver.lng
            ) <= radiusKm
        );

        assert.equal(exactMatches.length, 24);
        assert.ok(result.regionsVisited > 9);
        assert.ok(result.regionsVisited < index.bucketToIds.size);
        assert.deepEqual(
            exactMatches.filter(driver => !candidates.has(driver.id)),
            []
        );
    });
}

test("matches the Haversine oracle across the antimeridian and near a pole", () => {
    const index = new GeohashSpatialIndex(6);
    const drivers = addDistantBuckets(index, "global-far");
    const cases = [
        {
            query: { lat: 12.3, lng: 179.999 },
            radiusKm: 0.5,
            bearings: [45, 90, 135, 225, 270, 315],
            distanceKm: 0.45
        },
        {
            query: { lat: 89.999, lng: 120 },
            radiusKm: 0.05,
            bearings: [0, 90, 180, 270],
            distanceKm: 0.04
        }
    ];

    for (let scenarioIndex = 0; scenarioIndex < cases.length; scenarioIndex++) {
        const scenario = cases[scenarioIndex];
        for (let pointIndex = 0; pointIndex < scenario.bearings.length; pointIndex++) {
            const point = destinationPoint(
                scenario.query.lat,
                scenario.query.lng,
                scenario.bearings[pointIndex],
                scenario.distanceKm
            );
            const driver = {
                id: `edge-${scenarioIndex}-${pointIndex}`,
                ...point
            };
            index.insert(driver);
            drivers.push(driver);
        }

        const result = index.candidatesWithin(
            scenario.query.lat,
            scenario.query.lng,
            scenario.radiusKm
        );
        const candidates = new Set(result.candidateIds);
        const exactMatches = drivers.filter(driver =>
            haversineKm(
                scenario.query.lat,
                scenario.query.lng,
                driver.lat,
                driver.lng
            ) <= scenario.radiusKm
        );

        assert.ok(exactMatches.length >= scenario.bearings.length);
        assert.deepEqual(
            exactMatches.filter(driver => !candidates.has(driver.id)),
            []
        );
    }
});

test("validates coordinates, precision, and geohash characters", () => {
    assert.throws(() => encode(91, 0), RangeError);
    assert.throws(() => encode(0, 0, 0), RangeError);
    assert.throws(() => decode("not-a-hash"), TypeError);
    assert.throws(() => neighbours(""), TypeError);
});
