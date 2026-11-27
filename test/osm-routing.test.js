const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");

const {
    buildRoadGraph,
    parseOsmExtract,
    parseMaxspeed,
    isAccessibleRoad
} = require("../src/routing/osm-import.js");
const { createCoordinateSnapper } = require("../src/routing/coordinate-snapper.js");
const { dijkstra } = require("../src/routing/dijkstra.js");

const extractPath = path.join(
    __dirname,
    "..",
    "data",
    "osm",
    "delhi-bounded.osm.gz"
);

test("imports the bounded central Delhi OSM extract", () => {
    const parsed = parseOsmExtract(extractPath);
    const imported = buildRoadGraph(extractPath, {
        boundingBox: {
            south: 28.60,
            west: 77.19,
            north: 28.65,
            east: 77.25
        }
    });
    assert.ok(imported.graph.nodeCount > 1000);
    assert.ok(imported.graph.edgeCount > 1000);
    assert.ok(imported.stats.waysKept > 100);
    assert.equal(parsed.nodes.size, 105298);
    assert.equal(
        [...parsed.nodes.values()].filter(node => node.tags.highway).length,
        1070
    );
    assert.equal(imported.stats.missingReferences, 0);
});

test("snaps real Delhi coordinates and demonstrates a reachable route", () => {
    const graph = buildRoadGraph(extractPath).graph;
    const snapper = createCoordinateSnapper(graph, { maxDistanceKm: 0.5 });
    const origin = snapper.snap({ lat: 28.6139, lng: 77.2090 });
    const destination = snapper.snap({ lat: 28.6140, lng: 77.2100 });
    assert.equal(origin.found, true);
    assert.equal(destination.found, true);

    const result = dijkstra(graph, origin.nodeId, destination.nodeId, "time");
    assert.equal(result.found, true);
    assert.ok(result.route.length >= 2);
    assert.ok(result.totalDistanceKm > 0);
});

test("OSM import preserves tagged nodes, one-way ways, restrictions and valid speed defaults", () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), "rikzo-osm-test-"));
    const file = path.join(directory, "fixture.osm");
    fs.writeFileSync(file, `<?xml version="1.0"?>
<osm version="0.6">
  <node id="1" lat="28.61" lon="77.20"><tag k="highway" v="traffic_signals"/></node>
  <node id="2" lat="28.62" lon="77.21"/>
  <node id="3" lat="28.63" lon="77.22"/>
  <node id="4" lat="28.64" lon="77.23"/>
  <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="999"/>
    <tag k="highway" v="residential"/><tag k="oneway" v="yes"/>
    <tag k="maxspeed" v="30 mph"/><tag k="bridge" v="yes"/>
  </way>
  <way id="11"><nd ref="2"/><nd ref="3"/>
    <tag k="highway" v="residential"/><tag k="maxspeed" v="30"/>
    <tag k="maxspeed:forward" v="40"/><tag k="maxspeed:backward" v="20"/>
  </way>
  <way id="12"><nd ref="3"/><nd ref="4"/>
    <tag k="highway" v="primary"/><tag k="access" v="private"/>
  </way>
</osm>`);

    try {
        const parsed = parseOsmExtract(file);
        const imported = buildRoadGraph(file);
        assert.equal(parsed.nodes.get("1").tags.highway, "traffic_signals");
        assert.equal(imported.graph.edgeCount, 3);
        assert.equal(imported.stats.missingReferences, 1);
        assert.equal(imported.stats.waysRejected, 1);
        assert.ok(Math.abs(parseMaxspeed("30 mph") - 48.28032) < 1e-10);
        assert.equal(parseMaxspeed("signals"), null);
        assert.equal(isAccessibleRoad({ highway: "residential", access: "private" }), false);
        assert.equal(isAccessibleRoad({ highway: "motorway" }), false);

        const edge = imported.graph.getNeighbors("1")[0];
        assert.equal(edge.to, "2");
        assert.equal(edge.speedKmh, 48.28032);
        assert.equal(edge.bridge, "yes");
        assert.equal(edge.oneway, "yes");
        assert.equal(imported.graph.getNeighbors("2").length, 1);
        assert.equal(imported.graph.getNeighbors("2")[0].speedKmh, 40);
        assert.equal(imported.graph.getNeighbors("3")[0].speedKmh, 20);
        assert.equal(imported.graph.getNeighbors("3")[0]["maxspeed:backward"], "20");
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
});
