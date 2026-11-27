const { percentile } = require("./metrics.js");

/**
 * Measures a synchronous function.
 *
 * @param {Function} fn Function to benchmark
 * @param {number} warmup Number of warmup executions
 * @param {number} iterations Number of measured executions
 */
function measure(fn, warmup = 100, iterations = 1000) {
    if (typeof fn !== "function") {
        throw new TypeError("fn must be a function");
    }

    if (!Number.isInteger(warmup) || warmup < 0) {
        throw new RangeError("warmup must be a non-negative integer");
    }

    if (!Number.isInteger(iterations) || iterations < 1) {
        throw new RangeError("iterations must be a positive integer");
    }

    // Warmup: allow the JavaScript engine to optimize the function.
    for (let i = 0; i < warmup; i++) {
        fn();
    }

    const samplesNs = [];

    // Measure the complete batch for throughput.
    const batchStart = process.hrtime.bigint();

    for (let i = 0; i < iterations; i++) {
        const start = process.hrtime.bigint();

        fn();

        const end = process.hrtime.bigint();

        samplesNs.push(Number(end - start));
    }

    const batchEnd = process.hrtime.bigint();
    const totalTimeNs = Number(batchEnd - batchStart);

    const totalSampleNs = samplesNs.reduce(
        (sum, value) => sum + value,
        0
    );

    return {
        warmup,
        iterations,

        // Individual operation latency.
        samplesNs,
        minNs: Math.min(...samplesNs),
        maxNs: Math.max(...samplesNs),
        meanNs: totalSampleNs / iterations,

        p50Ns: percentile(samplesNs, 50),
        p90Ns: percentile(samplesNs, 90),
        p99Ns: percentile(samplesNs, 99),

        // Total batch duration and throughput.
        totalTimeNs,
        opsPerSecond: iterations / (totalTimeNs / 1e9)
    };
}

module.exports = {
    measure
};