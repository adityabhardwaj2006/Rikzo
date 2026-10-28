
const { generateRequests } = require('../src/synthetic');

const requests = generateRequests({
    count: 5,
    seed: 42,
    anchor: {
        lat: 28.6219,
        lng: 77.0878
    }
});

console.log(JSON.stringify(requests, null, 2));
