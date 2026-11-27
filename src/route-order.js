const {haversineKm} = require("./geo.js")

const MAX_RIDERS = 4;
const DETOUR_FACTOR = 1.6;
const DETOUR_ALLOWANCE_KM = 0.3

//We will generate all the possible order of riders
function getPermutations(riders){
    if(riders.length <=1 ) {
        return [riders.slice()]
    }

    const permutations = []

    for(let i=0;i<riders.length ; i++){
        const current = riders[i]
        const remaining = [
            ...riders.slice(0,i),
            ...riders.slice(i+1)
        ]

        const smallerPermutation = getPermutations(remaining)
        for(const permutation of smallerPermutation){
            permutations.push([current,...permutation])
        }
    }

    return permutations

}


function isGraphRouteFeasible(hub, route, riders, graphEtaProvider, options = {}) {
    if (!graphEtaProvider || typeof graphEtaProvider.estimate !== "function") {
        throw new TypeError("Invalid graph ETA provider");
    }

    const onboard = new Set();
    const inVehicleDistances = new Map(riders.map(rider => [rider, 0]));
    const directRoadDistances = new Map();
    const events = [
        ...route.pickupOrder.map(rider => ({ rider, location: rider.pickup, pickup: true })),
        ...route.order.map(rider => ({ rider, location: rider.dropoff, pickup: false }))
    ];
    let current = hub;
    let totalRoadDistanceKm = 0;

    for (const event of events) {
        const leg = graphEtaProvider.estimate(current, event.location, {
            includeRoute: false,
            objective: "distance"
        });
        if (!leg.found) return false;
        const distanceKm = leg.distanceKm;
        if (!Number.isFinite(distanceKm) || distanceKm < 0) {
            throw new TypeError("Graph ETA provider returned invalid route distance");
        }
        for (const rider of onboard) {
            inVehicleDistances.set(
                rider,
                inVehicleDistances.get(rider) + distanceKm
            );
        }
        totalRoadDistanceKm += distanceKm;
        current = event.location;
        if (event.pickup) {
            onboard.add(event.rider);
            const directLeg = graphEtaProvider.estimate(
                event.rider.pickup,
                event.rider.dropoff,
                { includeRoute: false, objective: "distance" }
            );
            if (!directLeg.found) return false;
            directRoadDistances.set(event.rider, directLeg.distanceKm);
        } else {
            onboard.delete(event.rider);
        }
    }

    if (
        Number.isFinite(options.maxGraphGroupRouteKm) &&
        totalRoadDistanceKm > options.maxGraphGroupRouteKm
    ) {
        return false;
    }

    for (const rider of riders) {
        const directDistance = directRoadDistances.get(rider);
        const maximumDistance = DETOUR_FACTOR * directDistance + DETOUR_ALLOWANCE_KM;
        if (inVehicleDistances.get(rider) > maximumDistance + 1e-9) {
            return false;
        }
    }
    return true;
}

function bestDropRoute(hub, riders, options = {}) {
    if (!Array.isArray(riders)) {
        throw new TypeError("Riders must be an array");
    }

    if (riders.length === 0) {
        return null;
    }

    if (riders.length > MAX_RIDERS) {
        throw new RangeError("At most four riders are supported");
    }

    haversineKm(hub.lat, hub.lng, hub.lat, hub.lng);

    const directDistances = new Map();
    const graphChecksEnabled = Boolean(
        options.graphEtaProvider &&
        (
            options.graphGroupRouteChecks === true ||
            Number.isFinite(options.maxGraphGroupRouteKm)
        )
    );
    const legalRoutes = [];

    for (const rider of riders) {
        if (
            !rider ||
            typeof rider !== "object" ||
            !rider.pickup ||
            !rider.dropoff
        ) {
            throw new TypeError(
                "Each rider must contain pickup and dropoff coordinates"
            );
        }

        const directDistance = haversineKm(
            rider.pickup.lat,
            rider.pickup.lng,
            rider.dropoff.lat,
            rider.dropoff.lng
        );

        directDistances.set(rider, directDistance);
    }

    // Generate all possible pickup orders.
    const pickupPermutations = getPermutations(riders);

    let bestRoute = null;
    let bestDistance = Infinity;

    // Try every pickup order.
    for (const pickupOrder of pickupPermutations) {

        // For this pickup order, try every drop-off order.
        const dropPermutations = getPermutations(riders);

        for (const dropOrder of dropPermutations) {
            const inVehicleDistances = new Map(
                riders.map(rider => [rider, 0])
            );

            const onboard = new Set();
            let current = hub;
            let totalDistance = 0;

            // First, collect riders in the selected pickup order.
            for (const rider of pickupOrder) {
                const legDistance = haversineKm(
                    current.lat,
                    current.lng,
                    rider.pickup.lat,
                    rider.pickup.lng
                );

                for (const passenger of onboard) {
                    inVehicleDistances.set(
                        passenger,
                        inVehicleDistances.get(passenger) + legDistance
                    );
                }

                totalDistance += legDistance;
                current = rider.pickup;
                onboard.add(rider);
            }

            // Next, drop riders in the selected drop-off order.
            for (const rider of dropOrder) {
                const legDistance = haversineKm(
                    current.lat,
                    current.lng,
                    rider.dropoff.lat,
                    rider.dropoff.lng
                );

                for (const passenger of onboard) {
                    inVehicleDistances.set(
                        passenger,
                        inVehicleDistances.get(passenger) + legDistance
                    );
                }

                totalDistance += legDistance;
                current = rider.dropoff;
                onboard.delete(rider);
            }

            // Check every passenger's detour limit.
            let legal = true;

            for (const rider of riders) {
                const directDistance = directDistances.get(rider);

                const maximumDistance =
                    DETOUR_FACTOR * directDistance +
                    DETOUR_ALLOWANCE_KM;

                if (
                    inVehicleDistances.get(rider) >
                    maximumDistance + 1e-9
                ) {
                    legal = false;
                    break;
                }
            }

            // Keep the shortest legal complete route.
            if (legal && totalDistance < bestDistance) {
                bestDistance = totalDistance;

                bestRoute = {
                    pickupOrder: [...pickupOrder],
                    order: [...dropOrder],
                    totalDistance
                };
            }
            if (legal && graphChecksEnabled) {
                legalRoutes.push({
                    pickupOrder: [...pickupOrder],
                    order: [...dropOrder],
                    totalDistance
                });
            }
        }
    }

    if (graphChecksEnabled) {
        legalRoutes.sort((a, b) => a.totalDistance - b.totalDistance);
        for (const route of legalRoutes) {
            if (isGraphRouteFeasible(
                hub,
                route,
                riders,
                options.graphEtaProvider,
                options
            )) {
                return route;
            }
        }
        return null;
    }

    return bestRoute;
}


function bestDropOrder(hub,riders){
    const result = bestDropRoute(hub,riders)
    return result? result.order : null
}

module.exports = {
    bestDropOrder,
    bestDropRoute,
    isGraphRouteFeasible
};


