const test = require("node:test");
const assert = require("node:assert/strict");

const { measure } = require("../src/benchmark.js");

test("measures function executions after warmup", () => {
    let calls = 0;

    const result = measure(
        () => {
            calls++;
        },
        5,
        20
    );

    assert.equal(calls, 25);
    assert.equal(result.warmup, 5);
    assert.equal(result.iterations, 20);
    assert.equal(result.samplesNs.length, 20);
});

test("returns valid latency statistics", () => {
    const result = measure(
        () => {
            let total = 0;

            for (let i = 0; i < 100; i++) {
                total += i;
            }

            return total;
        },
        5,
        50
    );

    assert.ok(result.minNs >= 0);
    assert.ok(result.maxNs >= result.minNs);
    assert.ok(result.meanNs >= 0);

    assert.ok(result.p50Ns >= 0);
    assert.ok(result.p90Ns >= result.p50Ns);
    assert.ok(result.p99Ns >= result.p90Ns);
});

test("calculates positive throughput", () => {
    const result = measure(() => {}, 2, 10);

    assert.ok(result.totalTimeNs > 0);
    assert.ok(result.opsPerSecond > 0);
});

test("supports zero warmup iterations", () => {
    let calls = 0;

    const result = measure(
        () => calls++,
        0,
        5
    );

    assert.equal(calls, 5);
    assert.equal(result.samplesNs.length, 5);
});

test("rejects invalid benchmark arguments", () => {
    assert.throws(
        () => measure(null, 10, 100),
        TypeError
    );

    assert.throws(
        () => measure(() => {}, -1, 100),
        RangeError
    );

    assert.throws(
        () => measure(() => {}, 10, 0),
        RangeError
    );

    assert.throws(
        () => measure(() => {}, 1.5, 100),
        RangeError
    );
});

test("propagates errors thrown by the measured function", () => {
    assert.throws(
        () => measure(() => {
            throw new Error("benchmark failure");
        }, 0, 1),
        /benchmark failure/
    );
});