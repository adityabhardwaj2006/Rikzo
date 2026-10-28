
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateRequests } = require('../src/synthetic');

const { isValidRequest } = require('../src/eligibility');

const validRequest = {
    id: 'R001',
    pickup: { lat: 28.6219, lng: 77.0878 },
    dropoff: { lat: 28.63, lng: 77.09 },
    requestedAt: 1000,
    passengers: 2
};

test('accepts a valid request', () => {
    assert.equal(isValidRequest(validRequest), true);
});

test('rejects a missing request', () => {
    assert.equal(isValidRequest(null), false);
});

test('rejects an empty request ID', () => {
    assert.equal(
        isValidRequest({ ...validRequest, id: '' }),
        false
    );
});

test('rejects invalid pickup coordinates', () => {
    assert.equal(
        isValidRequest({
            ...validRequest,
            pickup: { lat: 100, lng: 77 }
        }),
        false
    );
});

test('rejects invalid drop-off coordinates', () => {
    assert.equal(
        isValidRequest({
            ...validRequest,
            dropoff: { lat: 28, lng: 200 }
        }),
        false
    );
});

test('rejects a negative request time', () => {
    assert.equal(
        isValidRequest({ ...validRequest, requestedAt: -1 }),
        false
    );
});

test('rejects an invalid passenger count', () => {
    assert.equal(
        isValidRequest({ ...validRequest, passengers: 0 }),
        false
    );
});

test('rejects a fractional passenger count', () => {
    assert.equal(
        isValidRequest({ ...validRequest, passengers: 1.5 }),
        false
    );
});


test('accepts generated synthetic requests', () => {
    const requests = generateRequests({
        count: 100,
        seed: 42,
        anchor: { lat: 28.6219, lng: 77.0878 }
    });

    for (const request of requests) {
        assert.equal(isValidRequest(request), true);
    }
});