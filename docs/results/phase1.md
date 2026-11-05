# Rikzo — Phase 1 Simulation Results

## 1. Overview

Phase 1 focuses on building and evaluating the ride-pooling engine for shared e-rickshaw rides.

The simulation models passengers arriving around a common hub over time. The engine attempts to group compatible ride requests while considering vehicle capacity, route distance, waiting time, and dispatch policies.

No real drivers or vehicles are involved in this phase. All requests are synthetically generated.

## 2. Simulation Configuration

| Parameter | Value |
|---|---:|
| Simulation duration | 60 minutes |
| Arrival model | Poisson distribution |
| Arrival rate | 5 requests/minute |
| Random seed | 42 |
| Vehicle capacity | 4 passengers |
| Minimum group size | 2 requests |
| Minimum smaller group size | 2 requests |
| Maximum hold time | 180 seconds |
| Fallback policy | Solo dispatch |
| Maximum bearing difference | 75° |
| Maximum destination spread | 2 km |

## 3. Simulation Results

The simulation generated 307 ride requests over 60 simulated minutes.

| Metric | Result |
|---|---:|
| Generated requests | 307 |
| Dispatched groups | 100 |
| Dispatched riders | 213 |
| Waiting riders | 0 |
| Active groups remaining | 0 |
| Fill rate | 88.25% |
| Average waiting time | 1.30 minutes |
| P95 waiting time | 3.01 minutes |
| Average group size | 2.13 requests |
| Average detour | 0.52 km |
| Average detour ratio | 1.17 |
| Solo fallbacks | 94 |
| Cancellations | 0 |

## 4. Understanding the Results

### Vehicle Fill Rate

The simulation achieved an 88.25% fill rate.

This represents the percentage of available passenger seats occupied across dispatched groups. It is calculated using:

`Occupied passenger seats / Total available passenger seats`

### Average Group Size

The average group size was 2.13 requests per dispatched group.

The initial target is approximately 3 requests per group. The current result shows that there is still room to improve pooling efficiency.

Note that a ride request can contain multiple passengers, so request count and passenger count are different measurements.

### Waiting Time

- Average waiting time: 1.30 minutes.
- 95th percentile waiting time: 3.01 minutes.

These results indicate that requests are generally being processed without excessive waiting in this simulation.

### Detour

The average detour was 0.52 km, with an average detour ratio of 1.17.

This means the pooling engine is allowing shared rides while attempting to keep additional travel distance reasonable.

### Solo Fallbacks

There were 94 solo fallbacks.

These occur when a request cannot form a sufficiently large group within the configured waiting period. The fallback policy allows such requests to proceed individually rather than waiting indefinitely.

## 5. Observations

1. The engine successfully processed all generated requests.
2. No requests remained waiting or in active groups after the simulation completed.
3. The vehicle fill rate reached 88.25%.
4. Average waiting time remained relatively low.
5. Average group size is below the desired target of approximately 3 requests.
6. Solo fallback remains an area for future improvement.

## 6. Current Limitations

- The simulation uses synthetic passenger requests rather than real user data.
- Only one common hub is simulated.
- There are no real drivers or live vehicle locations.
- Travel distances are calculated using geographical coordinates, not live road-network traffic.
- The grouping algorithm uses configured compatibility thresholds and a limited search space.
- Results depend on the selected simulation parameters and random seed.

## 7. Conclusion

Phase 1 successfully establishes the core ride-pooling simulation engine for Rikzo.

It can generate time-based ride requests, identify compatible passengers, form groups, calculate valid routes, enforce vehicle capacity, make dispatch decisions, and evaluate performance.

The current implementation provides a working foundation for future improvements and integration with an Android-based map simulation.

Further optimization of group size and solo fallback frequency can be explored in later phases without complicating the current implementation.