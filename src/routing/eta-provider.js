const { assertValidLatLng } = require("../geo.js");

function validateEtaProvider(provider) {
    if (!provider || typeof provider.estimate !== "function") {
        throw new TypeError("ETA provider must implement estimate()");
    }
    return provider;
}

function validateEtaResult(result) {
    if (!result || typeof result !== "object") {
        throw new TypeError("ETA provider returned an invalid result");
    }
    if (typeof result.found !== "boolean") {
        throw new TypeError("ETA result must include found");
    }
    if (result.found) {
        if (!Number.isFinite(result.etaSec) || result.etaSec < 0) {
            throw new TypeError("ETA result must contain a valid etaSec");
        }
        if (!Number.isFinite(result.distanceKm) || result.distanceKm < 0) {
            throw new TypeError("ETA result must contain a valid distanceKm");
        }
    } else if (result.etaSec !== null && result.etaSec !== Infinity) {
        throw new TypeError("Unreachable ETA must use null or Infinity");
    }
    return result;
}

function validateCoordinates(location) {
    if (!location || typeof location !== "object") {
        throw new TypeError("Invalid ETA location");
    }
    assertValidLatLng(location.lat, location.lng);
}

module.exports = {
    validateEtaProvider,
    validateEtaResult,
    validateCoordinates
};
