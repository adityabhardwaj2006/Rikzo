
const { assertValidLatLng } = require('./geo');

function isValidRequest(request) {
    if (!request || typeof request !== 'object') {
        return false;
    }

    if (
        typeof request.id !== 'string' ||
        request.id.length === 0
    ) {
        return false;
    }

    if (
        !request.pickup ||
        !request.dropoff
    ) {
        return false;
    }

    try {
        assertValidLatLng(
            request.pickup.lat,
            request.pickup.lng
        );

        assertValidLatLng(
            request.dropoff.lat,
            request.dropoff.lng
        );
    } catch {
        return false;
    }

    if (
        !Number.isInteger(request.requestedAt) ||
        request.requestedAt < 0
    ) {
        return false;
    }

    if (
        !Number.isInteger(request.passengers) ||
        request.passengers < 1
    ) {
        return false;
    }

    return true;
}

module.exports = {
    isValidRequest
};
