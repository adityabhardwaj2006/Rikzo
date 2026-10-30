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

function bestDropRoute(hub,riders){
    if(!Array.isArray(riders)){
        throw new TypeError("Riders must be an array")
    }

    if (riders.length === 0) {
        return null;
    }

    if (riders.length > MAX_RIDERS) {
        throw new RangeError('At most four riders are supported');
    }

    haversineKm(hub.lat,hub.lng,hub.lat,hub.lng,)

    //We will now calculate each rider direct distance
    const directDistances = new Map();
    for(const rider of riders){
        if (!rider || typeof rider !== 'object' ||
            !rider.pickup || !rider.dropoff) {
            throw new TypeError(
                'Each rider must contain pickup and dropoff coordinates'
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
    const permutations = getPermutations(riders);

    let bestOrder = null;
    let bestDistance = Infinity;

    for (const order of permutations) {
        const inVehicleDistances = new Map(
            riders.map(rider => [rider, 0])
        );

        const onboard = new Set();
        let current = hub;
        let totalDistance = 0;

        // Pick up riders in their original input order.
        for (const rider of riders) {
        //This is the distance from vehicle curr position to rider location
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

        // Drop off riders in the candidate order.
        for (const rider of order) {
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

        // Reject the route if any passenger experiences too much detour.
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

        if (legal && totalDistance < bestDistance) {
            bestDistance = totalDistance;
            bestOrder = order;
        }
    }

    if(bestOrder==null){
        return null;
    }else{
        return {
            order : bestOrder,
            totalDistance : bestDistance
        }
    }
}

function bestDropOrder(hub,riders){
    const result = bestDropRoute(hub,riders)
    return result? result.order : null
}

module.exports = {
    bestDropOrder,
    bestDropRoute
};


