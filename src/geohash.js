const { assertValidLatLng } = require("./geo.js");
const { normalizeLongitude } = require("./spatial-index.js");

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";

function assertPrecision(precision) {
    if (
        !Number.isInteger(precision) ||
        precision < 1 ||
        precision > 12
    ) {
        throw new RangeError("Geohash precision must be between 1 and 12");
    }
}

function encode(lat, lng, precision = 8) {
    assertValidLatLng(lat, lng);
    assertPrecision(precision);

    let latRange = [-90, 90];
    let lngRange = [-180, 180];
    let evenBit = true;
    let bit = 0;
    let character = 0;
    let hash = "";

    while (hash.length < precision) {
        const range = evenBit ? lngRange : latRange;
        const value = evenBit ? lng : lat;
        const midpoint = (range[0] + range[1]) / 2;

        if (value >= midpoint) {
            character |= 1 << (4 - bit);
            range[0] = midpoint;
        } else {
            range[1] = midpoint;
        }

        evenBit = !evenBit;
        if (bit < 4) {
            bit++;
        } else {
            hash += BASE32[character];
            bit = 0;
            character = 0;
        }
    }

    return hash;
}

function decode(hash) {
    if (
        typeof hash !== "string" ||
        hash.length < 1 ||
        hash.length > 12
    ) {
        throw new TypeError("Invalid geohash");
    }

    let latRange = [-90, 90];
    let lngRange = [-180, 180];
    let evenBit = true;

    for (const character of hash.toLowerCase()) {
        const value = BASE32.indexOf(character);
        if (value < 0) {
            throw new TypeError("Invalid geohash");
        }

        for (let mask = 16; mask > 0; mask >>= 1) {
            const range = evenBit ? lngRange : latRange;
            const midpoint = (range[0] + range[1]) / 2;
            if (value & mask) {
                range[0] = midpoint;
            } else {
                range[1] = midpoint;
            }
            evenBit = !evenBit;
        }
    }

    return {
        lat: (latRange[0] + latRange[1]) / 2,
        lng: (lngRange[0] + lngRange[1]) / 2,
        bounds: {
            minLat: latRange[0],
            maxLat: latRange[1],
            minLng: lngRange[0],
            maxLng: lngRange[1]
        }
    };
}

function reflectAcrossPole(lat, lng) {
    let adjustedLat = lat;
    let adjustedLng = lng;

    while (adjustedLat > 90 || adjustedLat < -90) {
        if (adjustedLat > 90) {
            adjustedLat = 180 - adjustedLat;
            adjustedLng += 180;
        } else {
            adjustedLat = -180 - adjustedLat;
            adjustedLng += 180;
        }
    }

    return {
        lat: adjustedLat,
        lng: normalizeLongitude(adjustedLng)
    };
}

function neighbours(hash) {
    const decoded = decode(hash);
    const { bounds } = decoded;
    const latHeight = bounds.maxLat - bounds.minLat;
    const lngWidth = bounds.maxLng - bounds.minLng;
    const offsets = [
        [0, 1],
        [1, 1],
        [1, 0],
        [1, -1],
        [0, -1],
        [-1, -1],
        [-1, 0],
        [-1, 1]
    ];

    return Array.from(new Set(offsets.map(([lngStep, latStep]) => {
        const point = reflectAcrossPole(
            decoded.lat + latStep * latHeight,
            decoded.lng + lngStep * lngWidth
        );
        return encode(point.lat, point.lng, hash.length);
    }).filter(neighbour => neighbour !== hash.toLowerCase())));
}

module.exports = {
    encode,
    decode,
    neighbours
};
