
const test = require('node:test');
const assert = require('node:assert/strict');

const { bestDropOrder } = require('../src/route-order');
const { destinationPoint } = require('../src/geo');

const hub = { lat: 28.6139, lng: 77.2090 };

function makeRider(id, bearing, distanceKm) {
    return {
        id,
        pickup: { ...hub },
        dropoff: destinationPoint(
            hub.lat,
            hub.lng,
            bearing,
            distanceKm
        ),
        passengers: 1
    };
}

test('returns the only possible order for one rider', () => {
    const rider = makeRider('A', 90, 2);

    const result = bestDropOrder(hub, [rider]);

    assert.deepEqual(result, [rider]);
});

test('returns an order containing every rider exactly once', () => {
    const riders = [
        makeRider('A', 45, 2),
        makeRider('B', 60, 2),
        makeRider('C', 75, 2)
    ];

    const result = bestDropOrder(hub, riders);

    assert.ok(Array.isArray(result));
    assert.equal(result.length, riders.length);

    assert.deepEqual(
        new Set(result),
        new Set(riders)
    );
});

test('returns null when no drop-off order satisfies every detour limit', () => {
    const riders = [
        makeRider('A', 90, 10),
        makeRider('B', 270, 10)
    ];

    const result = bestDropOrder(hub, riders);

    assert.equal(result, null);
});

test('returns null for an empty rider list', () => {
    assert.equal(bestDropOrder(hub, []), null);
});

test('rejects more than four riders', () => {
    const riders = [
        makeRider('A', 0, 2),
        makeRider('B', 45, 2),
        makeRider('C', 90, 2),
        makeRider('D', 180, 2),
        makeRider('E', 270, 2)
    ];

    assert.throws(
        () => bestDropOrder(hub, riders),
        RangeError
    );
});

test('rejects invalid rider coordinates', () => {
    const rider = {
        id: 'A',
        pickup: { lat: 200, lng: 77 },
        dropoff: { ...hub }
    };

    assert.throws(
        () => bestDropOrder(hub, [rider]),
        RangeError
    );
});

test('rejects a missing rider list', () => {
    assert.throws(
        () => bestDropOrder(hub, null),
        TypeError
    );
});
