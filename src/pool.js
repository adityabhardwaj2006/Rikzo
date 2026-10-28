
function fitsCapacity(requests, capacity) {
    if (!Array.isArray(requests)) {
        throw new TypeError('requests must be an array');
    }

    if (!Number.isInteger(capacity) || capacity < 1) {
        throw new RangeError('capacity must be a positive integer');
    }

    let totalPassengers = 0;

    for (const request of requests) {
        if (
            !request ||
            !Number.isInteger(request.passengers) ||
            request.passengers < 1
        ) {
            throw new TypeError(
                'Each request must have a positive integer passenger count'
            );
        }

        totalPassengers += request.passengers;
    }

    return totalPassengers <= capacity;
}

function getDepartureDecision({
    requests,
    capacity,
    firstPassengerAtMs,
    nowMs,
    maxWaitMs = 4 * 60 * 1000
}) {
    if (!Array.isArray(requests)) {
        throw new TypeError('requests must be an array');
    }

    if (!Number.isInteger(capacity) || capacity < 1) {
        throw new RangeError('capacity must be a positive integer');
    }

    if (
        !Number.isInteger(firstPassengerAtMs) ||
        firstPassengerAtMs < 0 ||
        !Number.isInteger(nowMs) ||
        nowMs < firstPassengerAtMs
    ) {
        throw new RangeError('Invalid simulation timestamps');
    }

    const minWaitMs = 2 * 60 * 1000;
    const maxAllowedWaitMs = 4 * 60 * 1000;

    if (
        !Number.isInteger(maxWaitMs) ||
        maxWaitMs < minWaitMs ||
        maxWaitMs > maxAllowedWaitMs
    ) {
        throw new RangeError(
            'maxWaitMs must be between 2 and 4 minutes'
        );
    }

    let totalPassengers = 0;

    for (const request of requests) {
        if (
            !request ||
            !Number.isInteger(request.passengers) ||
            request.passengers < 1
        ) {
            throw new TypeError(
                'Each request must have a positive integer passenger count'
            );
        }

        totalPassengers += request.passengers;
    }

    if (totalPassengers === 0) {
        return {
            action: 'wait',
            reason: 'no_passengers',
            totalPassengers,
            remainingWaitMs: null
        };
    }

    if (totalPassengers > capacity) {
        throw new RangeError(
            'Passenger count exceeds vehicle capacity'
        );
    }

    if (totalPassengers === capacity) {
        return {
            action: 'depart',
            reason: 'capacity_reached',
            totalPassengers,
            remainingWaitMs: 0
        };
    }

    const deadlineMs = firstPassengerAtMs + maxWaitMs;

    if (nowMs >= deadlineMs) {
        return {
            action: 'depart',
            reason: 'maximum_wait_reached',
            totalPassengers,
            remainingWaitMs: 0
        };
    }

    return {
        action: 'wait',
        reason: 'waiting_for_passengers',
        totalPassengers,
        remainingWaitMs: deadlineMs - nowMs
    };
}

module.exports = {
    fitsCapacity,
    getDepartureDecision
};
