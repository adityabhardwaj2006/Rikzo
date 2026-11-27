const fs = require("node:fs");
const zlib = require("node:zlib");
const { createGraph } = require("./graph.js");
const { haversineKm } = require("../geo.js");

const ROAD_TYPES = new Set([
    "primary", "primary_link", "secondary", "secondary_link",
    "tertiary", "tertiary_link", "unclassified", "residential",
    "living_street", "service", "road", "busway"
]);

function xmlAttribute(tag, name) {
    const match = tag.match(new RegExp(`\\b${name}="([^"]*)"`));
    return match ? match[1] : null;
}

function readOsmXml(filePath) {
    if (typeof filePath !== "string" || filePath.trim() === "") {
        throw new TypeError("OSM file path must be a non-empty string");
    }
    const content = fs.readFileSync(filePath);
    if (filePath.endsWith(".gz")) {
        return zlib.gunzipSync(content).toString("utf8");
    }
    return content.toString("utf8");
}

function parseOsmExtract(filePath) {
    const xml = readOsmXml(filePath);
    const nodes = new Map();
    for (const match of xml.matchAll(/<node\b([^>]*?)(?:\/>|>([\s\S]*?)<\/node>)/g)) {
        const attributes = match[1];
        const id = xmlAttribute(attributes, "id");
        const lat = Number(xmlAttribute(attributes, "lat"));
        const lng = Number(xmlAttribute(attributes, "lon"));
        if (id && Number.isFinite(lat) && Number.isFinite(lng)) {
            const tags = {};
            for (const tagMatch of (match[2] ?? "").matchAll(/<tag\b[^>]*\bk="([^"]*)"[^>]*\bv="([^"]*)"[^>]*\/?>/g)) {
                tags[tagMatch[1]] = tagMatch[2];
            }
            nodes.set(id, { id, lat, lng, tags });
        }
    }

    const ways = [];
    for (const match of xml.matchAll(/<way\b([^>]*)>([\s\S]*?)<\/way>/g)) {
        const wayAttributes = match[1];
        const wayBody = match[2];
        const wayId = xmlAttribute(wayAttributes, "id");
        if (!wayId) continue;
        const refs = Array.from(wayBody.matchAll(/<nd\b[^>]*\bref="([^"]+)"/g),
            refMatch => refMatch[1]);
        const tags = {};
        for (const tagMatch of wayBody.matchAll(/<tag\b[^>]*\bk="([^"]*)"[^>]*\bv="([^"]*)"[^>]*(?:\/?>)/g)) {
            tags[tagMatch[1]] = tagMatch[2];
        }
        ways.push({ id: wayId, refs, tags });
    }

    return { nodes, ways };
}

function parseMaxspeed(value) {
    if (typeof value !== "string") return null;
    const match = value.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)(?:\s*(km\/h|kmh|kph|mph))?$/);
    if (!match) return null;
    let speed = Number(match[1]);
    if (match[2] === "mph") speed *= 1.609344;
    return speed > 0 && speed <= 150 ? speed : null;
}

function isRestricted(tags) {
    for (const key of ["access", "motor_vehicle", "motorcar", "vehicle", "e_rickshaw"]) {
        const value = String(tags[key] ?? "").toLowerCase();
        if (["private", "no", "restricted"].includes(value)) return true;
    }
    return false;
}

function isAccessibleRoad(tags) {
    return ROAD_TYPES.has(tags.highway) && !isRestricted(tags);
}

function buildRoadGraph(filePath, options) {
    const parsed = parseOsmExtract(filePath);
    const graph = createGraph();
    const missingReferences = new Set();
    let waysKept = 0;
    let waysRejected = 0;
    let edgesCreated = 0;
    let zeroLengthEdges = 0;

    for (const node of parsed.nodes.values()) {
        graph.addNode(node);
    }

    for (const way of parsed.ways) {
        if (!isAccessibleRoad(way.tags)) {
            waysRejected++;
            continue;
        }
        waysKept++;
        const speed = parseMaxspeed(way.tags.maxspeed) ?? 20;
        const onewayValue = String(way.tags.oneway ?? "").toLowerCase();

        for (let i = 0; i < way.refs.length - 1; i++) {
            const fromId = way.refs[i];
            const toId = way.refs[i + 1];
            const from = parsed.nodes.get(fromId);
            const to = parsed.nodes.get(toId);
            if (!from || !to) {
                if (!from) missingReferences.add(fromId);
                if (!to) missingReferences.add(toId);
                continue;
            }
            const distanceKm = haversineKm(from.lat, from.lng, to.lat, to.lng);
            if (!Number.isFinite(distanceKm) || distanceKm <= 0) {
                zeroLengthEdges++;
                continue;
            }
            const edgeProperties = {
                distanceKm,
                speedKmh: speed,
                roadType: way.tags.highway,
                roadId: way.id,
                highway: way.tags.highway,
                oneway: way.tags.oneway ?? null,
                maxspeed: way.tags.maxspeed ?? null,
                "maxspeed:forward": way.tags["maxspeed:forward"] ?? null,
                "maxspeed:backward": way.tags["maxspeed:backward"] ?? null,
                access: way.tags.access ?? null,
                vehicle: way.tags.vehicle ?? null,
                motor_vehicle: way.tags.motor_vehicle ?? null,
                motorcar: way.tags.motorcar ?? null,
                e_rickshaw: way.tags.e_rickshaw ?? null,
                bridge: way.tags.bridge ?? null,
                tunnel: way.tags.tunnel ?? null,
                layer: way.tags.layer ?? null
            };
            const addEdge = (fromNode, toNode, direction) => {
                const directionalSpeed = parseMaxspeed(
                    direction === "forward"
                        ? way.tags["maxspeed:forward"]
                        : way.tags["maxspeed:backward"]
                );
                graph.addDirectedEdge(fromNode, {
                    to: toNode,
                    ...edgeProperties,
                    speedKmh: directionalSpeed ?? speed
                });
                edgesCreated++;
            };

            if (["-1", "reverse"].includes(onewayValue)) {
                addEdge(toId, fromId, "backward");
            } else if (["yes", "1", "true"].includes(onewayValue)) {
                addEdge(fromId, toId, "forward");
            } else {
                addEdge(fromId, toId, "forward");
                addEdge(toId, fromId, "backward");
            }
        }
    }

    return {
        graph,
        stats: {
            nodesParsed: parsed.nodes.size,
            waysParsed: parsed.ways.length,
            waysKept,
            waysRejected,
            edgesCreated,
            zeroLengthEdges,
            missingReferences: missingReferences.size,
            sourceFile: filePath,
            boundingBox: options?.boundingBox ?? null
        }
    };
}

module.exports = {
    ROAD_TYPES,
    parseOsmExtract,
    parseMaxspeed,
    isRestricted,
    isAccessibleRoad,
    buildRoadGraph
};
