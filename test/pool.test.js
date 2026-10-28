const test = require('node:test');
const assert = require('node:assert/strict');

const {
    fitsCapacity,
    getDepartureDecision
} = require('../src/pool');

const MINUTE = 60 * 1000;

test('waits while there is room and time remains', () => {
    const result = getDepartureDecision({
        requests: [{ passengers: 2 }],
        capacity: 4,
        firstPassengerAtMs: 0,
        nowMs: 1 * MINUTE,
        maxWaitMs: 3 * MINUTE
    });

    assert.equal(result.action, 'wait');
    assert.equal(result.reason, 'waiting_for_passengers');
    assert.equal(result.remainingWaitMs, 2 * MINUTE);
});

test('departs immediately when the vehicle is full', () => {
    const result = getDepartureDecision({
        requests: [
            { passengers: 2 },
            { passengers: 2 }
        ],
        capacity: 4,
        firstPassengerAtMs: 0,
        nowMs: 1 * MINUTE,
        maxWaitMs: 3 * MINUTE
    });

    assert.equal(result.action, 'depart');
    assert.equal(result.reason, 'capacity_reached');
});

test('departs when the maximum wait expires, even if not full', () => {
    const result = getDepartureDecision({
        requests: [{ passengers: 2 }],
        capacity: 4,
        firstPassengerAtMs: 0,
        nowMs: 3 * MINUTE,
        maxWaitMs: 3 * MINUTE
    });

    assert.equal(result.action, 'depart');
    assert.equal(result.reason, 'maximum_wait_reached');
    assert.equal(result.totalPassengers, 2);
});

test('waits if no passengers have joined', () => {
    const result = getDepartureDecision({
        requests: [],
        capacity: 4,
        firstPassengerAtMs: 0,
        nowMs: 5 * MINUTE,
        maxWaitMs: 3 * MINUTE
    });

    assert.equal(result.action, 'wait');
    assert.equal(result.reason, 'no_passengers');
});

test('rejects a maximum wait shorter than two minutes', () => {
    assert.throws(
        () => getDepartureDecision({
            requests: [{ passengers: 1 }],
            capacity: 4,
            firstPassengerAtMs: 0,
            nowMs: 0,
            maxWaitMs: 1 * MINUTE
        }),
        RangeError
    );
});

test('rejects a maximum wait longer than four minutes', () => {
    assert.throws(
        () => getDepartureDecision({
            requests: [{ passengers: 1 }],
            capacity: 4,
            firstPassengerAtMs: 0,
            nowMs: 0,
            maxWaitMs: 5 * MINUTE
        }),
        RangeError
    );
});

test('rejects groups exceeding vehicle capacity', () => {
    assert.throws(
        () => getDepartureDecision({
            requests: [
                { passengers: 3 },
                { passengers: 2 }
            ],
            capacity: 4,
            firstPassengerAtMs: 0,
            nowMs: 0,
            maxWaitMs: 3 * MINUTE
        }),
        RangeError
    );
});
