const { haversineKm, assertValidLatLng } = require("../geo.js");

function isRestrictedEdge(edge) {
    const access = String(edge.access ?? edge.vehicle ?? "").toLowerCase();
    return ["private", "no", "restricted", "destination"].includes(access);
}

function createCoordinateSnapper(graph, options) {
    if (!graph || typeof graph.getAllNodes !== "function") {
        throw new TypeError("Invalid graph");
    }
    const maxDistanceKm = options && options.maxDistanceKm !== undefined
        ? options.maxDistanceKm
        : 1;
    if (!Number.isFinite(maxDistanceKm) || maxDistanceKm < 0) {
        throw new TypeError("Invalid maximum snapping distance");
    }

    const accessibleNodeIds = new Set();
    if (typeof graph.getAllEdges === "function") {
        for (const edge of graph.getAllEdges()) {
            if (!isRestrictedEdge(edge)) {
                accessibleNodeIds.add(edge.from);
                accessibleNodeIds.add(edge.to);
            }
        }
    } else {
        for (const node of graph.getAllNodes()) {
            accessibleNodeIds.add(node.id);
        }
    }
    const buckets = new Map();
    const bucketSizeDeg = 0.01;
    const allNodes = graph.getAllNodes();
    for (const node of allNodes) {
        if (!accessibleNodeIds.has(node.id)) continue;
        const latBucket = Math.floor(node.lat / bucketSizeDeg);
        const lngBucket = Math.floor(node.lng / bucketSizeDeg);
        const bucketKey = `${latBucket}:${lngBucket}`;
        if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
        buckets.get(bucketKey).push(node);
    }

    function snap(location) {
        if (!location || typeof location !== "object") {
            throw new TypeError("Invalid coordinate");
        }
        assertValidLatLng(location.lat, location.lng);

        if (allNodes.length === 0) {
            return {
                found: false,
                nodeId: null,
                snappedLocation: null,
                distanceKm: null,
                reason: "empty_graph"
            };
        }
        if (buckets.size === 0) {
            return {
                found: false,
                nodeId: null,
                snappedLocation: null,
                distanceKm: null,
                reason: "no_accessible_node"
            };
        }
        const nodes = [];
        const latBucket = Math.floor(location.lat / bucketSizeDeg);
        const lngBucket = Math.floor(location.lng / bucketSizeDeg);
        const latOffsetRadius = Math.ceil(
            maxDistanceKm / (110.574 * bucketSizeDeg)
        ) + 1;
        const lngOffsetRadius = Math.ceil(
            maxDistanceKm /
            (111.32 * Math.max(0.01, Math.cos(location.lat * Math.PI / 180)) *
                bucketSizeDeg)
        ) + 1;
        const searchArea = (latOffsetRadius * 2 + 1) *
            (lngOffsetRadius * 2 + 1);
        if (searchArea > buckets.size * 4) {
            for (const bucket of buckets.values()) nodes.push(...bucket);
        } else {
            for (let latOffset = -latOffsetRadius; latOffset <= latOffsetRadius; latOffset++) {
                for (let lngOffset = -lngOffsetRadius; lngOffset <= lngOffsetRadius; lngOffset++) {
                    const bucket = buckets.get(
                        `${latBucket + latOffset}:${lngBucket + lngOffset}`
                    );
                    if (bucket) nodes.push(...bucket);
                }
            }
        }
        if (nodes.length === 0) {
            return {
                found: false,
                nodeId: null,
                snappedLocation: null,
                distanceKm: null,
                reason: "outside_graph_extent"
            };
        }

        let nearest = null;
        for (const node of nodes) {
            const distanceKm = haversineKm(location.lat, location.lng, node.lat, node.lng);
            if (!nearest || distanceKm < nearest.distanceKm ||
                (distanceKm === nearest.distanceKm && node.id.localeCompare(nearest.nodeId) < 0)) {
                nearest = {
                    found: true,
                    nodeId: node.id,
                    snappedLocation: { lat: node.lat, lng: node.lng },
                    distanceKm,
                    reason: null
                };
            }
        }

        if (!nearest) {
            return {
                found: false,
                nodeId: null,
                snappedLocation: null,
                distanceKm: null,
                reason: "no_accessible_node"
            };
        }
        if (nearest.distanceKm > maxDistanceKm) {
            return {
                found: false,
                nodeId: null,
                snappedLocation: null,
                distanceKm: nearest.distanceKm,
                reason: "outside_maximum_snap_distance"
            };
        }
        return nearest;
    }

    return { snap, maxDistanceKm };
}

module.exports = { createCoordinateSnapper, isRestrictedEdge };
