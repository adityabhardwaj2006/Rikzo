const test = require("node:test");
const assert = require("node:assert/strict");

const { createGraph } = require("../src/routing/graph.js");
const { createGraphEta } = require("../src/routing/graph-eta.js");
const { createStraightLineEta } = require("../src/routing/straight-line-eta.js");
const { createCoordinateSnapper } = require("../src/routing/coordinate-snapper.js");
const { rank } = require("../src/ranking.js");
const { createDriverRegistry } = require("../src/driver-registery.js");
const { dispatchGroup } = require("../src/dispatch.js");

function createRoadGraph() {
    const graph = createGraph();
    graph.addNode({ id: "A", lat: 28.6138, lng: 77.2089 });
    graph.addNode({ id: "B", lat: 28.6148, lng: 77.2099 });
    graph.addNode({ id: "C", lat: 28.6158, lng: 77.2109 });
    graph.addDirectedEdge("A", { to: "B", distanceKm: 0.15, speedKmh: 30 });
    graph.addDirectedEdge("B", { to: "C", distanceKm: 0.15, speedKmh: 30 });
    return graph;
}

test("straight-line and graph providers expose consistent ETA contracts", () => {
    const straight = createStraightLineEta({ assumedSpeedKmh: 20 });
    const straightResult = straight.estimate(
        { lat: 28.6139, lng: 77.2090 },
        { lat: 28.6149, lng: 77.2100 }
    );
    assert.equal(straightResult.found, true);
    assert.ok(Number.isFinite(straightResult.distanceKm));
    assert.ok(Number.isFinite(straightResult.etaSec));
    assert.equal(straightResult.routeNodeIds, null);

    const graphEta = createGraphEta(createRoadGraph());
    const graphResult = graphEta.estimate("A", "C", { includeRoute: true });
    assert.equal(graphResult.found, true);
    assert.deepEqual(graphResult.routeNodeIds, ["A", "B", "C"]);
});

test("coordinate snapping finds nearby nodes and exposes diagnostics", () => {
    const graph = createRoadGraph();
    const snapper = createCoordinateSnapper(graph, { maxDistanceKm: 1 });
    const result = snapper.snap({ lat: 28.6139, lng: 77.2090 });
    assert.equal(result.found, true);
    assert.equal(result.nodeId, "A");
    assert.ok(result.distanceKm < 0.1);
});

test("coordinate snapping rejects out-of-range, empty, and invalid locations", () => {
    const snapper = createCoordinateSnapper(createRoadGraph(), { maxDistanceKm: 0.01 });
    assert.equal(snapper.snap({ lat: 28.70, lng: 77.30 }).found, false);

    const emptyGraph = createGraph();
    assert.equal(
        createCoordinateSnapper(emptyGraph).snap({ lat: 28.61, lng: 77.20 }).reason,
        "empty_graph"
    );
    assert.throws(
        () => createCoordinateSnapper(createRoadGraph()).snap({ lat: 200, lng: 77 }),
        RangeError
    );
});

test("graph ETA routes snapped GPS coordinates", () => {
    const graphEta = createGraphEta(createRoadGraph(), { maxDistanceKm: 1 });
    const result = graphEta.estimate(
        { lat: 28.6139, lng: 77.2090 },
        { lat: 28.6157, lng: 77.2108 },
        { includeRoute: true }
    );
    assert.equal(result.found, true);
    assert.deepEqual(result.routeNodeIds, ["A", "B", "C"]);
    assert.equal(result.snap.source.nodeId, "A");
    assert.equal(result.snap.destination.nodeId, "C");
});

test("provider injection reranks a deterministic shortlist", () => {
    const group = [{
        id: "R1",
        passengers: 2,
        pickup: { lat: 28.6157, lng: 77.2108 },
        dropoff: { lat: 28.6200, lng: 77.2150 }
    }];
    const graphEta = createGraphEta(createRoadGraph(), { maxDistanceKm: 2 });
    const cfg = {
        assumedSpeedKmh: 20,
        maxEtaSec: 600,
        topK: 2,
        graphShortlistK: 2,
        graphEtaProvider: graphEta,
        weights: { eta: 1, capacityFit: 0 }
    };
    const drivers = [
        { id: "D2", lat: 28.6148, lng: 77.2099, capacity: 2 },
        { id: "D1", lat: 28.6139, lng: 77.2090, capacity: 2 }
    ];
    const result = rank(drivers, group, 1000, cfg);
    assert.equal(result.length, 2);
    assert.equal(result.graphEtaDiagnostics.graphRouteCalls, 2);
    assert.equal(result[0].driverId, "D2");
});

test("dispatch integration graph reranks and tracks graph call count", () => {
    const registry = createDriverRegistry();
    for (const [id, lat, lng] of [
        ["D1", 28.6139, 77.2090],
        ["D2", 28.6148, 77.2099]
    ]) {
        registry.add({
            id,
            lat,
            lng,
            status: "available",
            capacity: 2,
            headingDeg: 0,
            speedKmh: 20,
            lastHeartbeatAt: 1000
        });
    }
    const h3Index = {
        insert() {},
        remove() { return false; },
        move() { return false; },
        candidatesWithin() {
            return {
                candidateIds: ["D1", "D2"],
                regionsVisited: 1,
                candidatesScanned: 2
            };
        }
    };
    const graphEta = createGraphEta(createRoadGraph(), { maxDistanceKm: 2 });
    const result = dispatchGroup(
        registry,
        [{
            id: "R1",
            passengers: 2,
            pickup: { lat: 28.6157, lng: 77.2108 },
            dropoff: { lat: 28.6200, lng: 77.2150 }
        }],
        1000,
        {
            h3Index,
            hub: { lat: 28.6139, lng: 77.2090 },
            radiiKm: [1, 2],
            minEligibleDrivers: 1,
            maxHeartbeatAgeMs: 60000,
            assumedSpeedKmh: 20,
            maxEtaSec: 600,
            weights: { eta: 1, capacityFit: 0 },
            topK: 2,
            graphShortlistK: 2,
            graphEtaProvider: graphEta
        }
    );
    assert.equal(result.status, "ok");
    assert.equal(result.diagnostics.graphEta.graphRouteCalls, 2);
});

test("dispatch applies graph pickup range and records false accepts", () => {
    const graph = createGraph();
    graph.addNode({ id: "D", lat: 28.6139, lng: 77.2090 });
    graph.addNode({ id: "P", lat: 28.6149, lng: 77.2100 });
    graph.addDirectedEdge("D", {
        to: "P",
        distanceKm: 3,
        speedKmh: 20
    });
    const graphEta = createGraphEta(graph, { maxDistanceKm: 1 });
    const registry = createDriverRegistry();
    registry.add({
        id: "D1",
        lat: 28.6139,
        lng: 77.2090,
        status: "available",
        capacity: 2,
        headingDeg: 0,
        speedKmh: 20,
        lastHeartbeatAt: 1000
    });
    const result = dispatchGroup(
        registry,
        [{
            id: "R1",
            passengers: 2,
            pickup: { lat: 28.6149, lng: 77.2100 },
            dropoff: { lat: 28.62, lng: 77.215 }
        }],
        1000,
        {
            h3Index: {
                insert() {},
                remove() { return false; },
                move() { return false; },
                candidatesWithin() {
                    return {
                        candidateIds: ["D1"],
                        regionsVisited: 1,
                        candidatesScanned: 1
                    };
                }
            },
            hub: { lat: 28.6139, lng: 77.2090 },
            radiiKm: [1, 2],
            minEligibleDrivers: 1,
            maxHeartbeatAgeMs: 60000,
            assumedSpeedKmh: 20,
            maxEtaSec: 600,
            weights: { eta: 1, capacityFit: 0 },
            topK: 1,
            graphEtaProvider: graphEta,
            maxRoadPickupDistanceKm: 1
        }
    );
    assert.equal(result.status, "no_driver");
    assert.equal(result.diagnostics.graphDistance.falseAccepts, 1);
    assert.equal(result.diagnostics.graphDistance.checked, 1);
});

test("dispatch does not offer a shortlisted driver with no graph route", () => {
    const graph = createRoadGraph();
    const graphEta = createGraphEta(graph, { maxDistanceKm: 1 });
    const registry = createDriverRegistry();
    registry.add({
        id: "D1",
        lat: 28.6250,
        lng: 77.2200,
        status: "available",
        capacity: 2,
        headingDeg: 0,
        speedKmh: 20,
        lastHeartbeatAt: 1000
    });
    const result = dispatchGroup(
        registry,
        [{
            id: "R1",
            passengers: 2,
            pickup: { lat: 28.6139, lng: 77.2090 },
            dropoff: { lat: 28.62, lng: 77.215 }
        }],
        1000,
        {
            h3Index: {
                insert() {},
                remove() { return false; },
                move() { return false; },
                candidatesWithin() {
                    return {
                        candidateIds: ["D1"],
                        regionsVisited: 1,
                        candidatesScanned: 1
                    };
                }
            },
            hub: { lat: 28.625, lng: 77.220 },
            radiiKm: [2],
            minEligibleDrivers: 1,
            maxHeartbeatAgeMs: 60000,
            assumedSpeedKmh: 20,
            maxEtaSec: 600,
            weights: { eta: 1, capacityFit: 0 },
            topK: 1,
            graphShortlistK: 1,
            graphEtaProvider: graphEta
        }
    );
    assert.equal(result.status, "no_driver");
    assert.deepEqual(result.offers, []);
    assert.equal(result.diagnostics.graphEta.unreachableRoutes, 1);
});

test("restricted nodes are excluded from coordinate snapping", () => {
    const graph = createGraph();
    graph.addNode({ id: "OPEN", lat: 28.6139, lng: 77.2090 });
    graph.addNode({ id: "OPEN2", lat: 28.6139, lng: 77.2092 });
    graph.addNode({ id: "PRIVATE", lat: 28.6140, lng: 77.2091 });
    graph.addDirectedEdge("OPEN", {
        to: "OPEN2",
        distanceKm: 0.1,
        speedKmh: 20
    });
    graph.addDirectedEdge("PRIVATE", {
        to: "OPEN",
        distanceKm: 0.1,
        speedKmh: 20,
        access: "private"
    });
    const snapper = createCoordinateSnapper(graph, { maxDistanceKm: 1 });
    const result = snapper.snap({ lat: 28.6140, lng: 77.2091 });
    assert.notEqual(result.nodeId, "PRIVATE");
});
