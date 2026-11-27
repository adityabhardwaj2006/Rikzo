const test = require("node:test");
const assert = require("node:assert/strict");
const { haversineKm } = require("../../src/geo.js");

function registerSpatialIndexContractSuite(name, createIndex) {
    test(`${name} returns every point within the requested radius`, async () => {
        const index = await createIndex();
        const drivers = [
            { id: "D1", lat: 0, lng: 0 },
            { id: "D2", lat: 0.001, lng: 0.001 },
            { id: "D3", lat: 0, lng: 0.05 },
            ...Array.from({ length: 100 }, (_, index) => ({
                id: `F${index}`,
                lat: 20 + index % 10,
                lng: 20 + Math.floor(index / 10)
            }))
        ];
        for (const driver of drivers) {
            index.insert(driver);
        }

        const result = index.candidatesWithin(0, 0, 0.5);
        const candidateIds = new Set(result.candidateIds);
        const nearbyIds = drivers
            .filter(driver =>
                haversineKm(0, 0, driver.lat, driver.lng) <= 0.5
            )
            .map(driver => driver.id);

        for (const id of nearbyIds) {
            assert.ok(candidateIds.has(id), `missing candidate ${id}`);
        }
        assert.deepEqual(result.candidateIds, [...result.candidateIds].sort());
        assert.equal(candidateIds.size, result.candidateIds.length);
        assert.ok(result.regionsVisited >= 0);
        assert.equal(result.candidatesScanned, result.candidateIds.length);
        assert.ok(result.candidatesScanned < drivers.length);
    });

    test(`${name} supports insertion, movement, and removal`, async () => {
        const index = await createIndex();
        const driver = { id: "D1", lat: 0, lng: 0 };

        index.insert(driver);
        for (let driverIndex = 0; driverIndex < 100; driverIndex++) {
            index.insert({
                id: `F${driverIndex}`,
                lat: 20 + driverIndex % 10,
                lng: 20 + Math.floor(driverIndex / 10)
            });
        }
        assert.throws(() => index.insert(driver), /already exists/);
        assert.ok(index.candidatesWithin(0, 0, 0).candidateIds.includes("D1"));
        assert.equal(index.move("D1", 0, 1), true);
        assert.equal(index.move("D1", 0, 1), false);
        assert.ok(!index.candidatesWithin(0, 0, 0).candidateIds.includes("D1"));
        assert.ok(index.candidatesWithin(0, 1, 0).candidateIds.includes("D1"));
        assert.equal(index.remove("D1"), true);
        assert.equal(index.remove("D1"), false);
        assert.ok(!index.candidatesWithin(0, 0, 0).candidateIds.includes("D1"));
        assert.ok(!index.candidatesWithin(0, 1, 0).candidateIds.includes("D1"));
        assert.throws(() => index.move("missing", 0, 0), /not found/);
    });

    test(`${name} searches across the antimeridian and near a pole`, async () => {
        const index = await createIndex();
        index.insert({ id: "dateline", lat: 0, lng: 179.999 });
        index.insert({ id: "pole", lat: 89.999, lng: 180 });

        assert.ok(
            index.candidatesWithin(0, -179.999, 0.3)
                .candidateIds.includes("dateline")
        );
        assert.ok(
            index.candidatesWithin(89.999, 0, 0.3)
                .candidateIds.includes("pole")
        );
    });

    test(`${name} rejects invalid coordinates and radii`, async () => {
        const index = await createIndex();
        assert.throws(() => index.candidatesWithin(91, 0, 1), RangeError);
        assert.throws(() => index.candidatesWithin(0, 0, -1), RangeError);
        assert.throws(() => index.candidatesWithin(0, 0, Infinity), RangeError);
        assert.throws(
            () => index.insert({ id: "invalid-latitude", lat: 91, lng: 0 }),
            RangeError
        );
        index.insert({ id: "valid", lat: 0, lng: 0 });
        assert.throws(() => index.move("valid", 0, 181), RangeError);
    });
}

module.exports = { registerSpatialIndexContractSuite };
