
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


function makeDrivers({
    n,
    seed,
    center,
    radiusKm,
    hotspots = []
}) {
    if (!Number.isInteger(n) || n < 0) {
        throw new RangeError("n must be a non-negative integer");
    }

    if (!Number.isInteger(seed)) {
        throw new TypeError("seed must be an integer");
    }

    if (!center || typeof center !== "object") {
        throw new TypeError("center must contain lat and lng");
    }

    assertValidLatLng(center.lat, center.lng);

    if (!Number.isFinite(radiusKm) || radiusKm < 0) {
        throw new RangeError("Invalid radius");
    }

    if (!Array.isArray(hotspots)) {
        throw new TypeError("hotspots must be an array");
    }

    for (const hotspot of hotspots) {
        if (
            !hotspot ||
            !hotspot.center ||
            !Number.isFinite(hotspot.radiusKm) ||
            hotspot.radiusKm < 0 ||
            !Number.isFinite(hotspot.weight) ||
            hotspot.weight <= 0
        ) {
            throw new RangeError("Invalid hotspot");
        }

        assertValidLatLng(
            hotspot.center.lat,
            hotspot.center.lng
        );
    }

    const random = mulberry32(seed);
    const drivers = [];

    const areas = [
        {
            center,
            radiusKm,
            weight: 1
        },
        ...hotspots
    ];

    const totalWeight = areas.reduce(
        (total, area) => total + area.weight,
        0
    );

    for (let i = 0; i < n; i++) {

        // Select a geographical area.
        let choice = random() * totalWeight;
        let selectedArea = areas[0];

        for (const area of areas) {
            choice -= area.weight;

            if (choice < 0) {
                selectedArea = area;
                break;
            }
        }

        // Generate a random location inside the area.
        const bearing = random() * 360;

        const distance = Math.sqrt(random()) *
            selectedArea.radiusKm;

        const location = destinationPoint(
            selectedArea.center.lat,
            selectedArea.center.lng,
            bearing,
            distance
        );

        // Generate initial driver status.
        const statusRoll = int(random, 1, 100);

        let status;

        if (statusRoll <= 10) {
            status = "offline";
        } else if (statusRoll <= 20) {
            status = "on_trip";
        } else {
            status = "available";
        }

        drivers.push({
            id: `D${String(i + 1).padStart(3, "0")}`,
            lat: location.lat,
            lng: location.lng,
            status,
            capacity: 4,
            headingDeg: random() * 360,
            speedKmh: int(random, 15, 35),
            lastHeartbeatAt: 0,
            lastTripEndAt: null
        });
    }

    return drivers;
}


module.exports = {
    generateRequests,
    makeDrivers
};
