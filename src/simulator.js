const {
    formGroup,
    groupCompatible,
    decideFillPolicy
} = require("./grouping.js");

const {
    bestDropRoute
} = require("./route-order.js");


function simulateTime(durationMs, stepMs, onStep) {
    for (
        let currentTime = 0;
        currentTime <= durationMs;
        currentTime += stepMs
    ) {
        onStep(currentTime);
    }
}


function getArrivedRequests(requests, currentTime) {
    return requests.filter(
        request => request.requestedAt <= currentTime
    );
}


function tryAddRider(activeGroup, rider, cfg) {
    if (
        !activeGroup ||
        !Array.isArray(activeGroup.riders) ||
        !rider ||
        !cfg ||
        !cfg.hub
    ) {
        throw new TypeError("Invalid group, rider or configuration");
    }

    // Don't add the same request twice.
    if (
        activeGroup.riders.some(
            existing => existing.id === rider.id
        )
    ) {
        return false;
    }

    // Check passenger capacity.
    const occupiedSeats = activeGroup.riders.reduce(
        (total, existing) => total + existing.passengers,
        0
    );

    if (occupiedSeats + rider.passengers > cfg.capacity) {
        return false;
    }

    const proposedGroup = [
        ...activeGroup.riders,
        rider
    ];

    // Check compatibility with every group member.
    if (!groupCompatible(proposedGroup)) {
        return false;
    }

    // Check whether the new group has a legal route.
    const proposedRoute = bestDropRoute(
        cfg.hub,
        proposedGroup
    );

    if (proposedRoute === null) {
        return false;
    }

    // Addition is valid. Update the existing group.
    activeGroup.riders.push(rider);
    activeGroup.route = proposedRoute;

    return true;
}


function createActiveGroup(pool, now, cfg) {
    // Active groups can start with just one rider.
    const stagingCfg = {
        ...cfg,
        minGroupSize: 1
    };

    const riders = formGroup(pool, now, stagingCfg);

    if (!riders) {
        return null;
    }

    const route = bestDropRoute(cfg.hub, riders);

    return {
        riders,
        createdAt: now,
        route
    };
}

function evaluateActiveGroup(activeGroup, now, cfg) {
    if (!activeGroup || !Array.isArray(activeGroup.riders)) {
        throw new TypeError("Invalid active group");
    }

    const elapsedHoldSec = (now - activeGroup.createdAt) / 1000;

    return decideFillPolicy(
        activeGroup.riders,
        elapsedHoldSec,
        cfg
    );
}

function removeAssignedRiders(pool, assignedRiders) {
    const assignedIds = new Set(
        assignedRiders.map(rider => rider.id)
    );

    return pool.filter(
        rider => !assignedIds.has(rider.id)
    );
}

function tryJoinActiveGroup(activeGroups, rider, cfg) {
    let bestGroup = null;
    let bestUpdatedGroup = null;
    let smallestExtraDistance = Infinity;

    for (const group of activeGroups) {

        // Calculate the existing group's route.
        // This also handles groups whose route is null.
        const currentRoute = bestDropRoute(
            cfg.hub,
            group.riders
        );

        if (currentRoute === null) {
            continue;
        }

        // Create a temporary copy for testing.
        const trialGroup = {
            ...group,
            riders: [...group.riders],
            route: currentRoute
        };

        const added = tryAddRider(
            trialGroup,
            rider,
            cfg
        );

        if (!added) {
            continue;
        }

        // Calculate the extra distance caused by adding this rider.
        const extraDistance =
            trialGroup.route.totalDistance -
            currentRoute.totalDistance;

        if (extraDistance < smallestExtraDistance) {
            smallestExtraDistance = extraDistance;
            bestGroup = group;
            bestUpdatedGroup = trialGroup;
        }
    }

    if (bestGroup === null) {
        return null;
    }

    // Update only the group with the smallest extra distance.
    bestGroup.riders = bestUpdatedGroup.riders;
    bestGroup.route = bestUpdatedGroup.route;

    return bestGroup;
}


function processArrival(
    rider,
    waitingPool,
    activeGroups,
    now,
    cfg
){
    //First try joining existing group
    const joinedGroup = tryJoinActiveGroup(activeGroups,rider,cfg)
    if(joinedGroup){
        return {
            status : "grouped",
            group : joinedGroup
        }
    }
    //If no active group accept the ride then try
    //to make new group of waiting riders
    waitingPool.push(rider)
    const newGroup = createActiveGroup(waitingPool,now,cfg)
    if(newGroup){
        activeGroups.push(newGroup)

        const remainingPool = removeAssignedRiders(waitingPool,newGroup.riders)
    
        waitingPool.length = 0;
        waitingPool.push(...remainingPool)

        return {
            status : "grouped",
            group : newGroup
        }

    }

    return {
        status : "waiting",
        group : null
    }



}


function processActiveGroups(activeGroups, now, cfg) {
    const remainingGroups = [];
    const dispatchedGroups = [];
    const soloRiders = [];
    const cancelledRiders = [];

    for (const group of activeGroups) {
        const decision = evaluateActiveGroup(
            group,
            now,
            cfg
        );

        if (decision.action === "wait") {
            remainingGroups.push(group);
        }

        else if (decision.action === "dispatch") {
            dispatchedGroups.push({
                ...group,
                dispatchMode: decision.mode,
                dispatchedAt: now
            });
        }

        else if (decision.action === "solo_fallback") {
            soloRiders.push(...group.riders);
        }

        else if (decision.action === "cancel") {
            cancelledRiders.push(...group.riders);
        }
    }

    return {
        activeGroups: remainingGroups,
        dispatchedGroups,
        soloRiders,
        cancelledRiders
    };
}



function runSimulation({
    requests,
    durationMs,
    stepMs,
    cfg
}) {
    const waitingPool = [];
    let activeGroups = [];

    const dispatchedGroups = [];
    const soloRiders = [];
    const cancelledRiders = [];

    // Sort requests by arrival time.
    const sortedRequests = [...requests].sort(
        (a, b) => a.requestedAt - b.requestedAt
    );

    let nextRequestIndex = 0;

        // Continue processing after arrivals stop so active groups
        // can complete their hold windows.
        const drainDurationMs = cfg.holdMaxSec * 1000;
        const simulationEndTime = durationMs + drainDurationMs;

        simulateTime(simulationEndTime, stepMs, (now) => {

        // Process all requests that have arrived.
        while (
            nextRequestIndex < sortedRequests.length &&
            sortedRequests[nextRequestIndex].requestedAt <= now
        ) {
            const rider = sortedRequests[nextRequestIndex];

            processArrival(
                rider,
                waitingPool,
                activeGroups,
                rider.requestedAt,
                cfg
            );

            nextRequestIndex++;
        }

        // Check which active groups are ready to depart.
        const result = processActiveGroups(
            activeGroups,
            now,
            cfg
        );

        activeGroups = result.activeGroups;

        dispatchedGroups.push(...result.dispatchedGroups);
        soloRiders.push(...result.soloRiders);
        cancelledRiders.push(...result.cancelledRiders);
    });

    return {
        waitingPool,
        activeGroups,
        dispatchedGroups,
        soloRiders,
        cancelledRiders
    };
}


module.exports = {
    simulateTime,
    getArrivedRequests,
    tryAddRider,
    createActiveGroup,
    evaluateActiveGroup,
    removeAssignedRiders,
    tryJoinActiveGroup,
    processArrival,
    processActiveGroups,
    runSimulation
};



