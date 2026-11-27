
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    createSearchBenchmarkFixture
} = require("../scripts/search-benchmark-fixture.js");

const {
    validateSearchCorrectness
} = require("../scripts/validate-search-correctness.js");

const OPTIONS = {
    n: 1000,
    seed: 42,
    center: {
        lat: 28.6139,
        lng: 77.2090
    },
    radiusKm: 10,
    resolution: 9
};

test("H3 returns exactly the same results as brute force", () => {
    const fixture = createSearchBenchmarkFixture(OPTIONS);

    const result = validateSearchCorrectness({
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        lat: 28.6139,
        lng: 77.2090,
        radiusKm: 5
    });

    assert.equal(result.correct, true);
    assert.equal(result.recall, 1);
    assert.deepEqual(result.missingIds, []);
    assert.deepEqual(result.extraIds, []);
    assert.equal(result.distancesMatch, true);
});

test("correctly handles a search with no matching drivers", () => {
    const fixture = createSearchBenchmarkFixture({
        ...OPTIONS,
        n: 0
    });

    const result = validateSearchCorrectness({
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        lat: 28.6139,
        lng: 77.2090,
        radiusKm: 5
    });

    assert.equal(result.correct, true);
    assert.equal(result.recall, 1);
    assert.equal(result.bruteForceCount, 0);
    assert.equal(result.h3Count, 0);
});

test("reports missing IDs and reduced recall when H3 omits a result", () => {
    const fixture = createSearchBenchmarkFixture(OPTIONS);
    const driver = fixture.drivers.find(
        candidate => candidate.status === "available"
    );

    assert.ok(driver);
    fixture.h3Index.candidateIds = () => [];

    const result = validateSearchCorrectness({
        registry: fixture.registry,
        h3Index: fixture.h3Index,
        lat: driver.lat,
        lng: driver.lng,
        radiusKm: 2
    });

    assert.equal(result.correct, false);
    assert.equal(result.recall, 0);
    assert.ok(result.missingIds.includes(driver.id));
    assert.equal(result.missingIds.length, result.bruteForceCount);
    assert.deepEqual(result.extraIds, []);
});
