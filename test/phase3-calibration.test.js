const test = require("node:test");
const assert = require("node:assert/strict");

const { createGraph } = require("../src/routing/graph.js");
const { createGraphEta } = require("../src/routing/graph-eta.js");
const {
    calculateCircuitySamples,
    summarizeCircuity
} = require("../src/routing/circuity-calibration.js");
const { checkGraphDistance } = require("../src/routing/graph-distance-eligibility.js");
const { classifyDistanceDecision } = require("../src/routing/graph-distance-eligibility.js");
const { bestDropRoute } = require("../src/route-order.js");

test("circuity calibration reports deterministic synthetic statistics", () => {
    const graph = createGraph();
    graph.addNode({ id: "A", lat: 28.6139, lng: 77.2090 });
    graph.addNode({ id: "B", lat: 28.6149, lng: 77.2100 });
    graph.addBidirectionalRoad("A", "B", {
        distanceKm: 2,
        speedKmh: 20
    });
    const graphEta = createGraphEta(graph, { maxDistanceKm: 1 });
    const samples = calculateCircuitySamples([{
        origin: { lat: 28.6139, lng: 77.2090 },
        destination: { lat: 28.6149, lng: 77.2100 }
    }], graphEta);
    assert.equal(samples.length, 1);
    const summary = summarizeCircuity(samples);
    assert.equal(summary.sampleCount, 1);
    assert.ok(summary.average >= 1);
});

test("graph-distance eligibility distinguishes false accepts and unreachable routes", () => {
    const graph = createGraph();
    graph.addNode({ id: "D", lat: 28.6139, lng: 77.2090 });
    graph.addNode({ id: "P", lat: 28.6149, lng: 77.2100 });
    graph.addDirectedEdge("D", {
        to: "P",
        distanceKm: 3,
        speedKmh: 20
    });
    const graphEta = createGraphEta(graph, { maxDistanceKm: 1 });
    const result = checkGraphDistance({
        graph,
        graphEta,
        driver: { lat: 28.6139, lng: 77.2090 },
        group: [{
            pickup: { lat: 28.6149, lng: 77.2100 }
        }],
        maxRoadDistanceKm: 2
    });
    assert.equal(result.falseAccept, true);
    assert.equal(result.reachable, true);
});

test("range comparison records both false accepts and false rejects", () => {
    const falseAccept = classifyDistanceDecision(0.8, 1.4, 1);
    const falseReject = classifyDistanceDecision(1.2, 0.9, 1);
    assert.equal(falseAccept.falseAccept, true);
    assert.equal(falseAccept.falseReject, false);
    assert.equal(falseReject.falseAccept, false);
    assert.equal(falseReject.falseReject, true);
});

test("graph group feasibility rejects a group whose required road leg is unreachable", () => {
    const graph = createGraph();
    graph.addNode({ id: "H", lat: 28.6139, lng: 77.2090 });
    graph.addNode({ id: "P", lat: 28.6149, lng: 77.2100 });
    graph.addNode({ id: "D", lat: 28.6159, lng: 77.2110 });
    graph.addDirectedEdge("H", { to: "D", distanceKm: 0.3, speedKmh: 20 });
    graph.addDirectedEdge("P", { to: "D", distanceKm: 0.2, speedKmh: 20 });
    const graphEta = createGraphEta(graph, { maxDistanceKm: 1 });
    const rider = {
        id: "R1",
        pickup: { lat: 28.6149, lng: 77.2100 },
        dropoff: { lat: 28.6159, lng: 77.2110 }
    };
    assert.equal(bestDropRoute(
        { lat: 28.6139, lng: 77.2090 },
        [rider],
        {
            graphEtaProvider: graphEta,
            graphGroupRouteChecks: true
        }
    ), null);
});

test("graph group feasibility accepts a reachable legal group route", () => {
    const graph = createGraph();
    graph.addNode({ id: "H", lat: 28.6139, lng: 77.2090 });
    graph.addNode({ id: "P", lat: 28.6149, lng: 77.2100 });
    graph.addNode({ id: "D", lat: 28.6159, lng: 77.2110 });
    graph.addDirectedEdge("H", { to: "P", distanceKm: 0.1, speedKmh: 20 });
    graph.addDirectedEdge("P", { to: "D", distanceKm: 0.1, speedKmh: 20 });
    const graphEta = createGraphEta(graph, { maxDistanceKm: 1 });
    const route = bestDropRoute(
        { lat: 28.6139, lng: 77.2090 },
        [{
            id: "R1",
            pickup: { lat: 28.6149, lng: 77.2100 },
            dropoff: { lat: 28.6159, lng: 77.2110 }
        }],
        { graphEtaProvider: graphEta, graphGroupRouteChecks: true }
    );
    assert.ok(route);
    assert.ok(route.totalDistance > 0);
});
