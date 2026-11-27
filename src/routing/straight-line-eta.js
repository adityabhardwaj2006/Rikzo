const { haversineKm, assertValidLatLng } = require("../geo.js");
const { validateEtaResult } = require("./eta-provider.js");

function createStraightLineEta(options) {
    const assumedSpeedKmh = options && options.assumedSpeedKmh
        ? options.assumedSpeedKmh
        : 20;
    if (!Number.isFinite(assumedSpeedKmh) || assumedSpeedKmh <= 0) {
        throw new TypeError("Invalid assumed speed");
    }

    function estimate(origin, destination) {
        if (!origin || !destination) {
            throw new TypeError("Invalid ETA locations");
        }
        assertValidLatLng(origin.lat, origin.lng);
        assertValidLatLng(destination.lat, destination.lng);
        const distanceKm = haversineKm(origin.lat, origin.lng, destination.lat, destination.lng);
        const travelTimeSec = (distanceKm / assumedSpeedKmh) * 3600;
        return validateEtaResult({
            found: true,
            route: null,
            routeNodeIds: null,
            distanceKm,
            routeDistanceKm: distanceKm,
            travelTimeSec,
            etaSec: Math.ceil(travelTimeSec)
        });
    }

    return {
        assumedSpeedKmh,
        estimate,
        estimateSec(origin, destination) {
            return estimate(origin, destination).etaSec;
        }
    };
}

module.exports = {
    createStraightLineEta,
    StraightLineEta: createStraightLineEta
};
