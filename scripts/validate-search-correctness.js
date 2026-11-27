
const {
    bruteForceNearby,
    h3Nearby
} = require("../src/candidate-search.js");

function validateSearchCorrectness({
    registry,
    h3Index,
    lat,
    lng,
    radiusKm
}) {
    const bruteResults = bruteForceNearby(
        registry,
        lat,
        lng,
        radiusKm
    );

    const h3Results = h3Nearby(
        registry,
        h3Index,
        lat,
        lng,
        radiusKm
    );

    const bruteIds = new Set(
        bruteResults.map(driver => driver.id)
    );

    const h3Ids = new Set(
        h3Results.map(driver => driver.id)
    );

    const missingIds = [...bruteIds].filter(
        id => !h3Ids.has(id)
    );

    const extraIds = [...h3Ids].filter(
        id => !bruteIds.has(id)
    );

    const distancesMatch = bruteResults.every(
        (driver, index) => {
            const h3Driver = h3Results[index];

            return h3Driver &&
                driver.id === h3Driver.id &&
                Math.abs(
                    driver.distanceKm - h3Driver.distanceKm
                ) < 1e-9;
        }
    );

    const recall = bruteIds.size === 0
        ? 1
        : (bruteIds.size - missingIds.length) / bruteIds.size;

    const correct =
        missingIds.length === 0 &&
        extraIds.length === 0 &&
        distancesMatch &&
        bruteResults.length === h3Results.length;

    return {
        correct,
        recall,
        bruteForceCount: bruteResults.length,
        h3Count: h3Results.length,
        missingIds,
        extraIds,
        distancesMatch
    };
}

module.exports = {
    validateSearchCorrectness
};
