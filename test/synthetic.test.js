
const test = require('node:test');
const assert = require('node:assert/strict');
const { haversineKm } = require('../src/geo');

const { generateRequests,makeDrivers} = require('../src/synthetic');

const options = {
    count: 5,
    seed: 42,
    anchor: { lat: 28.6219, lng: 77.0878 }
};

test('generates the requested number of rides', () => {
    const requests = generateRequests(options);

    assert.equal(requests.length, 5);
});

test('same seed produces identical requests', () => {
    const first = generateRequests(options);
    const second = generateRequests(options);

    assert.deepEqual(first, second);
});

test('generates unique request IDs', () => {
    const requests = generateRequests(options);
    const ids = requests.map(request => request.id);

    assert.equal(new Set(ids).size, requests.length);
});

test('generates valid pickup and drop-off coordinates', () => {
    const requests = generateRequests(options);

    for (const request of requests) {
        for (const point of [request.pickup, request.dropoff]) {
            assert.ok(point.lat >= -90 && point.lat <= 90);
            assert.ok(point.lng >= -180 && point.lng <= 180);
        }
    }
});

test('passenger counts are between 1 and 2', () => {
    const requests = generateRequests({
        ...options,
        count: 100
    });

    for (const request of requests) {
        assert.ok(Number.isInteger(request.passengers));
        assert.ok(request.passengers >= 1);
        assert.ok(request.passengers <= 2);
    }
});

test('request times stay within the simulation window', () => {
    const requests = generateRequests({
        ...options,
        startTimeMs: 1000,
        durationMs: 60000
    });

    for (const request of requests) {
        assert.ok(request.requestedAt >= 1000);
        assert.ok(request.requestedAt <= 61000);
    }
});



test('pickups stay within the configured anchor radius', () => {
    const anchor = options.anchor;
    const maxRadiusKm = 1;

    const requests = generateRequests({
        ...options,
        count: 100,
        maxPickupRadiusKm: maxRadiusKm
    });

    for (const request of requests) {
        const distance = haversineKm(
            anchor.lat,
            anchor.lng,
            request.pickup.lat,
            request.pickup.lng
        );

        assert.ok(
            distance <= maxRadiusKm + 1e-9,
            `Pickup exceeded radius: ${distance} km`
        );
    }
});

test('drop-offs respect configured trip distances', () => {
    const minDistanceKm = 1;
    const maxDistanceKm = 5;

    const requests = generateRequests({
        ...options,
        count: 100,
        minTripDistanceKm: minDistanceKm,
        maxTripDistanceKm: maxDistanceKm
    });

    for (const request of requests) {
        const distance = haversineKm(
            request.pickup.lat,
            request.pickup.lng,
            request.dropoff.lat,
            request.dropoff.lng
        );

        assert.ok(
            distance >= minDistanceKm - 1e-9,
            `Trip too short: ${distance} km`
        );

        assert.ok(
            distance <= maxDistanceKm + 1e-9,
            `Trip too long: ${distance} km`
        );
    }
});


//Making the drivers
const drivers = makeDrivers({
    n: 5,
    seed: 42,
    center: {
        lat: 28.6139,
        lng: 77.2090
    },
    radiusKm: 5,
    hotspots: [
        {
            center: {
                lat: 28.6145,
                lng: 77.2100
            },
            radiusKm: 0.5,
            weight: 3
        }
    ]
});

console.log(drivers);