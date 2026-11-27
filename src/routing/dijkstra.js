const { createMinHeap } = require("./min-heap.js");

function validateRouteInput(graph, sourceId, destinationId) {
    if (!graph || typeof graph.hasNode !== "function") {
        throw new TypeError("Invalid graph");
    }
    if (typeof sourceId !== "string" || sourceId.trim() === "") {
        throw new TypeError("Invalid source node ID");
    }
    if (typeof destinationId !== "string" || destinationId.trim() === "") {
        throw new TypeError("Invalid destination node ID");
    }
    if (!graph.hasNode(sourceId)) {
        throw new Error(`Source node not found: ${sourceId}`);
    }
    if (!graph.hasNode(destinationId)) {
        throw new Error(`Destination node not found: ${destinationId}`);
    }
}

function getObjective(options) {
    if (typeof options === "string") {
        return options;
    }
    return options && options.objective ? options.objective : "time";
}

function edgeCost(edge, objective) {
    if (objective === "distance") {
        return edge.distanceKm;
    }
    if (objective === "time") {
        return (edge.distanceKm / edge.speedKmh) * 3600;
    }
    throw new TypeError("Objective must be 'time' or 'distance'");
}

function noRoute(sourceId, destinationId) {
    return {
        route: [],
        routeNodeIds: [],
        nodeIds: [],
        totalDistanceKm: 0,
        totalTravelTimeSec: 0,
        totalCost: Infinity,
        found: false,
        source: sourceId,
        destination: destinationId
    };
}

function dijkstra(graph, sourceId, destinationId, options) {
    validateRouteInput(graph, sourceId, destinationId);
    const objective = getObjective(options);
    if (objective !== "time" && objective !== "distance") {
        throw new TypeError("Objective must be 'time' or 'distance'");
    }

    if (sourceId === destinationId) {
        const nodeIds = [sourceId];
        return {
            route: nodeIds,
            routeNodeIds: nodeIds,
            nodeIds,
            totalDistanceKm: 0,
            totalTravelTimeSec: 0,
            totalCost: 0,
            found: true,
            source: sourceId,
            destination: destinationId
        };
    }

    const costs = new Map([[sourceId, 0]]);
    const predecessors = new Map();
    const heap = createMinHeap();
    heap.insert(sourceId, 0);

    while (!heap.isEmpty) {
        const entry = heap.extractMin();
        const nodeId = entry.value;
        const knownCost = costs.get(nodeId);

        if (entry.priority !== knownCost) {
            continue;
        }
        if (nodeId === destinationId) {
            break;
        }

        for (const edge of graph.getNeighbors(nodeId)) {
            const cost = edgeCost(edge, objective);
            const nextCost = entry.priority + cost;

            if (!costs.has(edge.to) || nextCost < costs.get(edge.to)) {
                costs.set(edge.to, nextCost);
                predecessors.set(edge.to, { nodeId, edge });
                heap.insert(edge.to, nextCost);
            }
        }
    }

    if (!costs.has(destinationId)) {
        return noRoute(sourceId, destinationId);
    }

    const route = [];
    let cursor = destinationId;
    while (cursor !== undefined) {
        route.push(cursor);
        if (cursor === sourceId) break;
        const predecessor = predecessors.get(cursor);
        cursor = predecessor ? predecessor.nodeId : undefined;
    }
    route.reverse();

    let totalDistanceKm = 0;
    let totalTravelTimeSec = 0;
    for (let i = 0; i < route.length - 1; i++) {
        const edge = predecessors.get(route[i + 1]).edge;
        if (edge) {
            totalDistanceKm += edge.distanceKm;
            totalTravelTimeSec += (edge.distanceKm / edge.speedKmh) * 3600;
        }
    }

    const totalCost = costs.get(destinationId);
    return {
        route,
        routeNodeIds: route,
        nodeIds: route,
        totalDistanceKm,
        totalTravelTimeSec,
        totalCost,
        found: true,
        source: sourceId,
        destination: destinationId
    };
}

module.exports = {
    dijkstra,
    findShortestPath: dijkstra,
    runDijkstra: dijkstra
};
