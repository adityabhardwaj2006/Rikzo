# Phase 3 Day 14 — Benchmarks and Calibration

## Real OSM Dijkstra vs A*

40 reachable pairs, after 5 warm-up runs per algorithm:

| Algorithm | P50 | P90 |
|---|---:|---:|
| Dijkstra | 10.868 ms | 22.147 ms |
| A* | 10.108 ms | 31.121 ms |

There were **0 optimal-cost mismatches**. Timing is local, unasserted experiment data and will vary with machine load and runtime/JIT state.

## Real OSM ETA shortlisting

See [phase3-day12.md](./phase3-day12.md) for all K results. K=20 matches exhaustive ranking; smaller K trades compute for top-1 agreement and ETA regret.

## Circuity calibration comparison

For 40 reachable pairs, average circuity was 1.45995. Comparing estimates to GraphEta's assumed-speed model:

| Estimate | Mean absolute difference | Median | P90 |
|---|---:|---:|---:|
| Straight-line ETA | 113.74 sec | 101.22 sec | 184.15 sec |
| Circuity-calibrated ETA | 162.95 sec | 147.09 sec | 316.72 sec |

This comparison does not imply actual ETA accuracy. The reference itself uses OSM speed tags or a 20 km/h default, not observed traffic.

## Synthetic benchmark

The separate synthetic command `npm run phase3-benchmark` uses a 40-node graph, valid geometric edge lower bounds, 10 warmups and 100 measured searches:

- Dijkstra P50/P90: 0.051 / 0.111 ms
- A* P50/P90: 0.043 / 0.069 ms

These results are for that fixture only.
