
const test = require("node:test");
const assert = require("node:assert/strict");

const { createDriverRegistry } = require("../src/driver-registery.js");
const { H3DriverIndex } = require("../src/h3-driver-index.js");

const {
    bruteForceNearby,
    h3Nearby
} = require("../src/candidate-search.js");


function makeDriver(id, lat, lng, status = "available") {
    return {
        id,
        lat,
        lng,
        status,
        capacity: 4,
        headingDeg: 90,
        speedKmh: 20,
        lastHeartbeatAt: 0,
        lastTripEndAt: null
    };
}


function setup(drivers, resolution = 9) {
    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex(resolution);

    for (const driver of drivers) {
        registry.add(driver);
        h3Index.insert(driver);
    }

    return { registry, h3Index };
}


// Compare driver IDs and distances from both search methods.
function assertSameResults(actual, expected) {
    assert.equal(actual.length, expected.length);

    for (let i = 0; i < expected.length; i++) {
        assert.equal(actual[i].id, expected[i].id);

        assert.ok(
            Math.abs(actual[i].distanceKm - expected[i].distanceKm) < 1e-9
        );
    }
}


test("H3 search matches brute-force search", () => {
    const drivers = [
        makeDriver("D001", 28.6139, 77.2090),
        makeDriver("D002", 28.6145, 77.2100),
        makeDriver("D003", 28.6200, 77.2200),
        makeDriver("D004", 28.6100, 77.2000)
    ];

    const { registry, h3Index } = setup(drivers);

    const expected = bruteForceNearby(
        registry, 28.6139, 77.2090, 2
    );

    const actual = h3Nearby(
        registry, h3Index, 28.6139, 77.2090, 2
    );

    assertSameResults(actual, expected);
});


test("excludes drivers outside the requested radius", () => {
    const drivers = [
        makeDriver("D001", 28.6139, 77.2090),
        makeDriver("D002", 28.7000, 77.2090)
    ];

    const { registry, h3Index } = setup(drivers);

    const result = h3Nearby(
        registry, h3Index, 28.6139, 77.2090, 1
    );

    assert.deepEqual(
        result.map(driver => driver.id),
        ["D001"]
    );
});


test("excludes on_trip and offline drivers", () => {
    const drivers = [
        makeDriver("D001", 28.6139, 77.2090, "available"),
        makeDriver("D002", 28.6140, 77.2090, "on_trip"),
        makeDriver("D003", 28.6141, 77.2090, "offline")
    ];

    const { registry, h3Index } = setup(drivers);

    const result = h3Nearby(
        registry, h3Index, 28.6139, 77.2090, 2
    );

    assert.deepEqual(
        result.map(driver => driver.id),
        ["D001"]
    );
});


test("returns drivers sorted by nearest distance first", () => {
    const drivers = [
        makeDriver("D003", 28.6145, 77.2090),
        makeDriver("D001", 28.6140, 77.2090),
        makeDriver("D002", 28.6142, 77.2090)
    ];

    const { registry, h3Index } = setup(drivers);

    const result = h3Nearby(
        registry, h3Index, 28.6139, 77.2090, 2
    );

    assert.deepEqual(
        result.map(driver => driver.id),
        ["D001", "D002", "D003"]
    );
});


test("returns empty array when no drivers exist", () => {
    const { registry, h3Index } = setup([]);

    const result = h3Nearby(
        registry, h3Index, 28.6139, 77.2090, 2
    );

    assert.deepEqual(result, []);
});


test("matches brute force when drivers are near an H3 cell boundary", () => {
    const drivers = [
        makeDriver("D001", 28.6139, 77.2090),
        makeDriver("D002", 28.6140, 77.2100),
        makeDriver("D003", 28.6130, 77.2080)
    ];

    const { registry, h3Index } = setup(drivers);

    const expected = bruteForceNearby(
        registry, 28.6139, 77.2090, 1
    );

    const actual = h3Nearby(
        registry, h3Index, 28.6139, 77.2090, 1
    );

    assertSameResults(actual, expected);
});


test("rejects invalid search radius", () => {
    const { registry, h3Index } = setup([]);

    assert.throws(
        () => h3Nearby(registry, h3Index, 28.6139, 77.2090, -1),
        RangeError
    );

    assert.throws(
        () => h3Nearby(registry, h3Index, 28.6139, 77.2090, NaN),
        RangeError
    );
});



// Reproducible random number generator.
// Same seed always produces the same sequence.
function createRandom(seed = 12345) {
    let state = seed >>> 0;

    return function random() {
        state = (1664525 * state + 1013904223) >>> 0;
        return state / 4294967296;
    };
}


// Generate a random number between min and max.
function randomBetween(random, min, max) {
    return min + random() * (max - min);
}


// Generate synthetic drivers around Delhi.
function generateTestDrivers(count, random) {
    const drivers = [];

    const anchorLat = 28.6139;
    const anchorLng = 77.2090;

    for (let i = 1; i <= count; i++) {
        drivers.push({
            id: `D${String(i).padStart(5, "0")}`,

            // Spread drivers within approximately 5 km.
            lat: anchorLat + randomBetween(random, -5, 5) / 111,
            lng: anchorLng + randomBetween(random, -5, 5) / 98,

            status: random() < 0.8 ? "available" : "on_trip",

            capacity: 4,
            headingDeg: 90,
            speedKmh: 20,
            lastHeartbeatAt: 0,
            lastTripEndAt: null
        });
    }

    return drivers;
}


test("randomized H3 search always matches brute-force search", () => {
    const random = createRandom(12345);

    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex(9);

    // Generate 5,000 drivers.
    const drivers = generateTestDrivers(5000, random);

    // Insert every driver into both systems.
    for (const driver of drivers) {
        registry.add(driver);
        h3Index.insert(driver);
    }

    const anchorLat = 28.6139;
    const anchorLng = 77.2090;

    const radii = [0.25, 0.5, 1, 2, 3];

    // Run 100 different searches.
    for (let i = 0; i < 100; i++) {

        // Generate a random passenger location.
        const passengerLat =
            anchorLat + randomBetween(random, -4, 4) / 111;

        const passengerLng =
            anchorLng + randomBetween(random, -4, 4) / 98;

        // Choose a search radius.
        const radiusKm = radii[
            Math.floor(random() * radii.length)
        ];

        // Search using brute force.
        const expected = bruteForceNearby(
            registry,
            passengerLat,
            passengerLng,
            radiusKm
        );

        // Search using H3.
        const actual = h3Nearby(
            registry,
            h3Index,
            passengerLat,
            passengerLng,
            radiusKm
        );

        // Both methods must return identical results.
        assert.deepEqual(
            actual,
            expected,
            `Mismatch on search ${i + 1}, radius ${radiusKm} km`
        );
    }
});
