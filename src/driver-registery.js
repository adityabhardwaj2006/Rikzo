
const { assertValidLatLng } = require("./geo.js");

// All valid driver statuses.
const VALID_STATUSES = [
    "available",
    "on_trip",
    "offline"
];

// Allowed changes through setStatus().
const ALLOWED_TRANSITIONS = {
    available: ["on_trip", "offline"],
    on_trip: [],
    offline: ["available"]
};

function createDriverRegistry() {

    // Store drivers using their IDs as keys.
    const drivers = new Map();

    // Find a driver or throw an error.
    function requireDriver(id) {
        const driver = drivers.get(id);

        if (!driver) {
            throw new Error(`Driver ${id} not found`);
        }

        return driver;
    }

    // Return a copy so outside code cannot
    // directly modify our stored driver.
    function copyDriver(driver) {
        return { ...driver };
    }

    // 1. Add a driver.
    function add(driver) {
        if (!driver || typeof driver !== "object") {
            throw new TypeError("Invalid driver");
        }

        if (typeof driver.id !== "string" || !driver.id.trim()) {
            throw new TypeError("Invalid driver ID");
        }

        if (drivers.has(driver.id)) {
            throw new Error("Driver already exists");
        }

        assertValidLatLng(driver.lat, driver.lng);

        if (!VALID_STATUSES.includes(driver.status)) {
            throw new Error("Invalid driver status");
        }

        if (!Number.isInteger(driver.capacity) || driver.capacity < 1) {
            throw new RangeError("Invalid driver capacity");
        }

        const storedDriver = copyDriver(driver);
 
        drivers.set(driver.id, storedDriver);

        return copyDriver(storedDriver);
    }

    // 2. Get a driver by ID.
    function get(id) {
        const driver = drivers.get(id);

        return driver ? copyDriver(driver) : undefined;
    }
  
    // 3. Remove a driver.
    function remove(id) {
        return drivers.delete(id);
    }

    // 4. Update driver location.
    function updateLocation(id, lat, lng, heartbeatAt) {
        const driver = requireDriver(id);

        assertValidLatLng(lat, lng);

        if (!Number.isFinite(heartbeatAt) || heartbeatAt < 0) {
            throw new RangeError("Invalid heartbeat timestamp");
        }

        driver.lat = lat;
        driver.lng = lng;
        driver.lastHeartbeatAt = heartbeatAt;

        return copyDriver(driver);
    }

    // 5. Change driver status.
    function setStatus(id, newStatus) {
        const driver = requireDriver(id);

        if (!VALID_STATUSES.includes(newStatus)) {
            throw new Error("Invalid driver status");
        }

        // Repeating the same status is harmless.
        if (driver.status === newStatus) {
            return copyDriver(driver);
        }

        const allowed = ALLOWED_TRANSITIONS[driver.status];

        if (!allowed.includes(newStatus)) {
            throw new Error(
                `Cannot change status from ${driver.status} to ${newStatus}`
            );
        }

        driver.status = newStatus;

        return copyDriver(driver);
    }

    // 6. Complete an ongoing trip.
    function completeTrip(id, completedAt) {
        const driver = requireDriver(id);

        if (driver.status !== "on_trip") {
            throw new Error("Driver is not currently on a trip");
        }

        if (!Number.isFinite(completedAt) || completedAt < 0) {
            throw new RangeError("Invalid completion timestamp");
        }

        driver.status = "available";
        driver.lastTripEndAt = completedAt;

        return copyDriver(driver);
    }

    // 7. Return number of registered drivers.
    function size() {
        return drivers.size;
    }

    // 8. Return all registered drivers.
    function values() {
        return Array.from(drivers.values(), copyDriver);
    }

    return {
        add,
        get,
        remove,
        updateLocation,
        setStatus,
        completeTrip,
        size,
        values
    };
}

module.exports = {
    createDriverRegistry
};
