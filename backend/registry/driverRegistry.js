const { createDriverRegistry } = require("../../src/driver-registery.js");
const { H3DriverIndex } = require("../../src/h3-driver-index.js");
const { assertCoordinates, distanceKm } = require("../utilities/coordinates");

class DriverRegistry {
  constructor() {
    this.engine = createDriverRegistry();
    this.spatialIndex = new H3DriverIndex(9);
  }

  toEngineDriver(driver) {
    const id = String(driver._id ?? driver.id);
    const location = driver.location || driver;
    if (location.lat == null || location.lng == null) return null;
    const status = driver.status === "available"
      ? "available"
      : driver.status === "offline"
        ? "offline"
        : "on_trip";
    return {
      id,
      lat: Number(location.lat),
      lng: Number(location.lng),
      status,
      capacity: driver.capacity,
      headingDeg: Number(driver.headingDeg || 0),
      speedKmh: Number(driver.speedKmh || 25),
      lastHeartbeatAt: location.heartbeatAt
        ? new Date(location.heartbeatAt).getTime()
        : Number(driver.lastHeartbeatAt || 0),
      lastTripEndAt: driver.lastTripEndAt
        ? new Date(driver.lastTripEndAt).getTime()
        : null
    };
  }

  upsert(driver) {
    const id = String(driver._id ?? driver.id);
    this.spatialIndex.remove(id);
    this.engine.remove(id);
    const value = this.toEngineDriver(driver);
    if (!value) return;
    this.engine.add(value);
    this.spatialIndex.insert(value);
  }

  get(id) { return this.engine.get(String(id)); }
  values() { return this.engine.values(); }
  size() { return this.engine.size(); }

  updateLocation(id, lat, lng, heartbeatAt = Date.now()) {
    assertCoordinates(lat, lng);
    const previous = this.engine.get(String(id));
    if (!previous) throw Object.assign(new Error("Driver not registered"), { statusCode: 404 });
    const elapsedSec = Math.max((heartbeatAt - previous.lastHeartbeatAt) / 1000, 0);
    if (elapsedSec > 0 && distanceKm(previous, { lat, lng }) / (elapsedSec / 3600) > 250) {
      throw Object.assign(new Error("Impossible location jump"), { statusCode: 400 });
    }
    const updated = this.engine.updateLocation(String(id), lat, lng, heartbeatAt);
    this.spatialIndex.move(String(id), lat, lng);
    return updated;
  }

  setStatus(id, status) {
    return this.engine.setStatus(String(id), status);
  }

  remove(id) {
    this.spatialIndex.remove(String(id));
    return this.engine.remove(String(id));
  }

  clear() {
    this.engine = createDriverRegistry();
    this.spatialIndex = new H3DriverIndex(9);
  }
}

module.exports = { DriverRegistry };
