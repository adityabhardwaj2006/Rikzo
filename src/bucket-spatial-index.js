const { assertValidLatLng } = require("./geo.js");
const { assertSearch } = require("./spatial-index.js");

class BucketSpatialIndex {
    constructor() {
        this.bucketToIds = new Map();
        this.idToBucket = new Map();
    }

    cellOf() {
        throw new Error("cellOf must be implemented by a spatial index");
    }

    candidateBuckets() {
        throw new Error(
            "candidateBuckets must be implemented by a spatial index"
        );
    }

    insert(driver) {
        if (
            !driver ||
            typeof driver !== "object" ||
            typeof driver.id !== "string" ||
            !driver.id.trim()
        ) {
            throw new TypeError("Invalid driver");
        }
        assertValidLatLng(driver.lat, driver.lng);

        if (this.idToBucket.has(driver.id)) {
            throw new Error("Driver already exists in spatial index");
        }

        const bucket = this.cellOf(driver.lat, driver.lng);
        if (typeof bucket !== "string") {
            throw new TypeError("Invalid spatial bucket");
        }

        if (!this.bucketToIds.has(bucket)) {
            this.bucketToIds.set(bucket, new Set());
        }
        this.bucketToIds.get(bucket).add(driver.id);
        this.idToBucket.set(driver.id, bucket);

        return bucket;
    }

    remove(id) {
        if (typeof id !== "string" || !id.trim()) {
            throw new TypeError("Invalid driver ID");
        }

        const bucket = this.idToBucket.get(id);
        if (bucket === undefined) {
            return false;
        }

        const ids = this.bucketToIds.get(bucket);
        ids.delete(id);
        if (ids.size === 0) {
            this.bucketToIds.delete(bucket);
        }
        this.idToBucket.delete(id);

        return true;
    }

    move(id, lat, lng) {
        if (typeof id !== "string" || !id.trim()) {
            throw new TypeError("Invalid driver ID");
        }
        assertValidLatLng(lat, lng);

        const oldBucket = this.idToBucket.get(id);
        if (oldBucket === undefined) {
            throw new Error("Driver not found in spatial index");
        }

        const newBucket = this.cellOf(lat, lng);
        if (oldBucket === newBucket) {
            return false;
        }

        const oldIds = this.bucketToIds.get(oldBucket);
        oldIds.delete(id);
        if (oldIds.size === 0) {
            this.bucketToIds.delete(oldBucket);
        }

        if (!this.bucketToIds.has(newBucket)) {
            this.bucketToIds.set(newBucket, new Set());
        }
        this.bucketToIds.get(newBucket).add(id);
        this.idToBucket.set(id, newBucket);

        return true;
    }

    candidatesWithin(lat, lng, radiusKm) {
        assertSearch(lat, lng, radiusKm);
        const buckets = this.candidateBuckets(lat, lng, radiusKm);
        if (!Array.isArray(buckets)) {
            throw new TypeError("Invalid candidate buckets");
        }

        const candidateIds = new Set();
        let candidatesScanned = 0;
        for (const bucket of buckets) {
            const ids = this.bucketToIds.get(bucket);
            if (!ids) {
                continue;
            }

            for (const id of ids) {
                candidatesScanned++;
                candidateIds.add(id);
            }
        }

        return {
            candidateIds: Array.from(candidateIds).sort(),
            regionsVisited: buckets.length,
            candidatesScanned
        };
    }
}

module.exports = { BucketSpatialIndex };
