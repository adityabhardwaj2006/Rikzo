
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
