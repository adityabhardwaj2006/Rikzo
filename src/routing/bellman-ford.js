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

function getEdges(graph) {
    if (typeof graph.getAllEdges === "function") {
        return graph.getAllEdges();
    }
    const nodes = typeof graph.getAllNodes === "function"
        ? graph.getAllNodes()
        : [];
    return nodes.flatMap(node =>
        graph.getNeighbors(node.id).map(edge => ({ from: node.id, ...edge }))
    );
}

function bellmanFord(graph, sourceId, destinationId, options) {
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
            found: true,
            negativeCycle: false
        };
    }

    const edges = getEdges(graph);
    const nodes = typeof graph.getAllNodes === "function"
        ? graph.getAllNodes().map(node => node.id)
        : Array.from(new Set([
            sourceId,
            destinationId,
            ...edges.flatMap(edge => [edge.from, edge.to])
        ]));

    const cost = new Map([[sourceId, 0]]);
    const predecessor = new Map();

    for (let i = 0; i < nodes.length - 1; i++) {
        let changed = false;
        for (const edge of edges) {
            if (!cost.has(edge.from)) continue;
            const weight = objective === "distance"
                ? edge.distanceKm
                : (edge.distanceKm / edge.speedKmh) * 3600;
            const nextCost = cost.get(edge.from) + weight;
            if (!cost.has(edge.to) || nextCost < cost.get(edge.to)) {
                cost.set(edge.to, nextCost);
                predecessor.set(edge.to, { nodeId: edge.from, edge });
                changed = true;
            }
        }
        if (!changed) break;
    }

    let negativeCycle = false;
    for (const edge of edges) {
        if (!cost.has(edge.from)) continue;
        const weight = objective === "distance"
            ? edge.distanceKm
            : (edge.distanceKm / edge.speedKmh) * 3600;
        if (cost.get(edge.from) + weight < cost.get(edge.to)) {
            negativeCycle = true;
            break;
        }
    }

    if (!cost.has(destinationId)) {
        return {
            route: [],
            routeNodeIds: [],
            nodeIds: [],
            totalDistanceKm: 0,
            totalTravelTimeSec: 0,
            totalCost: Infinity,
            found: false,
            negativeCycle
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
        totalCost: cost.get(destinationId),
        found: true,
        negativeCycle
    };
}

module.exports = {
    bellmanFord,
    findShortestPath: bellmanFord,
    runBellmanFord: bellmanFord
};
