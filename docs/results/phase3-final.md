# Phase 3 Final Audit

## Routing and ETA

- Dijkstra supports fastest-time by default and shortest-distance as an explicit objective.
- A* uses Haversine distance divided by maximum edge speed for travel time, or Haversine distance for distance. This is admissible when road edge lengths are not shorter than their geodesic endpoint distance.
- Bellman-Ford is a comparison oracle.
- Binary Min Heap is used by Dijkstra and A*, supporting duplicate entries and stale-entry checks.
- H3 remains the fast candidate discovery layer. Graph routing only follows spatial discovery; graph ETA is applied to shortlisted drivers unless graph-distance eligibility is explicitly enabled.
- Dijkstra/A*: O((V+E) log V); Bellman-Ford: O(VE).

## OSM source and extract

- Source: Geofabrik northern-zone India OSM PBF, clipped locally.
- Retained file: `data/osm/delhi-bounded.osm.gz` (2.6 MB, unchanged during the final implementation work).
- Source date observed in object timestamps: latest 2026-11-26.
- Requested extraction bbox for the file: `77.19,28.60,77.25,28.65`.
- Clipping strategy: `complete_ways`.
- Actual object-coordinate bounds reported by `osmium fileinfo`: `(76.9684979,28.5666574,77.2873035,29.4325709)`. The RRTS proposed railway way and several other non-road ways extend beyond the box. Highway-road ways are inside the requested bbox.
- The extract has 105,298 nodes, 17,069 ways and 753 relations. The importer parses all 105,298 nodes, identifies 1,070 `highway`-tagged nodes, imports 3,779 accessible road ways into 33,330 directed edges and reports zero missing references.
- The largest strongly connected component has 16,984 nodes; total SCC count is 87,804, including many isolated OSM nodes/non-routed objects.
- Attribution/licence: © OpenStreetMap contributors, ODbL.

Recommended future compact road-only clipping from the already available source PBF:

```bash
osmium tags-filter northern-zone.osm.pbf w/highway \
  -o delhi-highways.osm.pbf
osmium extract -b 77.10,28.55,77.28,28.70 \
  -s complete_ways -S relations=false \
  delhi-highways.osm.pbf -o delhi-road-bounded.osm.pbf \
  --set-bounds
```

No PBF download or existing dataset rewrite is part of the final work in this phase.

## Real-data experiments

Run all deterministic OSM experiments with:

```bash
npm run phase3-osm-experiments
```

- Dijkstra vs A*: 40 reachable pairs, 5 warmups each, 0 optimal-cost mismatches; P50/P90 values are in [phase3-day14.md](./phase3-day14.md).
- Shortlisting: 20 candidates × 20 decisions; K values 1, 3, 5, 10, 20. Full output and measured regret/agreement/timings are in [phase3-day12.md](./phase3-day12.md).
- Graph vs straight-line range comparisons: 40 pairs, thresholds 0.5, 1, 2, 5 km. Observed false accepts range from 2.5% to 22.5%; false rejects 0% in this sample.
- Circuity from 40 reachable pairs: average 1.4600, median 1.3888, P90 1.7380, min 1.1792, max 2.2200.
- Circuity-adjusted ETA was worse than straight-line ETA against the graph's modelled speeds in this sample. It is not enabled as a default.
- These are OSM topology/model comparisons, not empirical real-world travel-time accuracy.

## Final status checklist

- **IMPLEMENTED AND TESTED:** Dijkstra, A*, Bellman-Ford; 200 seeded Dijkstra/Bellman-Ford comparisons; 500 A*/Dijkstra comparisons; ETA provider contract/injection; graph shortlist reranking; no-route offer exclusion; H3 pickup road-distance eligibility; opt-in graph group-route feasibility; coordinate node snapping; OSM parsing/building; real OSM route check; synthetic and OSM experiments; circuity/range reporting; full regression suite.
- **IMPLEMENTED BUT NOT FULLY VALIDATED:** Circuity-based ETA calibration (measured but not adopted); e-rickshaw access policy for every OSM jurisdiction/tag; range rates as representative city/fleet statistics; GraphEta accuracy against observed ride durations.
- **DEFERRED:** Segment snapping/edge splitting; turn restrictions; traffic-aware speeds; large-region/city-wide performance certification; independent observed ETA validation.

## Limitations

- Snapping is to accessible graph nodes, not road segments; original GPS coordinates remain separate in the returned snap diagnostics.
- Speed tags/defaults are approximate. Missing/invalid speed defaults to 20 km/h.
- Turn restrictions are not represented.
- The imported extract's `complete_ways` object envelope extends outside the requested box because of non-highway way references; use the documented highway-only clipping command for a smaller follow-up extract.
