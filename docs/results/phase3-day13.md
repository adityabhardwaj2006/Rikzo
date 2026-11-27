# Phase 3 Day 13 — Graph-Distance Eligibility and Circuity

## Graph-distance policy
Straight-line distance remains the H3 discovery and inexpensive geographic filter. Set `maxRoadPickupDistanceKm` and `graphEtaProvider` to gate otherwise eligible drivers by road distance. H3 radius expansion continues after road-distance rejections.

Set `graphGroupRouteChecks: true` to evaluate the selected pickup/dropoff route using road legs and the existing per-rider detour rule. The shortest straight-line legal route is checked first, with alternate legal stop orders considered until one is graph-feasible. This is opt-in to preserve existing behavior and avoid unexpected routing cost.

Unreachable roads are not accepted. Dispatch diagnostics report graph-distance checks, false accepts, false rejects, unreachable pairs, agreement, rates and filtered candidates.

## Real-data range experiment
Sample: 40 reachable origin/destination pairs in the largest strongly connected component; thresholds compare Haversine distance with road distance.

| Max distance | False accepts | False rejects | Agreement |
|---:|---:|---:|---:|
| 0.5 km | 1/40 (2.5%) | 0/40 (0%) | 97.5% |
| 1 km | 2/40 (5.0%) | 0/40 (0%) | 95.0% |
| 2 km | 7/40 (17.5%) | 0/40 (0%) | 82.5% |
| 5 km | 9/40 (22.5%) | 0/40 (0%) | 77.5% |

False accept means straight-line accepts but road distance exceeds the same threshold. No false rejects occurred in this sample. These rates are sample- and extract-specific, not fleet-population estimates.

## Circuity experiment
40 reachable pairs from the same largest component:

- Average: **1.4600**
- Median: **1.3888**
- P90: **1.7380**
- Minimum: **1.1792**
- Maximum: **2.2200**

Using average circuity as a straight-line ETA multiplier increased mean absolute difference from modelled GraphEta from **113.74 sec** to **162.95 sec** on this sample. The factor therefore is not adopted as a default calibration. Neither estimate is validated against observed traffic or trip times.
