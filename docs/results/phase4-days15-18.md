# Phase 4 (Days 15-18): Batch assignment

## Implementation

- Added a rectangular Hungarian minimum-cost matcher. It first maximizes the number of eligible group-driver matches, then minimizes adjusted ETA cost. Missing group-driver pairs cannot be selected.
- Batch assignment is enabled by default through `batchAssignment`. Set it to `false` to use the arrival-order greedy policy for comparisons.
- The batch cost is:

  `ETA seconds - groupAgeWeight * group age in minutes - idleWeight * driver idle time in minutes`

  Both weights are in cost-seconds per minute. Group aging defaults to 30; idle weight defaults to 0. The assignment step uses all eligible candidate pairs within the configured search radii. Matched primary drivers are unique; their drivers are held out of other groups' cascades for that assignment window.
- Offer cascades continue through ranked alternatives. Each unanswered offer receives its own `offerTimeoutSec` deadline.
- `runSimulation` accepts scheduled rider cancellations as `cancellations: [{ requestId, at }]`, with `at` in milliseconds. Dissolving a group cancels that rider, returns the remaining riders to the waiting pool, and clears pending offers. If the group already has a trip, the trip is aborted and its driver is released before returning the remaining riders.
- Metrics include served percentage, maximum wait through actual trip start, the count and share of dispatch-ready groups receiving at least three offers, and driver-trip Gini including drivers with zero trips.

## Solver verification

`test/batch-assignment.test.js` checks the matching objective against brute force for generated matrices through size seven, including negative costs. Explicit tests cover both rectangular directions, ineligible pairs, maximum-cardinality matching, and malformed costs. The maximum-cardinality bonus ensures one additional eligible match is preferred over any cost reduction in a smaller matching.

`test/phase4.test.js` verifies that positive idle weight can select a longer-idle driver over a faster driver, and that group aging can select an older group over a faster newcomer. This aging policy is a relative cost preference, not an unconditional service guarantee: an older group wins once its accumulated age credit exceeds the competing ETA disadvantage, provided it has an eligible driver.

## Metric definitions

- Served percentage is completed unique request IDs divided by all registered request states.
- Maximum wait is the maximum request-arrival-to-`trip_started` time among served requests. For compatibility with results missing a matching `trip_started` event, the metric falls back to the group's `dispatchedAt`.
- Driver-trip Gini counts completed trips by every `result.driverIds` entry, including zero-trip drivers.
- The experiment reports both `groupsNeedingThreePlusOffers` (count) and `groupsNeedingThreePlusOffersPercent` (percentage of dispatch-ready groups). The metric API stores the percentage as a fraction in `shareGroupsNeedingThreePlusOffers`.

## Reproducible fairness experiment

Run:

```sh
npm run phase4-experiments
```

The fixed-seed synthetic workload has 24 requests forming eight compatible three-rider groups in one dispatch window, three available drivers, a configured 15-minute request window (all requests arrive at time zero), 5-second ticks, and up to 60 minutes of drain. Each scenario uses the same workload and driver positions. The offer timeout is 15 seconds; the group-age weight is 30. Acceptance probabilities are 0.9, 0.7, and 0.5. Idle weight 0 is compared with 30 seconds of cost reduction per idle minute.

| Assignment | Accept probability | Idle weight | Served | Max wait (min) | Driver-trip Gini | Groups with 3+ offers (count) | Groups with 3+ offers (%) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Greedy arrival | 0.9 | 0 | 100% | 37.50 | 0.0833 | 0 | 0% |
| Hungarian | 0.9 | 0 | 100% | 45.25 | 0.0833 | 1 | 12.5% |
| Greedy arrival | 0.9 | 30 | 100% | 37.50 | 0.0833 | 0 | 0% |
| Hungarian | 0.9 | 30 | 100% | 45.25 | 0.0833 | 1 | 12.5% |
| Greedy arrival | 0.7 | 0 | 100% | 38.17 | 0.0833 | 0 | 0% |
| Hungarian | 0.7 | 0 | 100% | 45.25 | 0.0833 | 1 | 12.5% |
| Greedy arrival | 0.7 | 30 | 100% | 38.17 | 0.0833 | 0 | 0% |
| Hungarian | 0.7 | 30 | 100% | 45.25 | 0.0833 | 1 | 12.5% |
| Greedy arrival | 0.5 | 0 | 100% | 38.58 | 0.0833 | 5 | 62.5% |
| Hungarian | 0.5 | 0 | 100% | 52.17 | 0.0833 | 3 | 37.5% |
| Greedy arrival | 0.5 | 30 | 100% | 38.58 | 0.0833 | 5 | 62.5% |
| Hungarian | 0.5 | 30 | 100% | 52.17 | 0.0833 | 3 | 37.5% |

Served percentage is completed requests divided by generated requests. Maximum wait is the longest request-to-trip-start interval among served requests. Gini includes all three drivers, including any with zero trips. The three-plus-offer percentage is among the eight dispatch-ready groups.

## Findings and caveats

- Both policies served all requests in this small scenario and had equal trip-count Gini, but Hungarian matching did **not** minimize maximum rider wait here. Its maximum wait was 7.08, 7.75, and 13.59 minutes higher than greedy at acceptance probabilities 0.7, 0.9, and 0.5, respectively.
- Hungarian minimizes the sum of adjusted pickup ETA, not maximum wait or trip completion time. In the first assignment window, greedy starts G1/G2/G3 with route distances of about 4.46/7.83/4.86 km, while Hungarian starts G2/G4/G6 at about 7.49/7.89/7.49 km. The longer initial trips keep drivers occupied, delaying later groups; this workload therefore exposes a mismatch between the solver's objective and maximum-wait metric, not a Hungarian correctness failure.
- Offer-cascade shares are sensitive to the seeded response sequence. Hungarian had a higher three-plus-offer share at acceptance 0.9 and 0.7, but a lower share at 0.5.
- `idleWeight` is subtracted from ETA cost as `weight * idleMinutes`; its unit is seconds of cost reduction per idle minute, so positive values favor drivers who have been idle longer. Across the baseline experiment, changing the weight from 0 to 30 left all reported metrics unchanged. The diagnostic explains the result: in nearly every Hungarian assignment window, every candidate driver was matched, making the driver-only idle discounts constant across feasible full-cardinality assignments. At acceptance 0.7, one window had one group and two eligible drivers; the chosen driver changed from D02 at weight 0 to D03 at weight 30, but aggregate metrics did not change.
- `groupAgeWeight` is subtracted as `weight * groupAgeMinutes`, favoring older groups. The experiment has zero age spread in every Hungarian assignment window because all groups become dispatch-ready together and were created at the same time. It therefore does not measure relative aging sensitivity; the deterministic competing-group test covers that behavior.
- This is one deterministic synthetic scenario, not a statistical or production conclusion. More seeds, realistic traffic/ETA observations, and operational cancellation events are needed before tuning weights or asserting Hungarian is universally better.

## Validation

```sh
node --test test/batch-assignment.test.js test/phase4.test.js
npm run phase4-experiments
npm test
```
