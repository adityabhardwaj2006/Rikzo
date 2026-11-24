
const test = require("node:test");
const assert = require("node:assert/strict");
const h3 = require("h3-js");

const {
    H3DriverIndex
} = require("../src/h3-driver-index.js");

function makeDriver(overrides = {}) {
    return {
        id: "D001",
        lat: 28.6139,
        lng: 77.2090,
        ...overrides
    };
}

// 1. Creates an index with the requested resolution.
test("creates an H3 index", () => {
    const index = new H3DriverIndex(9);

    assert.equal(index.resolution, 9);
});

// 2. Rejects invalid resolution.
test("rejects invalid H3 resolution", () => {
    assert.throws(
        () => new H3DriverIndex(16),
        RangeError
    );
});

// 3. Converts GPS coordinates into an H3 cell.
test("converts GPS coordinates into an H3 cell", () => {
    const index = new H3DriverIndex(9);

    const cell = index.cellOf(28.6139, 77.2090);

    assert.equal(
        cell,
        h3.latLngToCell(28.6139, 77.2090, 9)
    );
});

// 4. Inserts a driver.
test("inserts a driver into the H3 index", () => {
    const index = new H3DriverIndex(9);

    const driver = makeDriver();

    const cell = index.insert(driver);

    assert.equal(index.driverToCell.get("D001"), cell);

    assert.equal(
        index.cellToDrivers.get(cell).has("D001"),
        true
    );
});

// 5. Multiple drivers can occupy the same cell.
test("supports multiple drivers in one cell", () => {
    const index = new H3DriverIndex(9);

    index.insert(makeDriver({ id: "D001" }));
    index.insert(makeDriver({ id: "D002" }));

    const cell = index.cellOf(28.6139, 77.2090);

    assert.equal(
        index.cellToDrivers.get(cell).size,
        2
    );
});

// 6. Rejects duplicate drivers.
test("rejects duplicate driver IDs", () => {
    const index = new H3DriverIndex(9);

    index.insert(makeDriver());

    assert.throws(
        () => index.insert(makeDriver()),
        /already exists/
    );
});

// 7. Removes a driver.
test("removes a driver from the index", () => {
    const index = new H3DriverIndex(9);

    const cell = index.insert(makeDriver());

    assert.equal(index.remove("D001"), true);
    assert.equal(index.driverToCell.has("D001"), false);
    assert.equal(index.cellToDrivers.has(cell), false);
});

// 8. Removing an unknown driver returns false.
test("returns false when removing an unknown driver", () => {
    const index = new H3DriverIndex(9);

    assert.equal(index.remove("D999"), false);
});

// 9. Moves a driver into another cell.
test("moves a driver to a different H3 cell", () => {
    const index = new H3DriverIndex(9);

    const oldCell = index.insert(makeDriver());

    const moved = index.move(
        "D001",
        19.0760,
        72.8777
    );

    const newCell = index.cellOf(19.0760, 72.8777);

    assert.equal(moved, true);
    assert.notEqual(oldCell, newCell);

    assert.equal(index.cellToDrivers.has(oldCell), false);
    assert.equal(index.cellToDrivers.get(newCell).has("D001"), true);
    assert.equal(index.driverToCell.get("D001"), newCell);
});

// 10. Does no index work when the cell is unchanged.
test("does not move a driver when its H3 cell is unchanged", () => {
    const index = new H3DriverIndex(9);

    const cell = index.insert(makeDriver());

    const moved = index.move(
        "D001",
        28.6139,
        77.2090
    );

    assert.equal(moved, false);
    assert.equal(index.driverToCell.get("D001"), cell);
    assert.equal(index.cellToDrivers.get(cell).size, 1);
});

// 11. Rejects moving an unknown driver.
test("rejects moving an unknown driver", () => {
    const index = new H3DriverIndex(9);

    assert.throws(
        () => index.move("D999", 28.6139, 77.2090),
        /not found/
    );
});

// 12. Deletes an empty cell after removing one driver.
test("deletes a cell when its last driver is removed", () => {
    const index = new H3DriverIndex(9);

    const cell = index.insert(makeDriver());

    index.remove("D001");

    assert.equal(index.cellToDrivers.has(cell), false);
});




test("finds drivers in nearby H3 cells", () => {
    const index = new H3DriverIndex(9);

    index.insert(makeDriver({
        id: "D001",
        lat: 28.6139,
        lng: 77.2090
    }));

    index.insert(makeDriver({
        id: "D002",
        lat: 28.6150,
        lng: 77.2100
    }));

    const result = index.candidateIds(
        28.6139,
        77.2090,
        1
    );

    assert.ok(result.includes("D001"));
    assert.ok(result.includes("D002"));
});

test("returns an empty array when no drivers are indexed", () => {
    const index = new H3DriverIndex(9);

    const result = index.candidateIds(
        28.6139,
        77.2090,
        1
    );

    assert.deepEqual(result, []);
});

test("rejects an invalid candidate search radius", () => {
    const index = new H3DriverIndex(9);

    assert.throws(
        () => index.candidateIds(28.6139, 77.2090, -1),
        RangeError
    );
});

test("rejects invalid passenger coordinates", () => {
    const index = new H3DriverIndex(9);

    assert.throws(
        () => index.candidateIds(100, 77.2090, 1),
        RangeError
    );
});

test("returns sorted unique driver IDs", () => {
    const index = new H3DriverIndex(9);

    index.insert(makeDriver({ id: "D003" }));
    index.insert(makeDriver({ id: "D001" }));
    index.insert(makeDriver({ id: "D002" }));

    const result = index.candidateIds(
        28.6139,
        77.2090,
        1
    );

    assert.deepEqual(result, ["D001", "D002", "D003"]);
});

test("cached cell disks reflect driver movement without duplicate IDs", () => {
    const index = new H3DriverIndex(9);
    const driver = makeDriver();
    index.insert(driver);

    const first = index.candidateSearch(
        driver.lat,
        driver.lng,
        1
    );
    first.cells.pop();

    const cachedSearch = index.candidateSearch(
        driver.lat,
        driver.lng,
        1
    );
    assert.ok(cachedSearch.cells.length > first.cells.length);
    assert.deepEqual(cachedSearch.candidateIds, ["D001"]);

    index.move("D001", 28.7, 77.3);
    assert.deepEqual(
        index.candidateIds(driver.lat, driver.lng, 1),
        []
    );
});
