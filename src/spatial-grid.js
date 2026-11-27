const { BucketSpatialIndex } = require("./bucket-spatial-index.js");
const { boundingBoxForRadius, normalizeLongitude } =
    require("./spatial-index.js");

const MAX_GRID_REGIONS_PER_SEARCH = 100_000;

class SpatialGridIndex extends BucketSpatialIndex {
    constructor(cellSizeDegrees = 0.01) {
        super();

        if (
            !Number.isFinite(cellSizeDegrees) ||
            cellSizeDegrees <= 0 ||
            !Number.isInteger(360 / cellSizeDegrees) ||
            !Number.isInteger(180 / cellSizeDegrees)
        ) {
            throw new RangeError(
                "Grid cell size must evenly divide 180 and 360 degrees"
            );
        }

        this.cellSizeDegrees = cellSizeDegrees;
        this.columnCount = 360 / cellSizeDegrees;
        this.rowCount = 180 / cellSizeDegrees;
    }

    cellOf(lat, lng) {
        const normalizedLng = normalizeLongitude(lng);
        const column = Math.min(
            this.columnCount - 1,
            Math.floor((normalizedLng + 180) / this.cellSizeDegrees)
        );
        const row = Math.min(
            this.rowCount - 1,
            Math.floor((lat + 90) / this.cellSizeDegrees)
        );

        return `${row}:${column}`;
    }

    candidateBuckets(lat, lng, radiusKm) {
        const bounds = boundingBoxForRadius(lat, lng, radiusKm);
        const firstRow = Math.max(
            0,
            Math.floor((bounds.minLat + 90) / this.cellSizeDegrees) - 1
        );
        const lastRow = Math.min(
            this.rowCount - 1,
            Math.floor((bounds.maxLat + 90) / this.cellSizeDegrees) + 1
        );
        const columnRanges = bounds.coversAllLongitudes
            ? [[0, this.columnCount - 1]]
            : bounds.longitudeRanges.map(([minLng, maxLng]) => [
                Math.max(
                    0,
                    Math.floor((minLng + 180) / this.cellSizeDegrees) - 1
                ),
                Math.min(
                    this.columnCount - 1,
                    Math.floor((maxLng + 180) / this.cellSizeDegrees) + 1
                )
            ]);
        const estimatedRegions = (lastRow - firstRow + 1) *
            columnRanges.reduce(
                (total, [firstColumn, lastColumn]) =>
                    total + lastColumn - firstColumn + 1,
                0
            );

        if (
            estimatedRegions > MAX_GRID_REGIONS_PER_SEARCH ||
            estimatedRegions > this.bucketToIds.size
        ) {
            return Array.from(this.bucketToIds.keys());
        }

        const buckets = new Set();
        for (let row = firstRow; row <= lastRow; row++) {
            for (const [firstColumn, lastColumn] of columnRanges) {
                for (
                    let column = firstColumn;
                    column <= lastColumn;
                    column++
                ) {
                    buckets.add(`${row}:${column}`);
                }
            }
        }

        return Array.from(buckets);
    }
}

module.exports = { SpatialGridIndex };