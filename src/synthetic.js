
const { mulberry32, int } = require('./rng');
const { destinationPoint, assertValidLatLng } = require('./geo');

function generateRequests({
    count,
    seed,
    anchor,
    startTimeMs = 0,
    durationMs = 60 * 60 * 1000,
    maxPickupRadiusKm = 1,
    minTripDistanceKm = 1,
    maxTripDistanceKm = 5
}) {
    if (!Number.isInteger(count) || count < 0) {
        throw new RangeError('count must be a non-negative integer');
    }

    if (!Number.isInteger(seed)) {
        throw new TypeError('seed must be an integer');
    }

    if (
        !anchor ||
        typeof anchor !== 'object'
    ) {
        throw new TypeError('anchor must contain lat and lng');
    }

    assertValidLatLng(anchor.lat, anchor.lng);

    if (
        !Number.isFinite(maxPickupRadiusKm) ||
        maxPickupRadiusKm < 0 ||
        !Number.isFinite(minTripDistanceKm) ||
        minTripDistanceKm <= 0 ||
        !Number.isFinite(maxTripDistanceKm) ||
        maxTripDistanceKm < minTripDistanceKm
    ) {
        throw new RangeError('Invalid distance configuration');
    }

    if (
        !Number.isInteger(startTimeMs) ||
        !Number.isInteger(durationMs) ||
        durationMs < 0
    ) {
        throw new RangeError('Invalid simulation time configuration');
    }

    const random = mulberry32(seed);
    const requests = [];

    for (let i = 0; i < count; i++) {
        // Give this rider a pickup somewhere near the anchor.
        const pickupBearing = random() * 360;
        const pickupDistance =
            Math.sqrt(random()) * maxPickupRadiusKm;

        const pickup = destinationPoint(
            anchor.lat,
            anchor.lng,
            pickupBearing,
            pickupDistance
        );

        // Generate a separate destination for this rider.
        const dropoffBearing = random() * 360;
        const tripDistance = minTripDistanceKm +
            random() * (maxTripDistanceKm - minTripDistanceKm);

        const dropoff = destinationPoint(
            pickup.lat,
            pickup.lng,
            dropoffBearing,
            tripDistance
        );

        requests.push({
            id: `R${String(i + 1).padStart(3, '0')}`,
            pickup,
            dropoff,
            requestedAt: startTimeMs +
                int(random, 0, durationMs),
            passengers: int(random, 1, 3)
        });
    }

    return requests;
}

module.exports = {
    generateRequests
};
