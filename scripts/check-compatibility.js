const {
    generatePoissonRequests
} = require("../src/arrival-process.js");

const {
    pairCompatible
} = require("../src/grouping.js");

const {
    bestDropRoute
} = require("../src/route-order.js");

const HUB = {
    lat: 28.6139,
    lng: 77.2090
};

const requests = generatePoissonRequests({
    durationMs: 60 * 60 * 1000,
    arrivalRatePerMinute: 5,
    seed: 42,
    anchor: HUB,
    startTimeMs: 0
});

let compatiblePairs = 0;
let capacityValidPairs = 0;
let legalRoutePairs = 0;

for (let i = 0; i < requests.length; i++) {
    for (let j = i + 1; j < requests.length; j++) {
        const a = requests[i];
        const b = requests[j];

        if (!pairCompatible(a, b)) {
            continue;
        }

        compatiblePairs++;

        if (a.passengers + b.passengers > 4) {
            continue;
        }

        capacityValidPairs++;

        const route = bestDropRoute(HUB, [a, b]);

        if (route !== null) {
            legalRoutePairs++;
        }
    }
}

console.log("Generated requests:", requests.length);

console.log("Total possible pairs:",
    requests.length * (requests.length - 1) / 2
);

console.log("Compatible pairs:", compatiblePairs);
console.log("Capacity-valid pairs:", capacityValidPairs);
console.log("Pairs with legal routes:", legalRoutePairs);