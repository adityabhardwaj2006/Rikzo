
const { estimateSec } = require("../src/eta.js");

const driver = {
    id: "D101",
    lat: 28.6157,
    lng: 77.2090
};

const pickup = {
    lat: 28.6139,
    lng: 77.2090
};

const cfg = {
    assumedSpeedKmh: 20
};

const eta = estimateSec(driver, pickup, cfg);

console.log("Driver:", driver.id);
console.log("Estimated ETA:", eta, "seconds");
console.log("Estimated ETA:", (eta / 60).toFixed(2), "minutes");
