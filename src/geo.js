const {EARTH_RADIUS_KM} = require("./config.js")

function assertValidLatLng(lat,lng){
    if(typeof lat!=='number' || !Number.isFinite(lat)){
        throw new RangeError("Latitude must be a finite number")
    }
    if(typeof lng!=='number' || !Number.isFinite(lng)){
        throw new RangeError("Longitude must be a finite number")
    }
    if (lat < -90 || lat > 90) {
        throw new RangeError('Latitude must be between -90 and 90');
    }

    if (lng < -180 || lng > 180) {
        throw new RangeError('Longitude must be between -180 and 180');
    }
}

function haversineKm(lat1,lng1,lat2,lng2){
    //First we will validate the latitute and longitude
    assertValidLatLng(lat1,lng1)
    assertValidLatLng(lat2,lng2)

    const toRadians = (degrees)=> degrees * Math.PI /180 ;

    const phi1 = toRadians(lat1);
    const phi2 = toRadians(lat2);

    const deltaPhi = toRadians(lat2 - lat1);
    const deltaLambda = toRadians(lng2 - lng1);

    const sinLat = Math.sin(deltaPhi / 2);
    const sinLng = Math.sin(deltaLambda / 2);

    let a =
        sinLat * sinLat +
        Math.cos(phi1) * Math.cos(phi2) *
        sinLng * sinLng;

    a = Math.max(0, Math.min(1, a));

    const centralAngle = 2 * Math.asin(Math.sqrt(a));



    return EARTH_RADIUS_KM * centralAngle;

}

//Now bearing which tells the direction in which riders are travelling

function bearingDeg(lat1, lng1, lat2, lng2) {
    assertValidLatLng(lat1, lng1);
    assertValidLatLng(lat2, lng2);

    // Same coordinates: direction is undefined.
    if (lat1 === lat2 && lng1 === lng2) {
        return null;
    }

    const toRadians = (degrees) => degrees * Math.PI / 180;
    const toDegrees = (radians) => radians * 180 / Math.PI;

    const phi1 = toRadians(lat1);
    const phi2 = toRadians(lat2);
    const deltaLambda = toRadians(lng2 - lng1);

    const y = Math.sin(deltaLambda) * Math.cos(phi2);

    const x =
        Math.cos(phi1) * Math.sin(phi2) -
        Math.sin(phi1) * Math.cos(phi2) *
        Math.cos(deltaLambda);

    const angle = toDegrees(Math.atan2(y, x));

    return (angle + 360) % 360;
}

function angleDiff(a, b) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) {
        throw new RangeError('Angles must be finite numbers');
    }

    // Normalize both angles to the range [0, 360).
    const normalizedA = ((a % 360) + 360) % 360;
    const normalizedB = ((b % 360) + 360) % 360;

    const difference = Math.abs(normalizedA - normalizedB);

    // Choose the smaller difference around the circle.
    return Math.min(difference, 360 - difference);
}



// Calculate the coordinates of a certain distance from curr lat&longitute

function destinationPoint(lat, lng, bearing, distanceKm) {
    assertValidLatLng(lat, lng);

    if (!Number.isFinite(bearing)) {
        throw new RangeError('Bearing must be a finite number');
    }

    if (!Number.isFinite(distanceKm) || distanceKm < 0) {
        throw new RangeError('Distance must be a finite non-negative number');
    }


    const toRadians = (degrees) => degrees * Math.PI / 180;
    const toDegrees = (radians) => radians * 180 / Math.PI;

    const angularDistance = distanceKm / EARTH_RADIUS_KM;
    const bearingRad = toRadians(((bearing % 360) + 360) % 360);

    const lat1 = toRadians(lat);
    const lng1 = toRadians(lng);

    const lat2 = Math.asin(
        Math.sin(lat1) * Math.cos(angularDistance) +
        Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearingRad)
    );

    const lng2 = lng1 + Math.atan2(
        Math.sin(bearingRad) * Math.sin(angularDistance) * Math.cos(lat1),
        Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2)
    );

    const resultLat = toDegrees(lat2);
    const resultLng = ((toDegrees(lng2) + 540) % 360) - 180;

    return {
        lat: resultLat,
        lng: resultLng
    };
}


function projectPoint(lat, lng, originLat, originLng) {
    assertValidLatLng(lat, lng);
    assertValidLatLng(originLat, originLng);

    const toRadians = (degrees) => degrees * Math.PI / 180;

    // Keep longitude difference within -180° to 180°.
    const deltaLngDegrees =
        ((lng - originLng + 540) % 360) - 180;

    const deltaLat = toRadians(lat - originLat);
    const deltaLng = toRadians(deltaLngDegrees);
    const originLatRad = toRadians(originLat);

    const x = EARTH_RADIUS_KM * deltaLng * Math.cos(originLatRad);
    const y = EARTH_RADIUS_KM * deltaLat;

    return { x, y };
}


module.exports = {
    assertValidLatLng,
    haversineKm,
    bearingDeg,
    angleDiff,
    destinationPoint,
    projectPoint

}