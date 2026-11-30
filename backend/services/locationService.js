const Driver = require("../models/Driver");
const { assertCoordinates, distanceKm } = require("../utilities/coordinates");

async function updateDriverLocation(driver, lat, lng, now = Date.now(), minimumIntervalMs = 0) {
  const coordinates = assertCoordinates(lat, lng);
  if (!Number.isFinite(now)) throw new TypeError("Invalid location update time");

  const previous = driver.location || {};
  const heartbeatAt = previous.heartbeatAt ? new Date(previous.heartbeatAt) : null;
  if (heartbeatAt) {
    const elapsedMs = now - heartbeatAt.getTime();
    if (elapsedMs < minimumIntervalMs) {
      throw Object.assign(new Error("Location update throttled"), { statusCode: 429 });
    }
    const travelledKm = distanceKm(
      { lat: previous.lat, lng: previous.lng },
      coordinates
    );
    if (elapsedMs <= 0 ? travelledKm > 0 : travelledKm / (elapsedMs / 3_600_000) > 250) {
      throw Object.assign(new Error("Impossible location jump"), { statusCode: 400 });
    }
  }

  const updated = await Driver.findOneAndUpdate(
    {
      _id: driver._id,
      "location.lat": previous.lat ?? null,
      "location.lng": previous.lng ?? null,
      "location.heartbeatAt": heartbeatAt
    },
    { $set: { location: { ...coordinates, heartbeatAt: new Date(now) } } },
    { new: true }
  );
  if (!updated) {
    throw Object.assign(new Error("Driver location changed concurrently; retry the update"), { statusCode: 409 });
  }
  return updated;
}

module.exports = { updateDriverLocation };
