const { haversineKm, assertValidLatLng } = require("../geo.js");
const { createCoordinateSnapper } = require("./coordinate-snapper.js");

function nearestPickup(group, driver) {
    if (!Array.isArray(group) || group.length === 0) {
        throw new TypeError("Invalid group");
    }
    let nearest = null;
    for (const request of group) {
        if (!request?.pickup) throw new TypeError("Invalid pickup");
        const distanceKm = haversineKm(
            driver.lat,
            driver.lng,
            request.pickup.lat,
            request.pickup.lng
        );
        if (!nearest || distanceKm < nearest.distanceKm) {
            nearest = { pickup: request.pickup, distanceKm };
        }
    }
    return nearest;
}

function checkGraphDistance({ graph, graphEta, driver, group, maxRoadDistanceKm }) {
    if (!graphEta || typeof graphEta.estimate !== "function") {
        throw new TypeError("GraphEta provider is required");
    }
    if (!Number.isFinite(maxRoadDistanceKm) || maxRoadDistanceKm < 0) {
        throw new TypeError("Invalid maximum road distance");
    }
    assertValidLatLng(driver.lat, driver.lng);
    const nearest = nearestPickup(group, driver);
    const straightAccepted = nearest.distanceKm <= maxRoadDistanceKm;
    const result = graphEta.estimate(
        { lat: driver.lat, lng: driver.lng },
        nearest.pickup,
        { includeRoute: false }
    );
    return classifyDistanceDecision(
        nearest.distanceKm,
        result.found ? result.distanceKm : null,
        maxRoadDistanceKm
    );
}

function classifyDistanceDecision(straightDistanceKm, roadDistanceKm, maxRoadDistanceKm) {
    if (
        !Number.isFinite(straightDistanceKm) ||
        straightDistanceKm < 0 ||
        (roadDistanceKm !== null &&
            (!Number.isFinite(roadDistanceKm) || roadDistanceKm < 0)) ||
        !Number.isFinite(maxRoadDistanceKm) ||
        maxRoadDistanceKm < 0
    ) {
        throw new TypeError("Invalid distance decision values");
    }
    const straightAccepted = straightDistanceKm <= maxRoadDistanceKm;
    if (roadDistanceKm === null) {
        return {
            ok: false,
            reachable: false,
            straightAccepted,
            roadAccepted: false,
            roadDistanceKm: null,
            falseAccept: straightAccepted,
            falseReject: false
        };
    }
    const roadAccepted = roadDistanceKm <= maxRoadDistanceKm;
    return {
        ok: roadAccepted,
        reachable: true,
        straightAccepted,
        roadAccepted,
        roadDistanceKm,
        falseAccept: straightAccepted && !roadAccepted,
        falseReject: !straightAccepted && roadAccepted
    };
}

function summarizeDistanceDecisions(decisions) {
    const counts = decisions.reduce((summary, decision) => {
        summary.checked++;
        if (decision.falseAccept) summary.falseAccepts++;
        if (decision.falseReject) summary.falseRejects++;
        if (!decision.reachable) summary.unreachable++;
        if (decision.straightAccepted === decision.ok) summary.agreements++;
        return summary;
    }, {
        checked: 0,
        falseAccepts: 0,
        falseRejects: 0,
        unreachable: 0,
        agreements: 0
    });

    return {
        ...counts,
        falseAcceptRate: counts.checked
            ? counts.falseAccepts / counts.checked
            : 0,
        falseRejectRate: counts.checked
            ? counts.falseRejects / counts.checked
            : 0,
        agreementRate: counts.checked
            ? counts.agreements / counts.checked
            : 0
    };
}

module.exports = {
    nearestPickup,
    checkGraphDistance,
    summarizeDistanceDecisions,
    classifyDistanceDecision
};
