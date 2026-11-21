
const { rank } = require("../src/ranking.js");

const group = [
    {
        id: "R1",
        passengers: 2,
        pickup: {
            lat: 28.6139,
            lng: 77.2090
        },
        dropoff: {
            lat: 28.6200,
            lng: 77.2150
        }
    }
];

const drivers = [
    {
        id: "D103",
        lat: 28.6200,
        lng: 77.2090,
        capacity: 4
    },
    {
        id: "D101",
        lat: 28.6145,
        lng: 77.2090,
        capacity: 3
    },
    {
        id: "D102",
        lat: 28.6150,
        lng: 77.2090,
        capacity: 2
    }
];

const cfg = {
    assumedSpeedKmh: 20,
    maxEtaSec: 600,
    weights: {
        eta: 0.8,
        capacityFit: 0.2
    }
};

const result = rank(
    drivers,
    group,
    Date.now(),
    cfg
);

console.log("========== DRIVER RANKING ==========");

for (const item of result) {
    console.log({
        driverId: item.driverId,
        score: item.totalScore.toFixed(2),
        eta: item.etaSec,
        breakdown: item.breakdown
    });
}
