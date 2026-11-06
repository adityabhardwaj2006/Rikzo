
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    percentile
} = require("../src/metrics.js");

// 1. Calculates P50.
test("calculates the 50th percentile", () => {
    assert.equal(
        percentile([10, 20, 30, 40, 50], 50),
        30
    );
});

// 2. Calculates P95.
test("calculates the 95th percentile", () => {
    assert.equal(
        percentile([10, 20, 30, 40, 50], 95),
        50
    );
});

// 3. Works with unsorted values.
test("handles unsorted values", () => {
    assert.equal(
        percentile([50, 10, 40, 20, 30], 50),
        30
    );
});

// 4. Handles a single value.
test("handles a single value", () => {
    assert.equal(
        percentile([25], 95),
        25
    );
});

// 5. Empty array returns zero.
test("returns zero for an empty array", () => {
    assert.equal(percentile([], 95), 0);
});

// 6. P0 returns the minimum.
test("returns the minimum for P0", () => {
    assert.equal(
        percentile([30, 10, 20], 0),
        10
    );
});

// 7. P100 returns the maximum.
test("returns the maximum for P100", () => {
    assert.equal(
        percentile([30, 10, 20], 100),
        30
    );
});

// 8. Rejects invalid percentile.
test("rejects percentile outside 0 to 100", () => {
    assert.throws(
        () => percentile([10, 20], 110),
        RangeError
    );
});

// 9. Rejects non-array input.
test("rejects non-array values", () => {
    assert.throws(
        () => percentile(10, 95),
        TypeError
    );
});

// 10. Rejects non-finite values.
test("rejects non-finite values", () => {
    assert.throws(
        () => percentile([10, NaN, 30], 95),
        TypeError
    );
});

// 11. Does not modify the original array.
test("does not modify the original array", () => {
    const values = [30, 10, 20];

    percentile(values, 50);

    assert.deepEqual(values, [30, 10, 20]);
});
