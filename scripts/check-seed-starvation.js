const {
    generatePoissonRequests
} = require("../src/arrival-process.js");

const {
    formGroup,
    pairCompatible
} = require("../src/grouping.js");

const {
    bestDropRoute
} = require("../src/route-order.js");

const HUB = {
    lat: 28.6139,
    lng: 77.2090
};

const DURATION_MS = 60 * 60 * 1000;

const requests = generatePoissonRequests({
    durationMs: DURATION_MS,
    arrivalRatePerMinute: 5,
    seed: 42,
    anchor: HUB
});

const cfg = {
    hub: HUB,
    capacity: 4,
    minGroupSize: 2
};

const sorted = [...requests].sort(
    (a, b) => a.requestedAt - b.requestedAt
);

const oldest = sorted[0];
const remaining = sorted.slice(1);

const oldestHasPartner = remaining.some(rider => {
    const passengerCount =
        oldest.passengers + rider.passengers;

    return (
        pairCompatible(oldest, rider) &&
        passengerCount <= cfg.capacity &&
        bestDropRoute(HUB, [oldest, rider]) !== null
    );
});

const laterCompatiblePair = remaining.some((a, i) =>
    remaining.slice(i + 1).some(b =>
        pairCompatible(a, b) &&
        a.passengers + b.passengers <= cfg.capacity &&
        bestDropRoute(HUB, [a, b]) !== null
    )
);

console.log("Oldest request:", oldest.id);
console.log("Oldest request has a valid partner:", oldestHasPartner);
console.log("Later requests contain a valid pair:", laterCompatiblePair);

console.log(
    "Group with oldest seed:",
    formGroup(sorted, DURATION_MS, cfg)
);

console.log(
    "Group without oldest request:",
    formGroup(remaining, DURATION_MS, cfg)
);