
const test = require("node:test");
const assert = require("node:assert/strict");
const { haversineKm } = require("../src/geo.js");

const {
    createSearchLocations,
    createSearchBenchmarkFixture
} = require("../scripts/search-benchmark-fixture.js");

const OPTIONS = {
    n: 100,
    seed: 42,
    center: {
        lat: 28.6139,
        lng: 77.2090
    },
    radiusKm: 10,
    resolution: 9
};

test("creates the requested number of drivers", () => {
    const fixture = createSearchBenchmarkFixture(OPTIONS);

    assert.equal(fixture.drivers.length, 100);
    assert.equal(fixture.registry.size(), 100);
});

test("generates the same fleet for the same seed", () => {
    const first = createSearchBenchmarkFixture(OPTIONS);
    const second = createSearchBenchmarkFixture(OPTIONS);

    assert.deepEqual(first.drivers, second.drivers);
});

test("loads every generated driver into both search structures", () => {
    const { drivers, registry, h3Index } =
        createSearchBenchmarkFixture(OPTIONS);

    assert.equal(registry.size(), drivers.length);
    assert.equal(h3Index.driverToCell.size, drivers.length);

    for (const driver of drivers) {
        assert.ok(registry.get(driver.id));
        assert.ok(h3Index.driverToCell.has(driver.id));
    }
});

test("supports an empty fleet", () => {
    const fixture = createSearchBenchmarkFixture({
        ...OPTIONS,
        n: 0
    });

    assert.equal(fixture.drivers.length, 0);
    assert.equal(fixture.registry.size(), 0);
    assert.equal(fixture.h3Index.driverToCell.size, 0);
});

test("generates reproducible search locations within the requested radius", () => {
    const options = {
        count: 100,
        seed: 20261010,
        center: OPTIONS.center,
        radiusKm: 8
    };

    const first = createSearchLocations(options);
    const second = createSearchLocations(options);

    assert.deepEqual(first, second);
    assert.equal(first.length, options.count);

    for (const location of first) {
        assert.ok(Number.isFinite(location.lat));
        assert.ok(Number.isFinite(location.lng));
        assert.ok(
            haversineKm(
                options.center.lat,
                options.center.lng,
                location.lat,
                location.lng
            ) <= options.radiusKm + 1e-9
        );
    }
});

test("rejects invalid search location generator options", () => {
    assert.throws(
        () => createSearchLocations({
            count: -1,
            seed: 1,
            center: OPTIONS.center,
            radiusKm: 1
        }),
        RangeError
    );

    assert.throws(
        () => createSearchLocations({
            count: 1,
            seed: 1,
            center: OPTIONS.center,
            radiusKm: -1
        }),
        RangeError
    );
});
