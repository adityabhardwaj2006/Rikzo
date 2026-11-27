const { dijkstra } = require("./dijkstra.js");
const { createCoordinateSnapper } = require("./coordinate-snapper.js");
const { validateEtaResult, validateCoordinates } = require("./eta-provider.js");

function createGraphEta(graph, options) {
    if (!graph) {
        throw new TypeError("Invalid graph");
    }

    const snapper = options && options.snapper
        ? options.snapper
        : createCoordinateSnapper(graph, options);

    function estimate(source, destination, estimateOptions) {
        const includeRoute = estimateOptions && estimateOptions.includeRoute === true;
        let sourceId = source;
        let destinationId = destination;
        let sourceSnap = null;
        let destinationSnap = null;

        if (typeof source === "object" && source !== null) {
            validateCoordinates(source);
            sourceSnap = snapper.snap(source);
            if (!sourceSnap.found) {
                return validateEtaResult({
                    found: false,
                    routeExists: false,
                    route: null,
                    routeNodeIds: null,
                    distanceKm: null,
                    routeDistanceKm: null,
                    travelTimeSec: null,
                    etaSec: null,
                    snap: { source: sourceSnap, destination: null }
                });
            }
            sourceId = sourceSnap.nodeId;
        }
        if (typeof destination === "object" && destination !== null) {
            validateCoordinates(destination);
            destinationSnap = snapper.snap(destination);
            if (!destinationSnap.found) {
                return validateEtaResult({
                    found: false,
                    routeExists: false,
                    route: null,
                    routeNodeIds: null,
                    distanceKm: null,
                    routeDistanceKm: null,
                    travelTimeSec: null,
                    etaSec: null,
                    snap: { source: sourceSnap, destination: destinationSnap }
                });
            }
            destinationId = destinationSnap.nodeId;
        }

        const result = dijkstra(graph, sourceId, destinationId, estimateOptions);
        return validateEtaResult({
            found: result.found,
            routeExists: result.found,
            route: includeRoute ? result.route : null,
            routeNodeIds: includeRoute ? result.route : null,
            distanceKm: result.found ? result.totalDistanceKm : null,
            routeDistanceKm: result.found ? result.totalDistanceKm : null,
            travelTimeSec: result.found ? result.totalTravelTimeSec : null,
            etaSec: result.found ? result.totalTravelTimeSec : null,
            totalCost: result.totalCost,
            snap: { source: sourceSnap, destination: destinationSnap }
        });
    }

    return {
        graph,
        estimate,
        estimateSec(sourceId, destinationId, options) {
            const result = estimate(sourceId, destinationId, options);
            return result.found ? result.etaSec : null;
        }
    };
}

module.exports = {
    createGraphEta,
    GraphEta: createGraphEta
};
