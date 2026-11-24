const { mulberry32 } = require("./rng.js");

const { generateRequests } = require("./synthetic.js");

function generatePoissonArrivalTimes({
    durationMs,
    arrivalRatePerMinute,
    seed,
    startTimeMs = 0
}) {
    if (
        !Number.isFinite(durationMs) ||
        durationMs < 0 ||
        !Number.isFinite(arrivalRatePerMinute) ||
        arrivalRatePerMinute < 0 ||
        !Number.isFinite(startTimeMs) ||
        !Number.isInteger(seed)
    ) {
        throw new RangeError("Invalid arrival configuration");
    }

    if (arrivalRatePerMinute === 0 || durationMs === 0) {
        return [];
    }

    const random = mulberry32(seed);

    // Convert arrivals per minute into arrivals per millisecond.
    const lambda = arrivalRatePerMinute / 60000;

    const arrivalTimes = [];
    let currentTime = 0;

    while (true) {
        const u = random();

        // Generate the time until the next arrival.
        const gap = -Math.log(1 - u) / lambda;

        currentTime += gap;

        if (currentTime > durationMs) {
            break;
        }

        arrivalTimes.push(startTimeMs + currentTime);
    }

    return arrivalTimes;
}


function generatePoissonRequests({
    durationMs,
    arrivalRatePerMinute,
    seed,
    anchor,
    startTimeMs = 0,
    maxPickupRadiusKm = 1, 
    minTripDistanceKm = 1,
    maxTripDistanceKm = 5
}) {
    const arrivalTimes = generatePoissonArrivalTimes({
        durationMs,
        arrivalRatePerMinute,
        seed,
        startTimeMs
    });

    // No riders arrived.
    if (arrivalTimes.length === 0) {
        return [];
    }

    // Generate pickup, drop-off and passenger details.
    const requests = generateRequests({
        count: arrivalTimes.length,
        seed: seed + 1,
        anchor,
        startTimeMs,
        durationMs,
        maxPickupRadiusKm,
        minTripDistanceKm,
        maxTripDistanceKm
    });

    // Replace uniform timestamps with Poisson arrival times.
    return requests.map((request, index) => ({
        ...request,
        requestedAt: Math.floor(arrivalTimes[index])
    }));
}


module.exports = {
    generatePoissonArrivalTimes,
    generatePoissonRequests
};