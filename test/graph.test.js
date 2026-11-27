
const test = require("node:test");
const assert = require("node:assert/strict");

const { createGraph } = require("../src/routing/graph.js");

function createSampleGraph() {
    const graph = createGraph();

    graph.addNode({
        id: "A",
        lat: 28.6139,
        lng: 77.2090
    });

    graph.addNode({
        id: "B",
        lat: 28.6200,
        lng: 77.2150
    });

    graph.addNode({
        id: "C",
        lat: 28.6250,
        lng: 77.2200
    });

    return graph;
}

// 1. Add and retrieve a node
test("adds a node and retrieves it", () => {
    const graph = createGraph();

    const node = {
        id: "A",
        lat: 28.6139,
        lng: 77.2090
    };

    graph.addNode(node);

    assert.equal(graph.hasNode("A"), true);
    assert.deepEqual(graph.getNode("A"), node);
    assert.equal(graph.nodeCount, 1);
    assert.equal(graph.edgeCount, 0);
});

// 2. Reject duplicate node IDs
test("rejects duplicate node IDs", () => {
    const graph = createGraph();

    graph.addNode({
        id: "A",
        lat: 28.6139,
        lng: 77.2090
    });

    assert.throws(() => {
        graph.addNode({
            id: "A",
            lat: 28.6200,
            lng: 77.2150
        });
    }, /Node already exists/);

    assert.equal(graph.nodeCount, 1);
});

// 3. Reject invalid coordinates
test("rejects invalid node coordinates", () => {
    const graph = createGraph();

    assert.throws(() => {
        graph.addNode({
            id: "A",
            lat: 91,
            lng: 77
        });
    }, /Invalid latitude/);

    assert.throws(() => {
        graph.addNode({
            id: "B",
            lat: 28,
            lng: 181
        });
    }, /Invalid longitude/);

    assert.throws(() => {
        graph.addNode({
            id: "C",
            lat: NaN,
            lng: 77
        });
    }, /Invalid latitude/);

    assert.equal(graph.nodeCount, 0);
});

// 4. Add a directed edge
test("adds a directed edge", () => {
    const graph = createSampleGraph();

    graph.addDirectedEdge("A", {
        to: "B",
        distanceKm: 2,
        speedKmh: 30,
        roadType: "residential",
        roadId: "R101"
    });

    assert.deepEqual(graph.getNeighbors("A"), [
        {
            to: "B",
            distanceKm: 2,
            speedKmh: 30,
            roadType: "residential",
            roadId: "R101"
        }
    ]);

    assert.deepEqual(graph.getNeighbors("B"), []);
    assert.equal(graph.edgeCount, 1);
});

// 5. Reject edge with missing endpoints
test("rejects edges with missing source or destination nodes", () => {
    const graph = createSampleGraph();

    assert.throws(() => {
        graph.addDirectedEdge("X", {
            to: "B",
            distanceKm: 2,
            speedKmh: 30
        });
    }, /Source node not found/);

    assert.throws(() => {
        graph.addDirectedEdge("A", {
            to: "X",
            distanceKm: 2,
            speedKmh: 30
        });
    }, /Destination node not found/);

    assert.equal(graph.edgeCount, 0);
});

// 6. Reject invalid edge properties
test("rejects invalid distance and speed", () => {
    const graph = createSampleGraph();

    assert.throws(() => {
        graph.addDirectedEdge("A", {
            to: "B",
            distanceKm: 0,
            speedKmh: 30
        });
    }, /Invalid edge distance/);

    assert.throws(() => {
        graph.addDirectedEdge("A", {
            to: "B",
            distanceKm: 2,
            speedKmh: 0
        });
    }, /Invalid edge speed/);

    assert.throws(() => {
        graph.addDirectedEdge("A", {
            to: "B",
            distanceKm: Infinity,
            speedKmh: 30
        });
    }, /Invalid edge distance/);

    assert.equal(graph.edgeCount, 0);
});

// 7. Add a bidirectional road
test("adds a bidirectional road as two directed edges", () => {
    const graph = createSampleGraph();

    graph.addBidirectionalRoad("A", "B", {
        distanceKm: 2,
        speedKmh: 30,
        roadType: "primary",
        roadId: "R201"
    });

    assert.equal(graph.edgeCount, 2);

    assert.deepEqual(graph.getNeighbors("A"), [
        {
            to: "B",
            distanceKm: 2,
            speedKmh: 30,
            roadType: "primary",
            roadId: "R201"
        }
    ]);

    assert.deepEqual(graph.getNeighbors("B"), [
        {
            to: "A",
            distanceKm: 2,
            speedKmh: 30,
            roadType: "primary",
            roadId: "R201"
        }
    ]);
});

// 8. Support different speeds in opposite directions
test("supports different speeds in opposite directions", () => {
    const graph = createSampleGraph();

    graph.addDirectedEdge("A", {
        to: "B",
        distanceKm: 2,
        speedKmh: 30
    });

    graph.addDirectedEdge("B", {
        to: "A",
        distanceKm: 2,
        speedKmh: 20
    });

    assert.equal(graph.getNeighbors("A")[0].speedKmh, 30);
    assert.equal(graph.getNeighbors("B")[0].speedKmh, 20);
});

// 9. Allow parallel edges
test("allows multiple roads between the same two nodes", () => {
    const graph = createSampleGraph();

    graph.addDirectedEdge("A", {
        to: "B",
        distanceKm: 2,
        speedKmh: 30,
        roadId: "R301"
    });

    graph.addDirectedEdge("A", {
        to: "B",
        distanceKm: 3,
        speedKmh: 50,
        roadId: "R302"
    });

    const neighbors = graph.getNeighbors("A");

    assert.equal(neighbors.length, 2);
    assert.equal(neighbors[0].roadId, "R301");
    assert.equal(neighbors[1].roadId, "R302");
    assert.equal(graph.edgeCount, 2);
});

// 10. Allow disconnected nodes
test("allows disconnected nodes", () => {
    const graph = createSampleGraph();

    assert.equal(graph.hasNode("A"), true);
    assert.equal(graph.hasNode("B"), true);
    assert.equal(graph.hasNode("C"), true);

    assert.deepEqual(graph.getNeighbors("A"), []);
    assert.deepEqual(graph.getNeighbors("B"), []);
    assert.deepEqual(graph.getNeighbors("C"), []);

    assert.equal(graph.nodeCount, 3);
    assert.equal(graph.edgeCount, 0);
});

// 11. Protect internal node data
test("does not expose internal node objects", () => {
    const graph = createSampleGraph();

    const node = graph.getNode("A");
    node.lat = 0;

    assert.equal(graph.getNode("A").lat, 28.6139);
});

// 12. Protect internal edge data
test("does not expose internal adjacency data", () => {
    const graph = createSampleGraph();

    graph.addDirectedEdge("A", {
        to: "B",
        distanceKm: 2,
        speedKmh: 30
    });

    const neighbors = graph.getNeighbors("A");

    neighbors[0].distanceKm = 999;
    neighbors.push({
        to: "C",
        distanceKm: 1,
        speedKmh: 20
    });

    const actualNeighbors = graph.getNeighbors("A");

    assert.equal(actualNeighbors.length, 1);
    assert.equal(actualNeighbors[0].distanceKm, 2);
});

// 13. Reject neighbors lookup for an unknown node
test("throws when requesting neighbors of an unknown node", () => {
    const graph = createSampleGraph();

    assert.throws(() => {
        graph.getNeighbors("UNKNOWN");
    }, /Node not found/);
});

// 14. Bidirectional road validation is atomic
test("does not partially add a bidirectional road when validation fails", () => {
    const graph = createSampleGraph();

    assert.throws(() => {
        graph.addBidirectionalRoad("A", "UNKNOWN", {
            distanceKm: 2,
            speedKmh: 30
        });
    }, /Both road endpoints must exist/);

    assert.equal(graph.edgeCount, 0);
    assert.deepEqual(graph.getNeighbors("A"), []);
    assert.deepEqual(graph.getNeighbors("B"), []);
});
