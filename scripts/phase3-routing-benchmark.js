const { performance } = require("node:perf_hooks");
const { createGraph } = require("../src/routing/graph.js");
const { haversineKm } = require("../src/geo.js");
const { dijkstra } = require("../src/routing/dijkstra.js");
const { astar } = require("../src/routing/astar.js");
const { createGraphEta } = require("../src/routing/graph-eta.js");
const { createStraightLineEta } = require("../src/routing/straight-line-eta.js");
const { rank } = require("../src/ranking.js");

function percentile(values, fraction) {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

function createBenchmarkGraph() {
    const graph = createGraph();
    for (let i = 0; i < 40; i++) {
        graph.addNode({
            id: `N${i}`,
            lat: 28.60 + (i % 8) * 0.002,
            lng: 77.20 + Math.floor(i / 8) * 0.002
        });
    }
    for (let i = 0; i < 40; i++) {
        for (let j = i + 1; j < 40; j++) {
            if (j === i + 1 || j === i + 8 || (j - i) % 11 === 0) {
                const speed = 15 + ((i * 7 + j) % 25);
                const from = graph.getNode(`N${i}`);
                const to = graph.getNode(`N${j}`);
                const distanceKm = Math.max(
                    0.1 + ((i + j) % 5) * 0.05,
                    haversineKm(from.lat, from.lng, to.lat, to.lng) * 1.01
                );
                graph.addDirectedEdge(`N${i}`, {
                    to: `N${j}`,
                    distanceKm,
                    speedKmh: speed
                });
                graph.addDirectedEdge(`N${j}`, {
                    to: `N${i}`,
                    distanceKm,
                    speedKmh: speed
                });
            }
        }
    }
    return graph;
}

function runBenchmarks() {
    const graph = createBenchmarkGraph();
    for (let i = 0; i < 10; i++) {
        dijkstra(graph, "N0", "N39", "time");
        astar(graph, "N0", "N39", "time");
    }
    const dijkstraTimes = [];
    const astarTimes = [];
    for (let i = 0; i < 100; i++) {
        let started = performance.now();
        dijkstra(graph, "N0", "N39", "time");
        dijkstraTimes.push(performance.now() - started);
        started = performance.now();
        astar(graph, "N0", "N39", "time");
        astarTimes.push(performance.now() - started);
    }

    const graphEta = createGraphEta(graph, { maxDistanceKm: 2 });
    const straightEta = createStraightLineEta({ assumedSpeedKmh: 20 });
    const group = [{
        id: "R1",
        passengers: 2,
        pickup: { lat: 28.622, lng: 77.208 },
        dropoff: { lat: 28.623, lng: 77.209 }
    }];
    const eligibleDrivers = [];
    for (let i = 0; i < 20; i++) {
        eligibleDrivers.push({
            id: `D${String(i).padStart(2, "0")}`,
            lat: 28.60 + (i % 5) * 0.002,
            lng: 77.20 + Math.floor(i / 5) * 0.002,
            capacity: 2
        });
    }

    const kResults = [];
    for (const k of [1, 3, 5, 10, 20]) {
        let exhaustiveCalls = 0;
        const exhaustive = [];
        for (const driver of eligibleDrivers) {
            exhaustiveCalls++;
            const result = graphEta.estimate(
                driver,
                group[0].pickup,
                { includeRoute: false }
            );
            exhaustive.push({
                id: driver.id,
                etaSec: result.found ? result.etaSec : Infinity
            });
        }
        exhaustive.sort((a, b) => (a.etaSec - b.etaSec) || a.id.localeCompare(b.id));

        let shortlistCalls = 0;
        const started = performance.now();
        const ranking = rank(
            eligibleDrivers,
            group,
            1000,
            {
                assumedSpeedKmh: 20,
                maxEtaSec: 600,
                topK: k,
                graphShortlistK: k,
                etaProvider: straightEta,
                graphEtaProvider: {
                    estimate(origin, destination, options) {
                        shortlistCalls++;
                        return graphEta.estimate(origin, destination, options);
                    }
                },
                weights: { eta: 1, capacityFit: 0 }
            }
        );
        const elapsedMs = performance.now() - started;
        const selectedEta = ranking[0].graphEtaSec ??
            ranking[0].straightLineEtaSec;
        const bestEta = exhaustive[0].etaSec;
        kResults.push({
            K: k,
            graphRouteCalls: shortlistCalls,
            exhaustiveCalls,
            elapsedMs,
            top1Agreement: ranking[0].driverId === exhaustive[0].id,
            meanRegretSec: Number.isFinite(selectedEta)
                ? Math.max(0, selectedEta - bestEta)
                : Infinity
        });
    }

    return {
        dataType: "synthetic",
        dijkstraP50Ms: percentile(dijkstraTimes, 0.5),
        dijkstraP90Ms: percentile(dijkstraTimes, 0.9),
        astarP50Ms: percentile(astarTimes, 0.5),
        astarP90Ms: percentile(astarTimes, 0.9),
        kResults
    };
}

if (require.main === module) {
    console.log(JSON.stringify(runBenchmarks(), null, 2));
}

module.exports = { runBenchmarks, createBenchmarkGraph };
