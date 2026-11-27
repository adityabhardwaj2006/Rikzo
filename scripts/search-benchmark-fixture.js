
const { makeDrivers } = require("../src/synthetic.js");
const { createDriverRegistry } = require("../src/driver-registery.js");
const { H3DriverIndex } = require("../src/h3-driver-index.js");
const { mulberry32 } = require("../src/rng.js");
const {
    assertValidLatLng,
    destinationPoint
} = require("../src/geo.js");

function createSearchLocations({
    count,
    seed,
    center,
    radiusKm
}) {
    if (!Number.isInteger(count) || count < 0) {
        throw new RangeError("count must be a non-negative integer");
    }

    if (!Number.isInteger(seed)) {
        throw new TypeError("seed must be an integer");
    }

    if (!center || typeof center !== "object") {
        throw new TypeError("center must contain lat and lng");
    }

    assertValidLatLng(center.lat, center.lng);

    if (!Number.isFinite(radiusKm) || radiusKm < 0) {
        throw new RangeError("Invalid radius");
    }

    const random = mulberry32(seed);
    const locations = [];

    for (let i = 0; i < count; i++) {
        locations.push(destinationPoint(
            center.lat,
            center.lng,
            random() * 360,
            Math.sqrt(random()) * radiusKm
        ));
    }

    return locations;
}

function createSearchBenchmarkFixture({
    n,
    seed,
    center,
    radiusKm,
    hotspots = [],
    resolution = 9
}) {
    // Generate one deterministic fleet.
    const drivers = makeDrivers({
        n,
        seed,
        center,
        radiusKm,
        hotspots
    });

    // Build the two search structures from that same fleet.
    const registry = createDriverRegistry();
    const h3Index = new H3DriverIndex(resolution);

    for (const driver of drivers) {
        registry.add(driver);
        h3Index.insert(driver);
    }

    return {
        drivers,
        registry,
        h3Index
    };
}

module.exports = {
    createSearchLocations,
    createSearchBenchmarkFixture
};
