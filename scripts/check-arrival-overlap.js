const {
    generatePoissonRequests
} = require("../src/arrival-process.js");

const {
    pairCompatible
} = require("../src/grouping.js");

const HUB = {
    lat: 28.6139,
    lng: 77.2090
};

const requests = generatePoissonRequests({
    durationMs: 60 * 60 * 1000,
    arrivalRatePerMinute: 5,
    seed: 42,
    anchor: HUB
});

const MAX_WAIT_MS = 120 * 1000;

let compatibleWithinWindow = 0;
let compatibleOutsideWindow = 0;

for (let i = 0; i < requests.length; i++) {
    for (let j = i + 1; j < requests.length; j++) {
        const a = requests[i];
        const b = requests[j];

        if (!pairCompatible(a, b)) {
            continue;
        }

        const timeDifference = Math.abs(
            a.requestedAt - b.requestedAt
        );

        if (timeDifference <= MAX_WAIT_MS) {
            compatibleWithinWindow++;
        } else {
            compatibleOutsideWindow++;
        }
    }
}

console.log("Compatible pairs within 120 seconds:",
    compatibleWithinWindow
);

console.log("Compatible pairs outside 120 seconds:",
    compatibleOutsideWindow
);