const {
    haversineKm,
    projectPoint,
    destinationPoint
} = require('../src/geo');

const CITY_LATITUDE = 28.6; // Approximate Delhi latitude
const LATITUDES = [CITY_LATITUDE, 60];
const DISTANCES_KM = [0.1, 0.5, 1, 2, 5];
const BEARINGS = [0, 45, 90, 135];

function measureProjectionError(latitude, distanceKm) {
    const originLng = 77.2;
    let maxErrorMeters = 0;

    for (const bearing of BEARINGS) {
        // Generate a destination at a known distance.
        const destination = destinationPoint(
            latitude,
            originLng,
            bearing,
            distanceKm
        );

        // Calculate the actual spherical distance.
        const actualDistance = haversineKm(
            latitude,
            originLng,
            destination.lat,
            destination.lng
        );

        // Convert both points to local x/y coordinates.
        const originXY = projectPoint(
            latitude,
            originLng,
            latitude,
            originLng
        );

        const destinationXY = projectPoint(
            destination.lat,
            destination.lng,
            latitude,
            originLng
        );

        // Calculate straight-line distance in projected coordinates.
        const dx = destinationXY.x - originXY.x;
        const dy = destinationXY.y - originXY.y;
        const projectedDistance = Math.sqrt(dx * dx + dy * dy);

        // Convert the difference from kilometres to metres.
        const errorMeters = Math.abs(
            projectedDistance - actualDistance
        ) * 1000;

        maxErrorMeters = Math.max(maxErrorMeters, errorMeters);
    }

    return maxErrorMeters;
}

console.log('Maximum projection error by distance and latitude');
console.log('Latitude | Distance (km) | Max error (m)');
console.log('---------|---------------|--------------');

for (const latitude of LATITUDES) {
    for (const distanceKm of DISTANCES_KM) {
        const errorMeters = measureProjectionError(
            latitude,
            distanceKm
        );

        console.log(
            `${latitude.toFixed(1)}°N`.padEnd(9) +
            `| ${distanceKm.toFixed(1).padEnd(14)}` +
            `| ${errorMeters.toFixed(6)}`
        );
    }
}
