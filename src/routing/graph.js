
function createGraph() {
    const nodes = new Map();
    const adjacency = new Map();
    let maximumEdgeSpeedKmh = 0;

    function validateNode(node) {
        if (!node || typeof node !== "object") {
            throw new Error("Node must be an object");
        }

        const { id, lat, lng } = node;

        if (typeof id !== "string" || id.trim() === "") {
            throw new Error("Node ID must be a non-empty string");
        }

        if (
            !Number.isFinite(lat) ||
            lat < -90 ||
            lat > 90
        ) {
            throw new Error("Invalid latitude");
        }

        if (
            !Number.isFinite(lng) ||
            lng < -180 ||
            lng > 180
        ) {
            throw new Error("Invalid longitude");
        }
    }

    function validateEdge(edge) {
        if (!edge || typeof edge !== "object") {
            throw new Error("Edge must be an object");
        }

        if (
            !Number.isFinite(edge.distanceKm) ||
            edge.distanceKm <= 0
        ) {
            throw new Error("Invalid edge distance");
        }

        if (
            !Number.isFinite(edge.speedKmh) ||
            edge.speedKmh <= 0
        ) {
            throw new Error("Invalid edge speed");
        }
    }

    function addNode(node) {
        validateNode(node);

        if (nodes.has(node.id)) {
            throw new Error(`Node already exists: ${node.id}`);
        }

        const storedNode = {
            id: node.id,
            lat: node.lat,
            lng: node.lng
        };

        nodes.set(node.id, storedNode);
        adjacency.set(node.id, []);

        return { ...storedNode };
    }

    function addDirectedEdge(from, edge) {
        if (!nodes.has(from)) {
            throw new Error(`Source node not found: ${from}`);
        }

        if (!nodes.has(edge.to)) {
            throw new Error(`Destination node not found: ${edge.to}`);
        }

        validateEdge(edge);

        const storedEdge = {
            to: edge.to,
            distanceKm: edge.distanceKm,
            speedKmh: edge.speedKmh,
            roadType: edge.roadType ?? null,
            roadId: edge.roadId ?? null
        };
        for (const key of [
            "access",
            "vehicle",
            "highway",
            "oneway",
            "maxspeed",
            "maxspeed:forward",
            "maxspeed:backward",
            "bridge",
            "tunnel",
            "layer",
            "motor_vehicle",
            "motorcar",
            "e_rickshaw"
        ]) {
            if (Object.prototype.hasOwnProperty.call(edge, key)) {
                storedEdge[key] = edge[key];
            }
        }

        adjacency.get(from).push(storedEdge);
        maximumEdgeSpeedKmh = Math.max(maximumEdgeSpeedKmh, storedEdge.speedKmh);

        return { ...storedEdge };
    }

    function addBidirectionalRoad(a, b, properties) {
        if (!nodes.has(a) || !nodes.has(b)) {
            throw new Error("Both road endpoints must exist");
        }

        validateEdge(properties);

        // Validate everything before modifying either direction.
        const forward = {
            to: b,
            ...properties
        };

        const backward = {
            to: a,
            ...properties
        };

        addDirectedEdge(a, forward);
        addDirectedEdge(b, backward);
    }

    function getNode(id) {
        const node = nodes.get(id);
        return node ? { ...node } : null;
    }

    function getNeighbors(id) {
        if (!nodes.has(id)) {
            throw new Error(`Node not found: ${id}`);
        }

        return adjacency.get(id).map(edge => ({ ...edge }));
    }

    function hasNode(id) {
        return nodes.has(id);
    }

    function getAllNodes() {
        return Array.from(nodes.values(), node => ({ ...node }));
    }

    function getAllEdges() {
        const edges = [];

        for (const [from, adjacencyEdges] of adjacency) {
            for (const edge of adjacencyEdges) {
                edges.push({
                    from,
                    ...edge
                });
            }
        }

        return edges;
    }

    return {
        addNode,
        addDirectedEdge,
        addBidirectionalRoad,
        getNode,
        getNeighbors,
        hasNode,
        getAllNodes,
        getAllEdges,

        get maximumEdgeSpeedKmh() {
            return maximumEdgeSpeedKmh;
        },

        get nodeCount() {
            return nodes.size;
        },

        get edgeCount() {
            let count = 0;

            for (const edges of adjacency.values()) {
                count += edges.length;
            }

            return count;
        }
    };
}

module.exports = { createGraph };
