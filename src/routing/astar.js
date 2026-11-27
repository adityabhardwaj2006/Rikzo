const { haversineKm } = require("../geo.js");
const { createMinHeap } = require("./min-heap.js");

function validate(graph, sourceId, destinationId) {
    if (!graph || typeof graph.hasNode !== "function") {
        throw new TypeError("Invalid graph");
    }
    if (!graph.hasNode(sourceId)) {
        throw new Error(`Source node not found: ${sourceId}`);
    }
    if (!graph.hasNode(destinationId)) {
        throw new Error(`Destination node not found: ${destinationId}`);
    }
}

function astar(graph, sourceId, destinationId, options) {
    validate(graph, sourceId, destinationId);
    const objective = typeof options === "string"
        ? options
        : (options && options.objective) || "time";
    if (objective !== "time" && objective !== "distance") {
        throw new TypeError("Objective must be 'time' or 'distance'");
    }

    if (sourceId === destinationId) {
        return {
            route: [sourceId],
            routeNodeIds: [sourceId],
            nodeIds: [sourceId],
            totalDistanceKm: 0,
            totalTravelTimeSec: 0,
            totalCost: 0,
            found: true
        };
    }

    let maximumEdgeSpeed = objective === "time"
        ? graph.maximumEdgeSpeedKmh
        : 0;
    if (Number.isFinite(options && options.maximumEdgeSpeed)) {
        maximumEdgeSpeed = Math.max(
            maximumEdgeSpeed,
            options.maximumEdgeSpeed
        );
    }
    if (!Number.isFinite(maximumEdgeSpeed) || maximumEdgeSpeed <= 0) {
        maximumEdgeSpeed = 0;
        if (typeof graph.getAllEdges === "function") {
            for (const edge of graph.getAllEdges()) {
                maximumEdgeSpeed = Math.max(maximumEdgeSpeed, edge.speedKmh);
            }
        }
    }
    const destination = graph.getNode(destinationId);

    function heuristic(nodeId) {
        const node = graph.getNode(nodeId);
        const straightLineKm = haversineKm(
            node.lat,
            node.lng,
            destination.lat,
            destination.lng
        );
        if (objective === "distance") {
            return straightLineKm;
        }
        if (maximumEdgeSpeed <= 0) {
            return 0;
        }
        return (straightLineKm / maximumEdgeSpeed) * 3600;
    }

    const gScore = new Map([[sourceId, 0]]);
    const predecessor = new Map();
    const heap = createMinHeap();
    heap.insert(sourceId, heuristic(sourceId));

    while (!heap.isEmpty) {
        const entry = heap.extractMin();
        const nodeId = entry.value;
        const bestF = gScore.get(nodeId) + heuristic(nodeId);
        if (entry.priority !== bestF) continue;
        if (nodeId === destinationId) break;

        for (const edge of graph.getNeighbors(nodeId)) {
            const weight = objective === "distance"
                ? edge.distanceKm
                : (edge.distanceKm / edge.speedKmh) * 3600;
            const nextCost = gScore.get(nodeId) + weight;
            if (!gScore.has(edge.to) || nextCost < gScore.get(edge.to)) {
                gScore.set(edge.to, nextCost);
                predecessor.set(edge.to, { nodeId, edge });
                heap.insert(edge.to, nextCost + heuristic(edge.to));
            }
        }
    }

    if (!gScore.has(destinationId)) {
        return {
            route: [],
            routeNodeIds: [],
            nodeIds: [],
            totalDistanceKm: 0,
            totalTravelTimeSec: 0,
            totalCost: Infinity,
            found: false
        };
    }

    const route = [];
    let cursor = destinationId;
    while (cursor !== undefined) {
        route.push(cursor);
        if (cursor === sourceId) break;
        const previous = predecessor.get(cursor);
        cursor = previous ? previous.nodeId : undefined;
    }
    route.reverse();

    let distance = 0;
    let travelTime = 0;
    for (let i = 0; i < route.length - 1; i++) {
        const edge = predecessor.get(route[i + 1]).edge;
        if (edge) {
            distance += edge.distanceKm;
            travelTime += (edge.distanceKm / edge.speedKmh) * 3600;
        }
    }

    return {
        route,
        routeNodeIds: route,
        nodeIds: route,
        totalDistanceKm: distance,
        totalTravelTimeSec: travelTime,
        totalCost: gScore.get(destinationId),
        found: true
    };
}

module.exports = {
    astar,
    aStar: astar,
    findShortestPath: astar,
    runAStar: astar
};
