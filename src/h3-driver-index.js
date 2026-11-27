
const h3 = require("h3-js");
const { performance } = require("node:perf_hooks");

const {
    assertValidLatLng
} = require("./geo.js");

const MAX_CACHED_GRID_DISK_CELLS = 250_000;

class H3DriverIndex {

    constructor(resolution = 9) {
        if (
            !Number.isInteger(resolution) ||
            resolution < 0 ||
            resolution > 15
        ) {
            throw new RangeError("Invalid H3 resolution");
        }

        this.resolution = resolution;
        this.cellToDrivers = new Map();
        this.driverToCell = new Map();
        this.performanceStats = null;
        this.gridDiskCache = new Map();
        this.cachedGridDiskCellCount = 0;
    }

    // Convert GPS coordinates into an H3 cell.
    cellOf(lat, lng) {
        assertValidLatLng(lat, lng);

        return h3.latLngToCell(
            lat,
            lng,
            this.resolution
        );
    }

    // Insert a driver into the H3 index.
    insert(driver) {
        if (
            !driver ||
            typeof driver !== "object" ||
            typeof driver.id !== "string" ||
            !driver.id.trim()
        ) {
            throw new TypeError("Invalid driver");
        }

        if (this.driverToCell.has(driver.id)) {
            throw new Error("Driver already exists in H3 index");
        }

        const cell = this.cellOf(
            driver.lat,
            driver.lng
        );

        // Create the cell if it doesn't exist.
        if (!this.cellToDrivers.has(cell)) {
            this.cellToDrivers.set(cell, new Set());
        }

        // Add driver ID to the cell.
        this.cellToDrivers.get(cell).add(driver.id);

        // Remember which cell contains this driver.
        this.driverToCell.set(driver.id, cell);

        return cell;
    }

    // Remove a driver from the H3 index.
    remove(id) {
        const oldCell = this.driverToCell.get(id);

        if (oldCell === undefined) {
            return false;
        }

        const drivers = this.cellToDrivers.get(oldCell);

        drivers.delete(id);

        // Delete empty cells.
        if (drivers.size === 0) {
            this.cellToDrivers.delete(oldCell);
        }

        this.driverToCell.delete(id);

        return true;
    }

    // Move a driver to a new GPS location.
    move(id, lat, lng) {
        const stats = this.performanceStats;
        const startedAt = stats ? performance.now() : 0;
        const oldCell = this.driverToCell.get(id);

        if (oldCell === undefined) {
            throw new Error("Driver not found in H3 index");
        }

        const newCell = this.cellOf(lat, lng);

        // Nothing to do if both locations are in the same cell.
        if (oldCell === newCell) {
            if (stats) {
                stats.h3IndexUpdateMs += performance.now() - startedAt;
                stats.h3IndexUpdates++;
            }
            return false;
        }

        // Remove driver from old cell.
        const oldDrivers = this.cellToDrivers.get(oldCell);

        oldDrivers.delete(id);

        // Delete old cell if empty.
        if (oldDrivers.size === 0) {
            this.cellToDrivers.delete(oldCell);
        }

        // Create new cell if necessary.
        if (!this.cellToDrivers.has(newCell)) {
            this.cellToDrivers.set(newCell, new Set());
        }

        // Add driver to new cell.
        this.cellToDrivers.get(newCell).add(id);

        // Update driver-to-cell mapping.
        this.driverToCell.set(id, newCell);

        if (stats) {
            stats.h3IndexUpdateMs += performance.now() - startedAt;
            stats.h3IndexUpdates++;
        }

        return true;
    }

    // Find nearby H3 cells and collect their driver IDs.
    candidateSearch(lat, lng, radiusKm, { includeCells = true } = {}) {
        const stats = this.performanceStats;
        const startedAt = stats ? performance.now() : 0;

        assertValidLatLng(lat, lng);

        if (!Number.isFinite(radiusKm) || radiusKm < 0) {
            throw new RangeError("Invalid search radius");
        }

        // Find the H3 cell containing the search location.
        const originCell = this.cellOf(lat, lng);

        // Get average H3 edge length for this resolution.
        const edgeLengthM = h3.getHexagonEdgeLengthAvg(
            this.resolution,
            "m"
        );

        // Convert radius from kilometres to metres.
        const radiusM = radiusKm * 1000;

        // Estimate the number of H3 rings required.
        const k = Math.ceil(
            radiusM / (1.5 * edgeLengthM)
        ) + 2;

        // Get all surrounding H3 cells.
        const cacheKey = `${originCell}:${k}`;
        let gridDisk = this.gridDiskCache.get(cacheKey);

        if (gridDisk) {
            this.gridDiskCache.delete(cacheKey);
            this.gridDiskCache.set(cacheKey, gridDisk);
            if (stats) {
                stats.h3GridDiskCacheHits++;
            }
        } else {
            const generationStartedAt = stats ? performance.now() : 0;
            const cells = h3.gridDisk(originCell, k);
            const cellSet = new Set(cells);

            if (stats) {
                stats.h3CellGenerationMs += performance.now() - generationStartedAt;
                stats.h3CellsGenerated += cells.length;
                stats.h3GridDiskCacheMisses++;
            }

            gridDisk = { cells, cellSet };
            if (cells.length <= MAX_CACHED_GRID_DISK_CELLS) {
                while (
                    this.cachedGridDiskCellCount + cells.length >
                    MAX_CACHED_GRID_DISK_CELLS
                ) {
                    const oldestKey = this.gridDiskCache.keys().next().value;
                    const oldest = this.gridDiskCache.get(oldestKey);
                    this.gridDiskCache.delete(oldestKey);
                    this.cachedGridDiskCellCount -= oldest.cells.length;
                }

                this.gridDiskCache.set(cacheKey, gridDisk);
                this.cachedGridDiskCellCount += cells.length;
            }
        }

        if (stats) {
            stats.h3CandidateSearches++;
            stats.h3CellsInDisks += gridDisk.cells.length;
        }

        // Collect unique driver IDs.
        const candidates = new Set();
        const traversalStartedAt = stats ? performance.now() : 0;

        for (const [cell, drivers] of this.cellToDrivers) {
            if (stats) {
                stats.h3CellLookups++;
            }

            if (!gridDisk.cellSet.has(cell)) {
                continue;
            }

            for (const driverId of drivers) {
                candidates.add(driverId);
            }
        }

        if (stats) {
            stats.h3CellTraversalMs += performance.now() - traversalStartedAt;
        }

        const sortStartedAt = stats ? performance.now() : 0;
        const candidateIds = Array.from(candidates).sort();

        if (stats) {
            stats.h3CandidateSortMs += performance.now() - sortStartedAt;
            stats.h3CandidateSearchMs += performance.now() - startedAt;
            stats.h3CandidateIds += candidateIds.length;
        }

        return {
            cells: includeCells ? gridDisk.cells.slice() : null,
            cellCount: gridDisk.cells.length,
            candidateIds
        };
    }

    // Backward-compatible method.
    // Existing code can continue using candidateIds().
    candidateIds(lat, lng, radiusKm) {
        return this.candidateSearch(
            lat,
            lng,
            radiusKm,
            { includeCells: false }
        ).candidateIds;
    }

    candidatesWithin(lat, lng, radiusKm) {
        const search = this.candidateSearch(
            lat,
            lng,
            radiusKm,
            { includeCells: false }
        );

        return {
            candidateIds: search.candidateIds,
            regionsVisited: search.cellCount,
            candidatesScanned: search.candidateIds.length
        };
    }
}

module.exports = {
    H3DriverIndex
};
