
## Local projection accuracy

Compared the local equirectangular projection against
Haversine distance at approximately 28.6°N (Delhi) and
60°N, across four bearings.

The reported error is the maximum absolute difference
between projected Euclidean distance and Haversine distance.

| Latitude | Distance (km) | Maximum error (m) |
|---|---:|---:|
| 28.6°N | 0.1 | 0.000151 |
| 28.6°N | 0.5 | 0.003782 |
| 28.6°N | 1.0 | 0.015131 |
| 28.6°N | 2.0 | 0.060532 |
| 28.6°N | 5.0 | 0.378500 |
| 60.0°N | 0.1 | 0.000481 |
| 60.0°N | 0.5 | 0.012017 |
| 60.0°N | 1.0 | 0.048074 |
| 60.0°N | 2.0 | 0.192353 |
| 60.0°N | 5.0 | 1.203296 |

### Decision

The local projection has very small measured distance
error over the tested distances near Delhi. Error increases
with distance and latitude, so the projection is intended
for local calculations rather than large geographic areas.

## Simulator limitations

- **Simplified travel time:** Trips use straight-line route distance and a
  constant driver speed; this does not represent real Delhi traffic.
- **Synthetic demand:** Generated riders, pickup locations, and destinations do
  not represent measured passenger demand.
- **Simplified road network:** H3 locates candidate drivers, but the simulator
  does not use road-network routing or traffic-aware ETAs.
- **No battery or charging model:** Battery state and charging are intentionally
  outside the simulator's scope.

## Fallback behavior

The current simulator cancels groups that cannot meet the minimum group size
after the hold window. Solo fallback is not implemented; `soloRiders` and
`soloFallbackCount` remain compatibility fields and should remain zero in
simulation results.

## Baseline comparison

The three strategies were run with seed 42, 124 generated requests, the same
25-driver fleet, a 30-minute request window, 5-second ticks, and a 60-minute
maximum drain. Each strategy received the same generated request and initial
driver data, with independent mutable simulation state. Runtime measurements
disable per-tick invariant checks but retain final snapshot validation.

| Metric | Baseline A: no pooling, brute-force nearest | Baseline B: no pooling, H3 nearest | Rikzo: pooling, H3 ranked |
|---|---:|---:|---:|
| Served riders | 77 | 77 | 104 |
| Unserved riders | 47 | 47 | 20 |
| Average wait (min) | 0.05 | 0.05 | 2.93 |
| P90 wait (min) | 0.08 | 0.08 | 7.05 |
| Completed trips | 77 | 77 | 44 |
| Empty kilometres | 274.20 | 274.20 | 184.80 |
| Seat utilisation | 38.64% | 38.64% | 92.61% |
| Driver trip Gini | 0.4166 | 0.4166 | 0.4345 |
| Runtime (ms) | 786.51 | 95318.57 | 8638.98 |

These are measurements from a single local run and runtime is machine-dependent.
Offer outcomes are deterministic from the seed and stable request, driver, and
attempt identifiers. Exact outcome pairing is not possible when a pooled group
has different membership from individual baseline requests.
