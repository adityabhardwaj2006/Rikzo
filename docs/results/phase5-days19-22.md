# Phase 5 (Days 19-22): Spatial index comparison

## Contract and implementations

`src/spatial-index.js` defines the structural contract: `insert(driver)`, `remove(id)`, `move(id, lat, lng)`, and `candidatesWithin(lat, lng, radiusKm)`. Search results contain sorted `candidateIds`, `regionsVisited`, and `candidatesScanned`. Candidate results are conservative: exact distance and driver eligibility checks remain the caller's responsibility.

- `SpatialGridIndex` uses a fixed 0.01-degree grid and wraps longitude at the antimeridian.
- `GeohashSpatialIndex` uses the in-repository base32 encoder, decoder, and eight-cell neighbour calculation (precision 6 by default). Search expands through neighbouring cells; the boundary test shows central-cell-only lookup would miss a nearby driver.
- `H3DriverIndex` now implements the same contract while retaining its existing `candidateSearch` and `candidateIds` compatibility methods.
- The same contract test suite runs against grid, geohash, H3, and RBush; it covers recall, insert/remove/move, invalid input, sorted/unique IDs, antimeridian, and polar searches.
- Geohash radius tests use an exact Haversine oracle at 1, 5, and 10 km. At Delhi, precision 6 expands across 49, 441, and 1,369 cells respectively, returning every exact match without falling back to all occupied buckets. Boundary, antimeridian, and polar cases are also checked against the oracle; polar searches may safely fall back to all occupied buckets when their longitude extent is large. The audit found no missed candidates, so the production radius-search algorithm did not need modification.

## Comparison dependencies and benchmark

Checked before installation: `npm view h3-js version` returned `4.5.0`; `npm view rbush version` returned `4.0.1`. `rbush@^4.0.1` is a development dependency and is used only by the comparison script. `h3-js@^4.5.0` remains a runtime dependency because the existing H3 index is used by dispatch; moving it to development dependencies would break that runtime path.

Run `npm run phase5-spatial-benchmarks`. Each index sees the same seeded dataset and query locations per workload: 5,000 drivers, 1 km query radius, 25 excluded warmup query executions, and five measured rounds of 200 queries (1,000 latency samples per index). Uniform and hotspot-clustered workloads use seeds 4201 and 4202. Candidate recall and average candidates scanned use the 200 unique locations and are compared against exact Haversine matches. Insert and move throughput are medians of five timed batches, after an excluded warmup batch; each move batch attempts all 5,000 moves. These repeated microbenchmark measurements still vary with runtime and host load.

| Workload | Index | Query p50/p90 (ms) | Insertions/s (median) | Moves/s (median) | Changed moves/batch | Avg. candidates scanned | Recall |
|---|---|---:|---:|---:|---:|---:|---:|
| Uniform | Grid | 0.1108 / 0.1371 | 2,058,566 | 1,917,423 | 5,000 | 373.60 | 100% |
| Uniform | Geohash | 0.2251 / 0.2532 | 1,477,287 | 1,327,772 | 5,000 | 441.84 | 100% |
| Uniform | H3 | 0.2109 / 0.3952 | 685,789 | 657,909 | 5,000 | 203.13 | 100% |
| Uniform | RBush | 0.0190 / 0.0253 | 925,141 | 559,869 | 5,000 | 60.67 | 100% |
| Clustered | Grid | 0.2348 / 0.2595 | 2,351,603 | 2,299,555 | 5,000 | 1,195.47 | 100% |
| Clustered | Geohash | 0.3417 / 0.3672 | 1,891,551 | 1,548,268 | 5,000 | 1,195.03 | 100% |
| Clustered | H3 | 0.3598 / 0.4087 | 726,511 | 655,498 | 5,000 | 1,153.58 | 100% |
| Clustered | RBush | 0.1972 / 0.2842 | 1,099,747 | 437,168 | 5,000 | 636.35 | 100% |

## Decision record

1. Keep H3 as the production index for compatibility; do not migrate dispatch based on synthetic-only timings.
2. Grid had the highest median insert/move throughput and lowest clustered p90 query latency.
3. RBush scanned the fewest candidates and had the lowest uniform p50/p90 and clustered p50 latency.
4. Geohash passed all shared correctness tests but did not lead on latency or candidate count in this run.
5. Every index achieved 100% recall on both fixed-seed workloads.
6. Reconsider a production backend change only after replaying representative traffic and measuring memory/concurrency.
7. Repeated microbenchmarks are directional measurements, not production guarantees.

## Validation

```sh
node --test test/geohash.test.js test/spatial-index-contract.test.js
npm run phase5-spatial-benchmarks
npm test
```
