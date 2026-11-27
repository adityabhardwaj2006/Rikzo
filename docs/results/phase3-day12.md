# Phase 3 Day 12 — ETA Providers and Dispatch

## Implemented
- StraightLineEta and GraphEta share a validated seconds/kilometres/route-node result contract.
- `rank()` accepts `etaProvider` and optionally `graphEtaProvider`; straight-line ETA stays the default.
- Graph ETA is evaluated only for the straight-line shortlist, with deterministic driver-ID tie-breaking.
- Unreachable shortlisted graph routes cannot be offered.
- Diagnostics include straight-line and graph ETA fields, graph calls, unreachable routes, shortlist size, and reranking time.
- Graph distance can additionally be enabled as a pickup eligibility constraint during H3 expansion.
- Group route graph-feasibility checks are available with `graphGroupRouteChecks`; the default remains unchanged.

## Real OSM shortlist experiment
Command: `npm run phase3-osm-experiments`

The deterministic experiment used 20 driver candidates and 20 pickup decisions in the largest strongly connected component of the imported OSM graph. Exhaustive ranking uses 400 route calls total.

| K | Calls | Calls/decision | Top-1 agreement | Mean regret (sec) | Decision P50/P90 (ms) |
|---:|---:|---:|---:|---:|---:|
| 1 | 20 | 1 | 35% | 19.0001 | 0.083 / 0.122 |
| 3 | 60 | 3 | 50% | 13.9547 | 0.092 / 0.315 |
| 5 | 100 | 5 | 60% | 10.1172 | 0.230 / 0.594 |
| 10 | 200 | 10 | 90% | 2.9637 | 0.882 / 1.413 |
| 20 | 400 | 20 | 100% | 0 | 2.076 / 2.993 |

These are model-vs-model route ETA results with OSM-derived geometry and assumed speeds, not real travel-time accuracy.

## Dispatch flow
H3 candidate discovery and existing driver eligibility are retained. Graph range checks occur on eligible candidates during radius expansion; expansion continues until enough graph-eligible candidates are found or the configured radius ladder is exhausted. Ranking then uses straight-line ETA and graph-reranks its shortlist.
