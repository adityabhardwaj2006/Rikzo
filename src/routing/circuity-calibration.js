const { haversineKm } = require("../geo.js");

function percentile(values, fraction) {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.max(0, Math.ceil(sorted.length * fraction) - 1);
    return sorted[index];
}

function median(values) {
    return percentile(values, 0.5);
}

function calculateCircuitySamples(pairs, graphEta) {
    const samples = [];
    for (const pair of pairs) {
        const straightDistanceKm = haversineKm(
            pair.origin.lat,
            pair.origin.lng,
            pair.destination.lat,
            pair.destination.lng
        );
        if (straightDistanceKm <= 0) continue;
        const result = graphEta.estimate(
            pair.origin,
            pair.destination,
            { includeRoute: false }
        );
        if (result.found && result.distanceKm > 0) {
            samples.push({
                straightDistanceKm,
                roadDistanceKm: result.distanceKm,
                circuity: result.distanceKm / straightDistanceKm
            });
        }
    }
    return samples;
}

function summarizeCircuity(samples) {
    const values = samples.map(sample => sample.circuity);
    if (values.length === 0) {
        return {
            sampleCount: 0,
            average: null,
            median: null,
            p90: null,
            minimum: null,
            maximum: null
        };
    }
    return {
        sampleCount: values.length,
        average: values.reduce((sum, value) => sum + value, 0) / values.length,
        median: median(values),
        p90: percentile(values, 0.9),
        minimum: Math.min(...values),
        maximum: Math.max(...values)
    };
}

module.exports = {
    percentile,
    median,
    calculateCircuitySamples,
    summarizeCircuity
};
