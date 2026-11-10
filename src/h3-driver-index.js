
const h3 = require("h3-js");

const {
    assertValidLatLng
} = require("./geo.js");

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
        const oldCell = this.driverToCell.get(id);

        if (oldCell === undefined) {
            throw new Error("Driver not found in H3 index");
        }

        const newCell = this.cellOf(lat, lng);

        // Nothing to do if both locations are in the same cell.
        if (oldCell === newCell) {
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

        return true;
    }

    // Find nearby H3 cells and collect their driver IDs.
    candidateSearch(lat, lng, radiusKm) {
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
        const cells = h3.gridDisk(originCell, k);

        // Collect unique driver IDs.
        const candidates = new Set();

        for (const cell of cells) {
            const drivers = this.cellToDrivers.get(cell);

            if (!drivers) {
                continue;
            }

            for (const driverId of drivers) {
                candidates.add(driverId);
            }
        }

        return {
            cells,
            candidateIds: Array.from(candidates).sort()
        };
    }

    // Backward-compatible method.
    // Existing code can continue using candidateIds().
    candidateIds(lat, lng, radiusKm) {
        return this.candidateSearch(
            lat,
            lng,
            radiusKm
        ).candidateIds;
    }
}

module.exports = {
    H3DriverIndex
};
