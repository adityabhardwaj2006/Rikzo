const { BucketSpatialIndex } = require("./bucket-spatial-index.js");
const { boundingBoxForRadius } = require("./spatial-index.js");
const { decode, encode, neighbours } = require("./geohash.js");

const MAX_GEOHASH_REGIONS_PER_SEARCH = 100_000;

class GeohashSpatialIndex extends BucketSpatialIndex {
    constructor(precision = 6) {
        super();

        if (
            !Number.isInteger(precision) ||
            precision < 1 ||
            precision > 12
        ) {
            throw new RangeError("Invalid geohash precision");
        }

        this.precision = precision;
    }

    cellOf(lat, lng) {
        return encode(lat, lng, this.precision);
    }

    candidateBuckets(lat, lng, radiusKm) {
        const bounds = boundingBoxForRadius(lat, lng, radiusKm);
        if (bounds.coversAllLongitudes) {
            return Array.from(this.bucketToIds.keys());
        }

        const origin = encode(lat, lng, this.precision);
        const { bounds: cellBounds } = decode(origin);
        const latHeight = cellBounds.maxLat - cellBounds.minLat;
        const lngWidth = cellBounds.maxLng - cellBounds.minLng;
        const rows = Math.ceil(Math.max(
            Math.abs(lat - bounds.minLat),
            Math.abs(bounds.maxLat - lat)
        ) / latHeight) + 1;
        const columns = Math.ceil(bounds.longitudeDelta / lngWidth) + 1;
        const rings = Math.max(rows, columns);

        const estimatedRegions = (2 * rings + 1) ** 2;
        if (
            estimatedRegions > MAX_GEOHASH_REGIONS_PER_SEARCH ||
            estimatedRegions > this.bucketToIds.size
        ) {
            return Array.from(this.bucketToIds.keys());
        }

        const visited = new Set([origin]);
        let frontier = [origin];

        for (let ring = 0; ring < rings; ring++) {
            const next = new Set();
            for (const hash of frontier) {
                for (const neighbour of neighbours(hash)) {
                    if (!visited.has(neighbour)) {
                        visited.add(neighbour);
                        next.add(neighbour);
                    }
                }
            }
            frontier = Array.from(next);
            if (frontier.length === 0) {
                break;
            }
        }

        return Array.from(visited);
    }
}

module.exports = { GeohashSpatialIndex };
