const test = require("node:test");
const assert = require("node:assert/strict");

const { createGraph } = require("../src/routing/graph.js");
const { dijkstra } = require("../src/routing/dijkstra.js");
const { astar } = require("../src/routing/astar.js");
const { bellmanFord } = require("../src/routing/bellman-ford.js");
const { haversineKm } = require("../src/geo.js");

function makeGraph() {
    const graph = createGraph();
    for (const [id, lat, lng] of [
        ["A", 28.6139, 77.2090],
        ["B", 28.6200, 77.2150],
        ["C", 28.6250, 77.2200],
        ["D", 28.6300, 77.2250]
    ]) graph.addNode({ id, lat, lng });
    graph.addDirectedEdge("A", { to: "B", distanceKm: 2, speedKmh: 20 });
    graph.addDirectedEdge("B", { to: "C", distanceKm: 2, speedKmh: 20 });
    graph.addDirectedEdge("A", { to: "C", distanceKm: 5, speedKmh: 50 });
    graph.addDirectedEdge("C", { to: "D", distanceKm: 1, speedKmh: 30 });
    return graph;
}

test("Dijkstra finds fastest directed route and reconstructs distances", () => {
    const graph = makeGraph();
    const result = dijkstra(graph, "A", "D");
    assert.equal(result.found, true);
    assert.deepEqual(result.route, ["A", "C", "D"]);
    assert.ok(Math.abs(result.totalDistanceKm - 6) < 1e-9);
});

test("Dijkstra supports distance objective and disconnected nodes", () => {
    const graph = makeGraph();
    graph.addNode({ id: "X", lat: 28, lng: 77 });
    assert.deepEqual(dijkstra(graph, "A", "C", "distance").route, ["A", "B", "C"]);
    assert.equal(dijkstra(graph, "A", "X").found, false);
});

test("A* matches Dijkstra and Bellman-Ford", () => {
    const graph = makeGraph();
    for (const objective of ["time", "distance"]) {
        const d = dijkstra(graph, "A", "D", objective);
        const a = astar(graph, "A", "D", objective);
        const b = bellmanFord(graph, "A", "D", objective);
        assert.ok(Math.abs(a.totalCost - d.totalCost) < 1e-9);
        assert.ok(Math.abs(b.totalCost - d.totalCost) < 1e-9);
    }
});

test("source equals destination and invalid IDs", () => {
    const graph = makeGraph();
    assert.deepEqual(dijkstra(graph, "A", "A").route, ["A"]);
    assert.throws(() => dijkstra(graph, "UNKNOWN", "A"), /Source node not found/);
});

test("200 seeded random graphs match Bellman-Ford and return valid routes", () => {
    let seed = 73191;
    function random() {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
    }

    for (let experiment = 0; experiment < 200; experiment++) {
        const graph = createGraph();
        const nodeCount = 3 + Math.floor(random() * 5);
        for (let i = 0; i < nodeCount; i++) {
            graph.addNode({
                id: `N${i}`,
                lat: 28 + random() * 0.1,
                lng: 77 + random() * 0.1
            });
        }
        for (let i = 0; i < nodeCount; i++) {
            for (let j = 0; j < nodeCount; j++) {
                if (i !== j && random() < 0.28) {
                    graph.addDirectedEdge(`N${i}`, {
                        to: `N${j}`,
                        distanceKm: 0.5 + random() * 9,
                        speedKmh: 10 + random() * 50
                    });
                }
            }
        }

        for (const objective of ["time", "distance"]) {
            const source = `N${Math.floor(random() * nodeCount)}`;
            const destination = `N${Math.floor(random() * nodeCount)}`;
            const dijkstraResult = dijkstra(graph, source, destination, objective);
            const oracleResult = bellmanFord(graph, source, destination, objective);
            assert.equal(dijkstraResult.found, oracleResult.found);
            if (dijkstraResult.found) {
                assert.ok(Math.abs(dijkstraResult.totalCost - oracleResult.totalCost) < 1e-7);
                for (let i = 0; i < dijkstraResult.route.length - 1; i++) {
                    assert.ok(graph.getNeighbors(dijkstraResult.route[i]).some(edge =>
                        edge.to === dijkstraResult.route[i + 1]
                    ));
                }
                let distance = 0;
                let time = 0;
                for (let i = 0; i < dijkstraResult.route.length - 1; i++) {
                    const edges = graph.getNeighbors(dijkstraResult.route[i]).filter(edge =>
                        edge.to === dijkstraResult.route[i + 1]
                    );
                    assert.ok(edges.length > 0);
                    const edge = edges[0];
                    distance += edge.distanceKm;
                    time += (edge.distanceKm / edge.speedKmh) * 3600;
                }
                assert.ok(Math.abs(distance - dijkstraResult.totalDistanceKm) < 1e-7 ||
                    dijkstraResult.route.length === 1);
            }
        }
    }
});

test("500 deterministic A* pairs match Dijkstra", () => {
    let seed = 90210;
    function random() {
        seed = (seed * 1103515245 + 12345) >>> 0;
        return seed / 4294967296;
    }

    for (let experiment = 0; experiment < 500; experiment++) {
        const graph = createGraph();
        const nodeCount = 4 + Math.floor(random() * 4);
        for (let i = 0; i < nodeCount; i++) {
            graph.addNode({
                id: `R${i}`,
                lat: 28.5 + random() * 0.2,
                lng: 77.1 + random() * 0.2
            });
        }
        for (let i = 0; i < nodeCount; i++) {
            for (let j = 0; j < nodeCount; j++) {
                if (i !== j && random() < 0.25) {
                    const from = graph.getNode(`R${i}`);
                    const to = graph.getNode(`R${j}`);
                    const straightLineKm = haversineKm(from.lat, from.lng, to.lat, to.lng);
                    graph.addDirectedEdge(`R${i}`, {
                        to: `R${j}`,
                        distanceKm: Math.max(straightLineKm * 1.05, 1 + random() * 8),
                        speedKmh: 15 + random() * 35
                    });
                }
            }
        }
        const sourceIndex = Math.floor(random() * nodeCount);
        const destinationIndex = Math.floor(random() * nodeCount);
        const source = `R${sourceIndex}`;
        const destination = `R${destinationIndex}`;

        for (const objective of ["time", "distance"]) {
            const d = dijkstra(graph, source, destination, objective);
            const a = astar(graph, source, destination, objective);
            assert.equal(a.found, d.found);
            if (d.found) {
                assert.ok(Math.abs(a.totalCost - d.totalCost) < 1e-7);
            }
        }
    }
});
