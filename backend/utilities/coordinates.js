const { haversineKm } = require("../../src/geo.js");

function assertCoordinates(lat, lng) {
  if (!Number.isFinite(Number(lat)) || !Number.isFinite(Number(lng))) {
    const error = new Error("Invalid coordinates");
    error.statusCode = 400;
    throw error;
  }
  lat = Number(lat);
  lng = Number(lng);
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    const error = new Error("Invalid coordinates");
    error.statusCode = 400;
    throw error;
  }
  return { lat, lng };
}

function distanceKm(a, b) {
  return haversineKm(a.lat, a.lng, b.lat, b.lng);
}

module.exports = { assertCoordinates, distanceKm };
