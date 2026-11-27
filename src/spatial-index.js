const { EARTH_RADIUS_KM } = require("./config.js");
const { assertValidLatLng } = require("./geo.js");

/**
 * SpatialIndex methods:
 * insert(driver), remove(id), move(id, lat, lng), and
 * candidatesWithin(lat, lng, radiusKm).
 *
 * candidatesWithin returns a conservative candidate set. Its result has
 * candidateIds, regionsVisited, and candidatesScanned; callers apply exact
 * distance and availability checks.
 */
function assertSpatialIndex(index) {
    if (
        !index ||
        typeof index.insert !== "function" ||
        typeof index.remove !== "function" ||
        typeof index.move !== "function" ||
        typeof index.candidatesWithin !== "function"
    ) {
        throw new TypeError("Invalid spatial index");
    }

    return index;
}

function assertSearch(lat, lng, radiusKm) {
    assertValidLatLng(lat, lng);

    if (!Number.isFinite(radiusKm) || radiusKm < 0) {
        throw new RangeError("Invalid search radius");
    }
}

function normalizeLongitude(lng) {
    return ((lng + 180) % 360 + 360) % 360 - 180;
}

function boundingBoxForRadius(lat, lng, radiusKm) {
    assertSearch(lat, lng, radiusKm);

    const angularRadius = radiusKm / EARTH_RADIUS_KM;
    if (angularRadius >= Math.PI) {
        return {
            minLat: -90,
            maxLat: 90,
            longitudeDelta: 180,
            longitudeRanges: [[-180, 180]],
            coversAllLongitudes: true
        };
    }

    const latitudeDelta = angularRadius * 180 / Math.PI;
    const minLat = Math.max(-90, lat - latitudeDelta);
    const maxLat = Math.min(90, lat + latitudeDelta);
    if (minLat <= -90 || maxLat >= 90) {
        return {
            minLat,
            maxLat,
            longitudeDelta: 180,
            longitudeRanges: [[-180, 180]],
            coversAllLongitudes: true
        };
    }

    const longitudeRatio =
        Math.sin(angularRadius) / Math.cos(lat * Math.PI / 180);
    if (longitudeRatio >= 1) {
        return {
            minLat,
            maxLat,
            longitudeDelta: 180,
            longitudeRanges: [[-180, 180]],
            coversAllLongitudes: true
        };
    }

    const longitudeDelta =
        Math.asin(longitudeRatio) * 180 / Math.PI;
    if (longitudeDelta >= 180) {
        return {
            minLat,
            maxLat,
            longitudeDelta: 180,
            longitudeRanges: [[-180, 180]],
            coversAllLongitudes: true
        };
    }

    const centerLng = normalizeLongitude(lng);
    const west = centerLng - longitudeDelta;
    const east = centerLng + longitudeDelta;
    let longitudeRanges;

    if (west < -180) {
        longitudeRanges = [
            [-180, east],
            [west + 360, 180]
        ];
    } else if (east > 180) {
        longitudeRanges = [
            [-180, east - 360],
            [west, 180]
        ];
    } else {
        longitudeRanges = [[west, east]];
    }

    return {
        minLat,
        maxLat,
        longitudeDelta,
        longitudeRanges,
        coversAllLongitudes: false
    };
}

module.exports = {
    assertSpatialIndex,
    assertSearch,
    boundingBoxForRadius,
    normalizeLongitude
};
