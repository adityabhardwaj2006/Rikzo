# Rikzo Phase 2 - Day 10 Search Benchmark

## Goal

Compare H3 candidate search with the brute-force reference for a repeated
fixed pickup point and for a reproducible set of changing pickup points.
Correctness is checked before any performance timing.

## Method

- Runtime: Node.js v24.14.0; H3 resolution 9.
- Hub: Delhi (28.6139, 77.2090); search radius: 2 km.
- Fleet sizes: 1,000, 10,000, 50,000, and 100,000 drivers.
- The same deterministic fleet (seed 42, generated within 10 km of the hub)
  is used for both algorithms in each fleet-size run.
- Fixed scenario: one query at the hub.
- Variable scenario: 100 reproducible query coordinates, generated with seed
  20261010 uniformly over an 8 km disk around the hub.
- Before timing, the brute-force and H3 results are compared by ordered IDs
  and distances (tolerance `1e-9`) for the fixed query and all 100 variable
  queries in every fleet. That is 404 fleet/query comparisons.
- The fixture and H3 index are built before search timing. Diagnostics are
  gathered separately from timed calls.
- Each scenario has 100 measured iterations. The fixed query has 20 warmups;
  the variable query cycles through all 100 locations for warmup and again for
  measurement. Both scenarios therefore measure warm-cache behavior. The
  variable scenario changes coordinates on every measured call; it does not
  measure cold, never-before-seen H3 locations.
- The 100K fleet's H3 cache holds the tested query disks in this run.

Correctness passed for all 404 comparisons: no missing IDs, no extra IDs,
matching ordered distances, and 100% recall. This result is limited to the
synthetic fleet and tested locations/radius above; it is not a proof of
universal H3 correctness.

## Fixed-location results

Latency is milliseconds; throughput is operations/second. H3 work counters
are per-query averages (the fixed scenario has one query).

| Drivers | Brute P50/P90/P99 | Brute ops/s | H3 P50/P90/P99 | H3 ops/s | H3 candidates | H3 exact distance checks | Occupied cells traversed | Recall |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 0.099 / 0.107 / 0.115 | 9,768 | 0.059 / 0.060 / 0.065 | 16,893 | 98 | 85 | 841 | 100% |
| 10,000 | 0.995 / 1.026 / 1.518 | 985 | 0.552 / 0.569 / 0.721 | 1,784 | 943 | 738 | 2,838 | 100% |
| 50,000 | 5.501 / 7.444 / 9.222 | 170 | 3.013 / 3.403 / 4.115 | 320 | 4,738 | 3,744 | 2,954 | 100% |
| 100,000 | 10.830 / 14.239 / 15.041 | 84 | 7.204 / 7.624 / 8.372 | 140 | 9,482 | 7,556 | 2,959 | 100% |

## Variable-location results

The same fixed fleet and radius are used. H3 candidate, exact-check, and
occupied-cell values are averages over the 100 locations.

| Drivers | Brute P50/P90/P99 | Brute ops/s | H3 P50/P90/P99 | H3 ops/s | H3 candidates | H3 exact distance checks | Occupied cells traversed | Recall |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 0.100 / 0.111 / 0.125 | 9,734 | 0.079 / 0.086 / 0.093 | 12,633 | 92.3 | 74 | 841 | 100% |
| 10,000 | 1.006 / 1.032 / 1.610 | 975 | 0.601 / 0.647 / 0.732 | 1,654 | 923.5 | 742 | 2,838 | 100% |
| 50,000 | 5.527 / 8.807 / 10.249 | 164 | 3.364 / 3.746 / 4.070 | 293 | 4,613.7 | 3,685 | 2,954 | 100% |
| 100,000 | 10.820 / 14.013 / 14.935 | 82 | 7.201 / 7.687 / 8.005 | 139 | 9,252.7 | 7,409 | 2,959 | 100% |

`H3 candidates` counts all IDs returned by the spatial candidate stage,
including unavailable drivers. `H3 exact distance checks` counts candidate
drivers whose status is available and for whom Haversine distance is checked.
`Occupied cells traversed` is the number of non-empty cell buckets in the
index; the current candidate search visits each bucket when collecting
candidates. The query's grid disk contains 271 cells on average in these runs.
Brute force scans every fleet record and calculates exact distances only for
available drivers (79,982 checks at 100K).

## Analysis and limitations

- H3 had lower P50 latency and higher measured throughput in all tested
  scenarios and fleet sizes. At 100K, the P50 improvement was about 1.50x for
  both the fixed and changing-location scenarios.
- The changing-location scenario was slower for H3 at 1K-50K in this run, but
  was effectively the same at 100K: H3 P50 was 7.204 ms fixed versus 7.201 ms
  variable. This small sample does not show a consistent variable-location
  penalty at the largest fleet size.
- H3 checks substantially fewer driver distances than brute force, but it does
  not avoid traversing the occupied-cell map: it visits 2,959 occupied buckets
  per query at 100K. That traversal, candidate allocation/sorting, exact
  Haversine checks, and final result sorting are likely remaining costs.
- No production H3 implementation or dispatch logic was changed. The measured
  benefit supports retaining the current behavior for now, but does not
  establish an optimal H3 resolution or dispatch threshold.
- These are single-run local measurements. Timing is machine- and runtime-
  dependent, and 100 samples provide limited tail-latency confidence. The
  variable workload uses 100 known locations with a warm grid-disk cache; new
  regions, other radii, driver distributions, update rates, and cold-cache
  behavior require separate measurement.

## Architecture explanation

1. `makeDrivers()` creates a seeded synthetic fleet. The benchmark fixture
   loads the same driver records into a registry and an H3 index.
2. The brute-force reference iterates the registry, filters to available
   drivers, computes Haversine distance, retains drivers within the radius,
   then sorts by distance and ID.
3. H3 maps each driver to a resolution-9 cell. A query maps the pickup point
   to an origin cell, chooses a conservative grid-disk radius, gathers
   candidate IDs from the index, then uses the same exact Haversine filter and
   result ordering. H3 is a candidate-reduction stage, not the final distance
   test.
4. The validator compares the complete ordered outputs before timing. The
   benchmark then times search calls only; fixture construction and the
   diagnostic counts are outside the timed operations.

## Interview questions and answers

**Why use H3 instead of scanning every driver?**  
Brute force does work proportional to the whole fleet for every request. H3
spatially groups drivers so a query can narrow the candidates first. In this
tested run, H3 reduced exact distance checks from 79,982 to about 7,409 at
100K and had lower P50 latency. The index adds memory and update costs, so the
trade-off should be measured under real traffic and driver movement.

**Does H3 decide whether a driver is within 2 km?**  
No. H3 finds a conservative candidate set. Exact Haversine distance and the
requested radius determine inclusion; results are then consistently ordered.

**How was correctness established?**  
For each fixed or generated query, brute force is the reference. The validator
compares ordered IDs and distances, reports missing and extra IDs, and
calculates recall. All 404 tested fleet/query comparisons passed. That is
evidence for these tested inputs, not a universal correctness guarantee.

**Why benchmark both a fixed point and changing points?**  
A repeated point represents a warm, popular pickup location. Cycling through
100 seeded coordinates tests whether spatial search remains useful as query
locations vary. This benchmark warms the whole set first, so it does not
represent cold-cache first visits.

**What is the current bottleneck?**  
Candidate collection walks every occupied cell bucket before filtering by the
query grid disk. At 100K that is 2,959 bucket visits per query, alongside
candidate sorting and exact distance calculations. A future optimization
should be justified with a separately measured change and must retain the
same correctness checks.

**What should not be claimed from this benchmark?**  
Do not claim universal 100% recall, production-scale throughput, a universally
optimal resolution, or traffic-aware ETA behavior. The fleet and query
locations are synthetic, this measures local search rather than end-to-end
dispatch, and the reported timing is a single local run.
