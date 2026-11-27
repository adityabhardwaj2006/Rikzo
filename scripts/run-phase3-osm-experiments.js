const { performance } = require("node:perf_hooks");
const { haversineKm } = require("../src/geo.js");
const { buildRoadGraph } = require("../src/routing/osm-import.js");
const { createCoordinateSnapper } = require("../src/routing/coordinate-snapper.js");
const { createGraphEta } = require("../src/routing/graph-eta.js");
const { dijkstra } = require("../src/routing/dijkstra.js");
const { astar } = require("../src/routing/astar.js");
const { createStraightLineEta } = require("../src/routing/straight-line-eta.js");
const { rank } = require("../src/ranking.js");
const {
    classifyDistanceDecision,
    summarizeDistanceDecisions
} = require("../src/routing/graph-distance-eligibility.js");
const {
    calculateCircuitySamples,
    summarizeCircuity
} = require("../src/routing/circuity-calibration.js");

const OSM_FILE = "data/osm/delhi-bounded.osm.gz";
const ASSUMED_SPEED_KMH = 20;

function percentile(values, fraction) {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

function createRandom(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state * 1664525 + 1013904223) >>> 0;
        return state / 4294967296;
    };
}

function sampleStronglyConnectedNodes(graph, snapper) {
    const nodes = graph.getAllNodes();
    const ids = nodes.map(node => node.id);
    const forward = new Map(ids.map(id => [id, []]));
    const reverse = new Map(ids.map(id => [id, []]));
    for (const edge of graph.getAllEdges()) {
        forward.get(edge.from).push(edge.to);
        reverse.get(edge.to).push(edge.from);
    }

    const visited = new Set();
    const finishOrder = [];
    for (const id of ids) {
        if (visited.has(id)) continue;
        visited.add(id);
        const stack = [{ id, nextIndex: 0 }];
        while (stack.length > 0) {
            const frame = stack[stack.length - 1];
            const neighbors = forward.get(frame.id);
            if (frame.nextIndex < neighbors.length) {
                const next = neighbors[frame.nextIndex++];
                if (!visited.has(next)) {
                    visited.add(next);
                    stack.push({ id: next, nextIndex: 0 });
                }
            } else {
                finishOrder.push(frame.id);
                stack.pop();
            }
        }
    }

    visited.clear();
    const components = [];
    for (let i = finishOrder.length - 1; i >= 0; i--) {
        const id = finishOrder[i];
        if (visited.has(id)) continue;
        const component = [];
        const stack = [id];
        visited.add(id);
        while (stack.length > 0) {
            const current = stack.pop();
            component.push(current);
            for (const next of reverse.get(current)) {
                if (!visited.has(next)) {
                    visited.add(next);
                    stack.push(next);
                }
            }
        }
        components.push(component);
    }

    components.sort((a, b) => b.length - a.length);
    const component = components[0] ?? [];
    if (component.length < 25) {
        throw new Error(`Largest strongly connected component too small: ${component.length}`);
    }
    const nodeById = new Map(nodes.map(node => [node.id, node]));
    const centralLocation = { lat: 28.6139, lng: 77.2090 };
    const rootId = component.reduce((nearestId, id) => {
        if (!nearestId) return id;
        const node = nodeById.get(id);
        const nearest = nodeById.get(nearestId);
        return haversineKm(
            node.lat,
            node.lng,
            centralLocation.lat,
            centralLocation.lng
        ) < haversineKm(
            nearest.lat,
            nearest.lng,
            centralLocation.lat,
            centralLocation.lng
        ) ? id : nearestId;
    }, null);
    return {
        component,
        rootId,
        stronglyConnectedComponentCount: components.length
    };
}

function buildRoutingEta(graph, snapper) {
    const graphEta = createGraphEta(graph, { snapper });
    return {
        graphEta,
        nodeProvider: {
            estimate(origin, destination, options) {
                const originId = origin.routingNodeId ?? origin.nodeId ?? origin;
                const destinationId =
                    destination.routingNodeId ?? destination.nodeId ?? destination;
                const result = graphEta.estimate(originId, destinationId, options);
                return {
                    ...result,
                    distanceKm: result.found ? result.distanceKm : null,
                    etaSec: result.found ? result.etaSec : null
                };
            }
        }
    };
}

function runRealOsmExperiments() {
    const imported = buildRoadGraph(OSM_FILE, {
        boundingBox: {
            south: 28.55,
            west: 77.10,
            north: 28.70,
            east: 77.28
        }
    });
    const { graph } = imported;
    const snapper = createCoordinateSnapper(graph, { maxDistanceKm: 0.5 });
    const {
        component,
        stronglyConnectedComponentCount
    } = sampleStronglyConnectedNodes(graph, snapper);
    const nodeById = new Map(graph.getAllNodes().map(node => [node.id, node]));
    const random = createRandom(20261127);

    const routePairs = Array.from({ length: 40 }, () => {
        const originId = component[Math.floor(random() * component.length)];
        let destinationId = originId;
        while (destinationId === originId) {
            destinationId = component[Math.floor(random() * component.length)];
        }
        return {
            originId,
            destinationId,
            origin: { ...nodeById.get(originId), routingNodeId: originId },
            destination: {
                ...nodeById.get(destinationId),
                routingNodeId: destinationId
            }
        };
    });

    for (const pair of routePairs.slice(0, 5)) {
        dijkstra(graph, pair.originId, pair.destinationId, "time");
        astar(graph, pair.originId, pair.destinationId, "time");
    }

    const dijkstraTimes = [];
    const astarTimes = [];
    const routeResults = [];
    for (const pair of routePairs) {
        let started = performance.now();
        const dijkstraResult = dijkstra(graph, pair.originId, pair.destinationId, "time");
        dijkstraTimes.push(performance.now() - started);
        started = performance.now();
        const astarResult = astar(graph, pair.originId, pair.destinationId, "time");
        astarTimes.push(performance.now() - started);
        if (!dijkstraResult.found || !astarResult.found) {
            throw new Error("Sampled strongly connected route was unreachable");
        }
        if (Math.abs(dijkstraResult.totalCost - astarResult.totalCost) > 1e-7) {
            throw new Error("A* and Dijkstra disagree on real OSM sample");
        }
        routeResults.push({ pair, dijkstraResult });
    }

    const { nodeProvider } = buildRoutingEta(graph, snapper);
    const circuityPairs = routePairs.map(pair => ({
        origin: pair.origin,
        destination: pair.destination
    }));
    const circuitySamples = calculateCircuitySamples(circuityPairs, nodeProvider);
    const circuity = summarizeCircuity(circuitySamples);

    const straightProvider = createStraightLineEta({
        assumedSpeedKmh: ASSUMED_SPEED_KMH
    });
    const timeComparisons = routeResults.map(({ pair, dijkstraResult }) => {
        const straight = straightProvider.estimate(pair.origin, pair.destination);
        return {
            straightEtaSec: straight.etaSec,
            calibratedEtaSec: straight.etaSec * circuity.average,
            graphEtaSec: dijkstraResult.totalTravelTimeSec
        };
    });
    const absoluteErrors = selector => timeComparisons.map(item =>
        Math.abs(item[selector] - item.graphEtaSec)
    );
    function errorSummary(selector) {
        const errors = absoluteErrors(selector).sort((a, b) => a - b);
        return {
            sampleCount: errors.length,
            meanAbsoluteDifferenceSec:
                errors.reduce((sum, value) => sum + value, 0) / errors.length,
            medianAbsoluteDifferenceSec: percentile(errors, 0.5),
            p90AbsoluteDifferenceSec: percentile(errors, 0.9)
        };
    }

    const rangeComparisons = routeResults.map(({ pair, dijkstraResult }) => {
        const straightDistanceKm = straightProvider.estimate(
            pair.origin,
            pair.destination
        ).distanceKm;
        return {
            straightDistanceKm,
            roadDistanceKm: dijkstraResult.totalDistanceKm
        };
    });
    const distanceRanges = [0.5, 1, 2, 5].map(maxDistanceKm => {
        const decisions = rangeComparisons.map(pair =>
            classifyDistanceDecision(
                pair.straightDistanceKm,
                pair.roadDistanceKm,
                maxDistanceKm
            )
        );
        return {
            maxDistanceKm,
            ...summarizeDistanceDecisions(decisions)
        };
    });

    const candidateIds = component.slice(0, 20);
    const drivers = candidateIds.map((id, index) => ({
        id: `OSM-D${String(index).padStart(2, "0")}`,
        routingNodeId: id,
        lat: nodeById.get(id).lat,
        lng: nodeById.get(id).lng,
        capacity: 2
    }));
    const pickupIds = component.slice(20, 40);
    const decisions = pickupIds.map(id => ({
        id,
        passengers: 2,
        pickup: {
            ...nodeById.get(id),
            routingNodeId: id
        },
        dropoff: nodeById.get(id)
    }));

    const kMetrics = [];
    for (const k of [1, 3, 5, 10, 20]) {
        const decisionTimes = [];
        const exhaustiveDecisionTimes = [];
        let graphRouteCalls = 0;
        let agreements = 0;
        let regretTotalSec = 0;
        let regretSamples = 0;
        let unreachableRoutes = 0;

        for (const decision of decisions) {
            const exhaustiveStartedAt = performance.now();
            const exhaustive = drivers.map(driver => {
                const result = nodeProvider.estimate(
                    driver,
                    decision.pickup,
                    { includeRoute: false }
                );
                if (!result.found) unreachableRoutes++;
                return {
                    driverId: driver.id,
                    etaSec: result.found ? result.etaSec : Infinity
                };
            }).sort((a, b) => (a.etaSec - b.etaSec) ||
                a.driverId.localeCompare(b.driverId));
            exhaustiveDecisionTimes.push(
                performance.now() - exhaustiveStartedAt
            );

            const countingProvider = {
                estimate(origin, destination, options) {
                    graphRouteCalls++;
                    return nodeProvider.estimate(origin, destination, options);
                }
            };
            const started = performance.now();
            const ranked = rank(
                drivers,
                [decision],
                0,
                {
                    assumedSpeedKmh: ASSUMED_SPEED_KMH,
                    maxEtaSec: 3600,
                    topK: k,
                    graphShortlistK: k,
                    graphEtaProvider: countingProvider,
                    weights: { eta: 1, capacityFit: 0 }
                }
            );
            decisionTimes.push(performance.now() - started);
            const selected = ranked.find(item => Number.isFinite(item.graphEtaSec));
            const best = exhaustive.find(item => Number.isFinite(item.etaSec));
            if (!selected || !best) {
                unreachableRoutes++;
                continue;
            }
            if (selected.driverId === best.driverId) agreements++;
            regretTotalSec += Math.max(0, selected.graphEtaSec - best.etaSec);
            regretSamples++;
        }

        kMetrics.push({
            K: k,
            decisions: decisions.length,
            exhaustiveGraphRouteCalls: drivers.length * decisions.length,
            graphRouteCalls,
            meanGraphCallsPerDecision: graphRouteCalls / decisions.length,
            top1AgreementRate: agreements / decisions.length,
            meanEtaRegretSec: regretSamples
                ? regretTotalSec / regretSamples
                : null,
            regretSamples,
            unreachableRoutes,
            decisionP50Ms: percentile(decisionTimes, 0.5),
            decisionP90Ms: percentile(decisionTimes, 0.9),
            exhaustiveDecisionP50Ms: percentile(exhaustiveDecisionTimes, 0.5),
            exhaustiveDecisionP90Ms: percentile(exhaustiveDecisionTimes, 0.9)
        });
    }

    return {
        dataType: "real OpenStreetMap extract, modelled speeds",
        sourceFile: OSM_FILE,
        intendedBounds: [77.10, 28.55, 77.28, 28.70],
        graph: {
            nodes: graph.nodeCount,
            directedEdges: graph.edgeCount,
            largestStronglyConnectedComponentNodes: component.length,
            stronglyConnectedComponentCount,
            importStats: imported.stats
        },
        algorithmComparison: {
            reachablePairs: routePairs.length,
            warmupIterationsPerAlgorithm: 5,
            Dijkstra: {
                p50Ms: percentile(dijkstraTimes, 0.5),
                p90Ms: percentile(dijkstraTimes, 0.9)
            },
            AStar: {
                p50Ms: percentile(astarTimes, 0.5),
                p90Ms: percentile(astarTimes, 0.9)
            },
            optimalCostMismatches: 0
        },
        circuity: {
            ...circuity,
            etaComparisonAgainstModelledGraphEta: {
                straightLine: errorSummary("straightEtaSec"),
                circuityCalibrated: errorSummary("calibratedEtaSec"),
                calibrationFactor: circuity.average
            }
        },
        rangeDecisionComparison: {
            samplePairs: routeResults.length,
            thresholds: distanceRanges,
            note: "Pairs are reachable within the sampled strongly connected component; unreachable pairs are excluded from these range rates."
        },
        graphEtaShortlisting: {
            eligibleDriversPerDecision: drivers.length,
            decisions: decisions.length,
            K: kMetrics,
            note: "Top-1 agreement and regret compare against exhaustive graph ETA ranking for the same candidates and pickups."
        },
        limitations: [
            "OSM road speeds use maxspeed where parseable and a 20 km/h default otherwise.",
            "This is route-topology and model-to-model evaluation, not validation against observed travel times.",
            "Node-only snapping and omitted turn restrictions remain limitations."
        ]
    };
}

if (require.main === module) {
    console.log(JSON.stringify(runRealOsmExperiments(), null, 2));
}

module.exports = { runRealOsmExperiments };
