
const {
    haversineKm,
    bearingDeg,
    angleDiff
} = require("./geo.js");

const { bestDropRoute } = require("./route-order.js");

// Compatibility thresholds (provisional).
const MAX_BEARING_DIFFERENCE_DEG = 75;
const MAX_DESTINATION_SPREAD_KM = 2;
const TINY_TRIP_DISTANCE_KM = 0.05;


function getPassengerCount(group) {
    return group.reduce(
        (total, rider) => total + rider.passengers,
        0
    );
}

function getMinimumGroupSize(cfg) {
    return cfg?.minGroupPassengers ?? cfg?.minGroupSize;
}

function getMinimumSmallerGroup(cfg) {
    return cfg?.minSmallerGroup ?? cfg?.minGroupPassengers ?? cfg?.minGroupSize ?? 3;
}

function pairCompatible(a, b) {
    const distanceA = haversineKm(
        a.pickup.lat,
        a.pickup.lng,
        a.dropoff.lat,
        a.dropoff.lng
    );

    const distanceB = haversineKm(
        b.pickup.lat,
        b.pickup.lng,
        b.dropoff.lat,
        b.dropoff.lng
    );

    const destinationSpread = haversineKm(
        a.dropoff.lat,
        a.dropoff.lng,
        b.dropoff.lat,
        b.dropoff.lng
    );

    if (destinationSpread > MAX_DESTINATION_SPREAD_KM) {
        return false;
    }

    if (
        distanceA <= TINY_TRIP_DISTANCE_KM ||
        distanceB <= TINY_TRIP_DISTANCE_KM
    ) {
        return true;
    }

    const bearingA = bearingDeg(
        a.pickup.lat,
        a.pickup.lng,
        a.dropoff.lat,
        a.dropoff.lng
    );

    const bearingB = bearingDeg(
        b.pickup.lat,
        b.pickup.lng,
        b.dropoff.lat,
        b.dropoff.lng
    );

    return angleDiff(bearingA, bearingB) <=
        MAX_BEARING_DIFFERENCE_DEG;
}

// Every rider must be compatible with every other rider.
function groupCompatible(riders) {
    for (let i = 0; i < riders.length; i++) {
        for (let j = i + 1; j < riders.length; j++) {
            if (!pairCompatible(riders[i], riders[j])) {
                return false;
            }
        }
    }

    return true;
}


function formGroup(pool, now, cfg) {
    if (!Array.isArray(pool)) {
        throw new TypeError("Pool must be an array");
    }

    const minGroupSize = getMinimumGroupSize(cfg);

    if (
        !cfg ||
        !cfg.hub ||
        !Number.isInteger(minGroupSize) ||
        !Number.isInteger(cfg.capacity) ||
        minGroupSize < 1 ||
        cfg.capacity < minGroupSize
    ) {
        throw new TypeError("Invalid grouping configuration");
    }

    const sorted = pool
        .filter(rider => rider.requestedAt <= now)
        .sort((a, b) => a.requestedAt - b.requestedAt);


    let bestGroup = null;
    let bestRouteDistance = Infinity;

    // Try every rider as the starting seed.
    for (const seed of sorted) {
        if (seed.passengers > cfg.capacity) {
            continue;
        }

        let group = [seed];
        let occupiedSeats = seed.passengers;

        let currentRoute = bestDropRoute(cfg.hub, group, cfg);

        if (currentRoute === null) {
            continue;
        }

        // Keep adding the best compatible candidate.
        while (true) {
            let bestCandidate = null;
            let bestCandidateRoute = null;
            let smallestExtraDistance = Infinity;

            for (const candidate of sorted) {
                if (group.includes(candidate)) {
                    continue;
                }

                if (
                    occupiedSeats + candidate.passengers >
                    cfg.capacity
                ) {
                    continue;
                }

                const proposedGroup = [...group, candidate];

                if (!groupCompatible(proposedGroup)) {
                    continue;
                }

                const proposedRoute = bestDropRoute(
                    cfg.hub,
                    proposedGroup,
                    cfg
                );

                if (proposedRoute === null) {
                    continue;
                }

                const extraDistance =
                    proposedRoute.totalDistance -
                    currentRoute.totalDistance;

                if (extraDistance < smallestExtraDistance) {
                    smallestExtraDistance = extraDistance;
                    bestCandidate = candidate;
                    bestCandidateRoute = proposedRoute;
                }
            }

            if (bestCandidate === null) {
                break;
            }

            group.push(bestCandidate);
            occupiedSeats += bestCandidate.passengers;
            currentRoute = bestCandidateRoute;
        }

        // Compare this completed group with the best one so far.
        const totalPassengers = getPassengerCount(group);

        if (totalPassengers < minGroupSize) {
            continue;
        }

        const bestPassengerCount = bestGroup
            ? getPassengerCount(bestGroup)
            : 0;

        if (
            bestGroup === null ||
            totalPassengers > bestPassengerCount ||
            (
                totalPassengers === bestPassengerCount &&
                currentRoute.totalDistance < bestRouteDistance
            )
        ) {
            bestGroup = group;
            bestRouteDistance = currentRoute.totalDistance;
        }
    }

    return bestGroup;
}


const MS_PER_MINUTE = 60 * 1000;

function groupScore(group, route, now, cfg) {
    if (!Array.isArray(group) || group.length === 0) {
        throw new TypeError("Group must be a non-empty array");
    }

    if (
        !route ||
        !Number.isFinite(route.totalDistance) ||
        route.totalDistance < 0
    ) {
        throw new TypeError("Invalid route");
    }

    if (
        !Number.isFinite(now) ||
        !cfg ||
        !Number.isFinite(cfg.waitCostKmPerMinute) ||
        cfg.waitCostKmPerMinute < 0
    ) {
        throw new TypeError("Invalid scoring configuration");
    }

    // Calculate total waiting time of all riders.
    const totalWaitMs = group.reduce((total, rider) => {
        if (!Number.isFinite(rider.requestedAt)) {
            throw new TypeError("Invalid rider request time");
        }

        return total + Math.max(0, now - rider.requestedAt);
    }, 0);

    // Convert milliseconds into average waiting minutes.
    const averageWaitMinutes =
        totalWaitMs / group.length / MS_PER_MINUTE;

    // Convert waiting time into a kilometre-equivalent penalty.
    const waitingPenalty =
        averageWaitMinutes * cfg.waitCostKmPerMinute;

    return route.totalDistance + waitingPenalty;
}




function getSubsets(items) {
    const subsets = [];

    function build(index, current) {
        if (index === items.length) {
            if (current.length > 0) {
                subsets.push([...current]);
            }
            return;
        }

        // Option 1: Include this rider
        current.push(items[index]);
        build(index + 1, current);

        // Backtrack: remove the rider
        current.pop();

        // Option 2: Do not include this rider
        build(index + 1, current);
    }

    build(0, []);

    return subsets;
}

function exactBestPartition(pool, now, cfg) {
    if (!Array.isArray(pool)) {
        throw new TypeError("Pool must be an array");
    }

    if (pool.length > 10) {
        throw new RangeError("Exact partition supports at most 10 riders");
    }

    const minGroupSize = getMinimumGroupSize(cfg);

    if (!Number.isFinite(now) || !cfg || !cfg.hub ||
        !Number.isInteger(minGroupSize) ||
        !Number.isInteger(cfg.capacity) ||
        minGroupSize < 1 ||
        cfg.capacity < 1) {
        throw new TypeError("Invalid partition configuration");
    }

    // Riders that have not arrived yet cannot be grouped.
    const eligible = pool.filter(
        rider => rider.requestedAt <= now
    );

    const unarrived = pool.filter(
        rider => rider.requestedAt > now
    );

    let bestGroups = [];
    let bestUnassigned = [...unarrived];
    let bestAssignedCount = 0;
    let bestTotalScore = Infinity;

    function search(remaining, groups, assignedCount, totalScore) {
        // Every rider has been considered.
        if (remaining.length === 0) {
            const isBetter =
                assignedCount > bestAssignedCount ||
                (
                    assignedCount === bestAssignedCount &&
                    totalScore < bestTotalScore
                );

            if (isBetter) {
                bestAssignedCount = assignedCount;
                bestTotalScore = totalScore;
                bestGroups = groups.map(group => [...group]);
            }

            return;
        }

        // Take the first rider as our anchor.
        const first = remaining[0];

        // Option 1: Leave this rider unassigned.
        search(
            remaining.slice(1),
            groups,
            assignedCount,
            totalScore
        );

        // Other riders who could potentially join this group.
        const others = remaining.slice(1);

        // Generate every possible group containing the first rider.
        const subsets = getSubsets(others);

        for (const subset of subsets) {
            const candidateGroup = [first, ...subset];

            // Check minimum group size.
            const seats = getPassengerCount(candidateGroup);

            if (seats < minGroupSize) {
                continue;
            }



            if (seats > cfg.capacity) {
                continue;
            }

            // Check pairwise compatibility.
            if (!groupCompatible(candidateGroup)) {
                continue;
            }

            // Check route and detour constraints.
            const route = bestDropRoute(cfg.hub, candidateGroup, cfg);

            if (route === null) {
                continue;
            }

            // Calculate this group's score.
            const score = groupScore(
                candidateGroup,
                route,
                now,
                cfg
            );

            // Remove all riders in this group from the remaining pool.
            const selected = new Set(candidateGroup);

            const nextRemaining = remaining.filter(
                rider => !selected.has(rider)
            );

            search(
                nextRemaining,
                [...groups, candidateGroup],
                assignedCount + candidateGroup.length,
                totalScore + score
            );
        }
    }

    search(eligible, [], 0, 0);

    // Riders not included in any selected group are unassigned.
    const assignedRiders = new Set(bestGroups.flat());

    const unassigned = [
        ...bestUnassigned,
        ...eligible.filter(rider => !assignedRiders.has(rider))
    ];

    return {
        groups: bestGroups,
        unassigned,
        totalScore: bestTotalScore === Infinity ? 0 : bestTotalScore
    };
}



function decideFillPolicy(group, elapsedHoldSec, cfg) {
    if (!Array.isArray(group)) {
        throw new TypeError("Group must be an array");
    }

    const minGroupSize = getMinimumGroupSize(cfg);
    if (
        !cfg ||
        !Number.isInteger(cfg.capacity) ||
        !Number.isInteger(minGroupSize) ||
        !Number.isFinite(cfg.holdMaxSec) ||
        minGroupSize < 1 ||
        cfg.capacity < minGroupSize ||
        cfg.holdMaxSec < 0
    ) {
        throw new TypeError("Invalid fill policy configuration");
    }

    if (!Number.isFinite(elapsedHoldSec) || elapsedHoldSec < 0) {
        throw new TypeError("Invalid elapsed hold time");
    }

    if (group.length === 0) {
        return { action: "wait" };
    }

    const totalPassengers = getPassengerCount(group);

    if (
        !Number.isInteger(totalPassengers) ||
        group.some(rider =>
            !Number.isInteger(rider.passengers) ||
            rider.passengers < 1
        )
    ) {
        throw new TypeError("Invalid passenger count");
    }

    if (totalPassengers > cfg.capacity) {
        throw new RangeError("Group exceeds vehicle capacity");
    }

    // Full vehicle: dispatch immediately.
    if (totalPassengers === cfg.capacity) {
        return { action: "dispatch", mode: "full" };
    }

    // Only 3 or 4 passengers can be dispatched.
    if (totalPassengers >= 3) {
        if (elapsedHoldSec < cfg.holdMaxSec) {
            return { action: "wait" };
        }

        return { action: "dispatch", mode: "normal" };
    }

    // Below 3 passengers: wait for more bookings.
    if (elapsedHoldSec < cfg.holdMaxSec) {
        return { action: "wait" };
    }

    return { action: "cancel" };
}

module.exports = {
    pairCompatible,
    groupCompatible,
    formGroup,
    groupScore,
    exactBestPartition,
    decideFillPolicy
};
