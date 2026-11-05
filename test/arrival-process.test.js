const test = require("node:test");
const assert = require("node:assert/strict");

const {
    generatePoissonArrivalTimes,
    generatePoissonRequests
} = require("../src/arrival-process.js");

test("returns no arrivals when arrival rate is zero", () => {
    const result = generatePoissonArrivalTimes({
        durationMs: 60000,
        arrivalRatePerMinute: 0,
        seed: 42
    });

    assert.deepEqual(result, []);
});

test("same seed produces identical arrival times", () => {
    const config = {
        durationMs: 3600000,
        arrivalRatePerMinute: 2,
        seed: 42
    };

    const first = generatePoissonArrivalTimes(config);
    const second = generatePoissonArrivalTimes(config);

    assert.deepEqual(first, second);
});

test("all arrivals stay within the simulation window", () => {
    const result = generatePoissonArrivalTimes({
        durationMs: 60000,
        arrivalRatePerMinute: 5,
        seed: 42
    });

    for (const time of result) {
        assert.ok(time >= 0);
        assert.ok(time <= 60000);
    }
});

test("arrival times are in chronological order", () => {
    const result = generatePoissonArrivalTimes({
        durationMs: 3600000,
        arrivalRatePerMinute: 3,
        seed: 42
    });

    for (let i = 1; i < result.length; i++) {
        assert.ok(result[i] >= result[i - 1]);
    }
});

test("rejects invalid arrival rates", () => {
    assert.throws(() => {
        generatePoissonArrivalTimes({
            durationMs: 60000,
            arrivalRatePerMinute: -2,
            seed: 42
        });
    }, RangeError);
});


test("generates complete requests with Poisson arrival times", () => {
    const requests = generatePoissonRequests({
        durationMs: 3600000,
        arrivalRatePerMinute: 2,
        seed: 42,
        anchor: { lat: 28.6139, lng: 77.2090 }
    });

    assert.ok(requests.length > 0);

    for (const request of requests) {
        assert.ok(request.id);
        assert.ok(request.pickup);
        assert.ok(request.dropoff);
        assert.ok(request.passengers >= 1);
        assert.ok(request.requestedAt >= 0);
        assert.ok(request.requestedAt <= 3600000);
    }
});
test("same seed generates identical Poisson requests", () => {
    const config = {
        durationMs: 3600000,
        arrivalRatePerMinute: 2,
        seed: 42,
        anchor: { lat: 28.6139, lng: 77.2090 }
    };

    const first = generatePoissonRequests(config);
    const second = generatePoissonRequests(config);

    assert.deepEqual(first, second);
});
test("Poisson requests have chronological arrival times", () => {
    const requests = generatePoissonRequests({
        durationMs: 3600000,
        arrivalRatePerMinute: 2,
        seed: 42,
        anchor: { lat: 28.6139, lng: 77.2090 }
    });

    for (let i = 1; i < requests.length; i++) {
        assert.ok(
            requests[i].requestedAt >= requests[i - 1].requestedAt
        );
    }
});
test("generates no requests when arrival rate is zero", () => {
    const requests = generatePoissonRequests({
        durationMs: 3600000,
        arrivalRatePerMinute: 0,
        seed: 42,
        anchor: { lat: 28.6139, lng: 77.2090 }
    });

    assert.deepEqual(requests, []);
});