
const {
    formGroup,
    groupCompatible,
    decideFillPolicy
} = require("./grouping.js");

const {
    assertSimulationInvariants
} = require("./invariant-checker.js");

const {
    bestDropRoute
} = require("./route-order.js");

const {
    runTickLoop
} = require("./simulator-clock.js");

const {
    createSimulatorState,
    setRequestStatus,
    assignRequestToGroup,
    recordEvent
} = require("./simulator-state.js");

const { haversineKm } = require("./geo.js");
const { performance } = require("node:perf_hooks");
const {
    dispatchGroup,
    dispatchNearestGroup
} = require("./dispatch.js");
const { respondToOffer } = require("./offer-response.js");

const {
    startTrip,
    advanceTrips,
    abortTrip
} = require("./trip-lifecycle.js");


// --------------------------------------------------
// CLOCK
// --------------------------------------------------

function simulateTime(durationMs, stepMs, onStep) {
    const clockState = { now: 0 };

    return runTickLoop(
        clockState,
        durationMs,
        stepMs,
        now => onStep(now)
    );
}


// --------------------------------------------------
// REQUEST ARRIVALS
// --------------------------------------------------

function getArrivedRequests(requests, currentTime) {
    return requests.filter(
        request => request.requestedAt <= currentTime
    );
}


// --------------------------------------------------
// GROUPING
// --------------------------------------------------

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

    if (
        activeGroup.riders.some(
            existing => existing.id === rider.id
        )
    ) {
        return false;
    }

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

    if (!groupCompatible(proposedGroup)) {
        return false;
    }

    const proposedRoute = bestDropRoute(
        cfg.hub,
        proposedGroup
    );

    if (proposedRoute === null) {
        return false;
    }

    activeGroup.riders.push(rider);
    activeGroup.route = proposedRoute;

    return true;
}


function createActiveGroup(pool, now, cfg) {
    const stagingCfg = {
        ...cfg,
        minGroupPassengers: 1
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

    const elapsedHoldSec =
        (now - activeGroup.createdAt) / 1000;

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
        const currentRoute = bestDropRoute(
            cfg.hub,
            group.riders
        );

        if (currentRoute === null) {
            continue;
        }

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

    bestGroup.riders = bestUpdatedGroup.riders;
    bestGroup.route = bestUpdatedGroup.route;
    bestGroup.nextDispatchAttemptAt = null;
    bestGroup.noDriverRecorded = false;

    return bestGroup;
}


function processArrival(
    rider,
    waitingPool,
    activeGroups,
    now,
    cfg
) {
    const joinedGroup = tryJoinActiveGroup(
        activeGroups,
        rider,
        cfg
    );

    if (joinedGroup) {
        return {
            status: "grouped",
            group: joinedGroup
        };
    }

    waitingPool.push(rider);

    const newGroup = createActiveGroup(
        waitingPool,
        now,
        cfg
    );

    if (newGroup) {
        activeGroups.push(newGroup);

        const remainingPool = removeAssignedRiders(
            waitingPool,
            newGroup.riders
        );

        waitingPool.length = 0;
        waitingPool.push(...remainingPool);

        return {
            status: "grouped",
            group: newGroup
        };
    }

    return {
        status: "waiting",
        group: null
    };
}


function processActiveGroups(
    activeGroups,
    now,
    cfg,
    dispatchImmediately = false
) {
    const remainingGroups = [];
    const dispatchedGroups = [];
    const soloRiders = [];
    const cancelledRiders = [];

    for (const group of activeGroups) {
        if (dispatchImmediately) {
            dispatchedGroups.push({
                ...group,
                dispatchMode: "solo",
                dispatchedAt: now
            });
            continue;
        }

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


        else if (decision.action === "cancel") {
            cancelledRiders.push(...group.riders);
        }
    }

    return {
        activeGroups: remainingGroups,
        dispatchedGroups,
        // Kept for API compatibility; the simulator only supports cancellation.
        soloRiders,
        cancelledRiders
    };
}


// --------------------------------------------------
// CENTRAL STATE HELPERS
// --------------------------------------------------


function findGroupId(state, targetGroup) {
    if (
        !state ||
        !(state.activeGroups instanceof Map) ||
        !targetGroup ||
        !Array.isArray(targetGroup.riders)
    ) {
        return null;
    }

    for (const [groupId, group] of state.activeGroups) {
        if (group.riders === targetGroup.riders) {
            return groupId;
        }
    }

    return null;
}


function registerActiveGroup(state, group) {
    const existingId = findGroupId(state, group);

    if (existingId !== null) {
        return existingId;
    }

    const groupId = `G${state.nextGroupId++}`;

    state.activeGroups.set(groupId, group);

    return groupId;
}


// --------------------------------------------------
// DISSOLVED GROUP EVENT
// --------------------------------------------------

function recordDissolvedGroups(state, riders, reason) {
    if (!Array.isArray(riders)) {
        throw new TypeError("Riders must be an array");
    }

    const dissolvedGroups = new Map();

    for (const rider of riders) {
        const requestState = state.requestStates.get(rider.id);

        if (!requestState || !requestState.groupId) {
            continue;
        }

        const groupId = requestState.groupId;

        if (!dissolvedGroups.has(groupId)) {
            dissolvedGroups.set(groupId, []);
        }

        dissolvedGroups.get(groupId).push(rider.id);
    }

    for (const [groupId, requestIds] of dissolvedGroups) {
        recordEvent(state, "dissolved", {
            groupId,
            requestIds,
            reason
        });
    }
}


// --------------------------------------------------
// DRIVER HEARTBEATS
// --------------------------------------------------

function refreshAvailableDriverHeartbeats(registry, now) {
    for (const driver of registry.values()) {
        if (driver.status !== "available") {
            continue;
        }

        registry.updateLocation(
            driver.id,
            driver.lat,
            driver.lng,
            now
        );
    }
}


// --------------------------------------------------
// OFFER OUTCOME
// --------------------------------------------------

function getOfferOutcome(seed, requestIds, driverId, attemptNumber, cfg) {
    const key = `${seed}|${requestIds[0]}|${driverId}|${attemptNumber}`;
    let hash = 2166136261;

    for (let i = 0; i < key.length; i++) {
        hash ^= key.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }

    const value = (hash >>> 0) / 4294967296;

    if (value < cfg.acceptProb) {
        return "accept";
    }

    if (value < cfg.acceptProb + cfg.timeoutProb) {
        return "timeout";
    }

    return "reject";
}

function getNextDispatchAttemptAt({
    group,
    state,
    registry,
    groupId,
    now,
    cfg,
    dispatchStrategy,
    groupOfferStates
}) {
    const origin = dispatchStrategy === "pooling-grid"
        ? cfg.hub
        : group.riders[0].pickup;
    const radiusKm = cfg.radiiKm[cfg.radiiKm.length - 1];
    const requiredSeats = group.riders.reduce(
        (total, rider) => total + rider.passengers,
        0
    );
    const futureAvailability = [];
    const activeTripsByDriver = new Map();

    for (const trip of state.activeTrips.values()) {
        activeTripsByDriver.set(trip.driverId, trip);
        const driver = registry.get(trip.driverId);
        const finalLocation = trip.waypoints[trip.waypoints.length - 1];

        if (
            driver &&
            driver.capacity >= requiredSeats &&
            haversineKm(
                origin.lat,
                origin.lng,
                finalLocation.lat,
                finalLocation.lng
            ) <= radiusKm
        ) {
            futureAvailability.push(
                trip.expectedEndAt + (cfg.cooldownMs ?? 0)
            );
        }
    }

    for (const driver of registry.values()) {
        const cooldownUntil =
            (driver.lastTripEndAt ?? -Infinity) + (cfg.cooldownMs ?? 0);

        if (
            driver.status === "available" &&
            driver.capacity >= requiredSeats &&
            Number.isFinite(driver.lastTripEndAt) &&
            cooldownUntil > now &&
            haversineKm(
                origin.lat,
                origin.lng,
                driver.lat,
                driver.lng
            ) <= radiusKm
        ) {
            futureAvailability.push(cooldownUntil);
        }
    }

    const groupState = groupOfferStates.get(groupId);

    if (groupState) {
        if (!(groupState.cooldownUntil instanceof Map)) {
            throw new TypeError("Invalid group offer state");
        }

        for (const [driverId, cooldownUntil] of groupState.cooldownUntil) {
            const driver = registry.get(driverId);
            const trip = activeTripsByDriver.get(driverId);
            const location = trip
                ? trip.waypoints[trip.waypoints.length - 1]
                : driver;
            const isRelevant = driver &&
                driver.capacity >= requiredSeats &&
                location &&
                haversineKm(
                    origin.lat,
                    origin.lng,
                    location.lat,
                    location.lng
                ) <= radiusKm;

            if (
                isRelevant &&
                Number.isFinite(cooldownUntil) &&
                cooldownUntil > now
            ) {
                futureAvailability.push(
                    trip
                        ? Math.max(
                            cooldownUntil,
                            trip.expectedEndAt + (cfg.cooldownMs ?? 0)
                        )
                        : cooldownUntil
                );
            }
        }
    }

    return futureAvailability
        .filter(time => Number.isFinite(time) && time > now)
        .sort((a, b) => a - b)[0] ?? Infinity;
}


// --------------------------------------------------
// OFFER QUEUE
// --------------------------------------------------

function processOfferQueue({
    state,
    registry,
    h3Index,
    groupId,
    pendingOffer,
    now,
    groupOfferStates,
    cfg,
    pendingOffers,
    dispatchStrategy
}) {
    const timeoutMs = cfg.offerTimeoutSec * 1000;

    if (pendingOffer.waitingForTimeout) {
        if (now < pendingOffer.deadlineAt) {
            return;
        }

        respondToOffer(
            registry,
            pendingOffer.driverId,
            groupId,
            "timeout",
            now,
            groupOfferStates,
            cfg
        );

        recordEvent(state, "timed_out", {
            groupId,
            driverId: pendingOffer.driverId
        });

        pendingOffer.waitingForTimeout = false;
        pendingOffer.driverId = null;
        pendingOffer.deadlineAt = null;
    }

    while (
        pendingOffer.nextOfferIndex <
        pendingOffer.offers.length
    ) {
        const offer = pendingOffer.offers[
            pendingOffer.nextOfferIndex
        ];

        pendingOffer.nextOfferIndex++;

        const driverId = offer.driverId;

        recordEvent(state, "offered", {
            groupId,
            driverId
        });

        const driver = registry.get(driverId);

        if (!driver || driver.status !== "available") {
            recordEvent(state, "rejected", {
                groupId,
                driverId,
                reason: "driver_unavailable"
            });

            continue;
        }

        const group = state.activeGroups.get(groupId);

        if (!group) {
            throw new Error(`Pending offer references missing group ${groupId}`);
        }

        let groupState = groupOfferStates.get(groupId);
        if (!groupState) {
            groupState = {
                excludedDriverIds: new Set(),
                cooldownUntil: new Map(),
                offerAttempts: new Map()
            };
            groupOfferStates.set(groupId, groupState);
        }
        if (!(groupState.offerAttempts instanceof Map)) {
            groupState.offerAttempts = new Map();
        }

        const attemptNumber =
            groupState.offerAttempts.get(driverId) ?? 0;
        groupState.offerAttempts.set(driverId, attemptNumber + 1);
        const outcome = getOfferOutcome(
            cfg.seed,
            group.riders.map(rider => rider.id).sort(),
            driverId,
            attemptNumber,
            cfg
        );

        // ACCEPT
        if (outcome === "accept") {
            const result = startTrip({
                state,
                registry,
                h3Index,
                groupId,
                driverId,
                now,
                groupOfferStates,
                cfg
            });

            // startTrip returns an object even on failure.
            // Therefore, check its success property.
            if (result && result.success) {
                for (const [waitingGroupId, waitingGroup] of state.activeGroups) {
                    const nextAttemptAt = getNextDispatchAttemptAt({
                        group: waitingGroup,
                        state,
                        registry,
                        groupId: waitingGroupId,
                        now,
                        cfg,
                        dispatchStrategy,
                        groupOfferStates
                    });
                    const previousAttemptAt =
                        waitingGroup.nextDispatchAttemptAt ?? Infinity;

                    if (nextAttemptAt < previousAttemptAt) {
                        waitingGroup.nextDispatchAttemptAt = nextAttemptAt;
                    }
                }

                recordEvent(state, "accepted", {
                    groupId,
                    driverId,
                    tripId: result.trip.id
                });

                pendingOffers.delete(groupId);

                return;
            }

            recordEvent(state, "rejected", {
                groupId,
                driverId,
                reason: result?.reason || "trip_start_failed"
            });

            continue;
        }

        // REJECT
        if (outcome === "reject") {
            respondToOffer(
                registry,
                driverId,
                groupId,
                "reject",
                now,
                groupOfferStates,
                cfg
            );

            recordEvent(state, "rejected", {
                groupId,
                driverId
            });

            continue;
        }

        // TIMEOUT
        if (outcome === "timeout") {
            pendingOffer.driverId = driverId;
            pendingOffer.waitingForTimeout = true;
            pendingOffer.deadlineAt = now + timeoutMs;

            return;
        }
    }

    pendingOffers.delete(groupId);

    recordEvent(state, "no_driver", {
        groupId
    });
}


// --------------------------------------------------
// DISPATCH READY GROUPS
// --------------------------------------------------



function dispatchReadyGroups({
    state,
    groups,
    registry,
    h3Index,
    now,
    groupOfferStates,
    pendingOffers,
    cfg,
    readyGroupIds,
    dispatchStrategy,
    cancelledRiders,
    performanceStats
}) {
    const groupIdsByRiders = new Map(
        Array.from(state.activeGroups, ([groupId, group]) => [
            group.riders,
            groupId
        ])
    );

    for (const group of groups) {
        const groupId = groupIdsByRiders.get(group.riders);

        if (groupId === undefined) {
            throw new Error("Ready group is missing its ID");
        }

        if (pendingOffers.has(groupId)) {
            continue;
        }

        if (
            Number.isFinite(group.nextDispatchAttemptAt) &&
            now < group.nextDispatchAttemptAt
        ) {
            continue;
        }

        if (group.nextDispatchAttemptAt === Infinity) {
            continue;
        }

        if (!readyGroupIds.has(groupId)) {
            readyGroupIds.add(groupId);

            recordEvent(state, "group_ready_for_dispatch", {
                groupId,
                requestIds: group.riders.map(
                    rider => rider.id
                )
            });
        }

        const dispatchCfg = {
                ...cfg,
                h3Index,
                groupId,
                groupOfferStates,
                performanceStats
        };
        const dispatchStartedAt = performanceStats
            ? performance.now()
            : 0;
        const result = dispatchStrategy === "pooling-grid"
            ? dispatchGroup(
                registry,
                group.riders,
                now,
                dispatchCfg
            )
            : dispatchNearestGroup(
                registry,
                group.riders,
                now,
                dispatchCfg,
                dispatchStrategy === "no-pooling-brute-force"
                    ? "brute-force"
                    : "grid"
            );
        if (performanceStats) {
            performanceStats.dispatchSearches++;
            performanceStats.dispatchMs +=
                performance.now() - dispatchStartedAt;
        }

        if (result.status === "no_driver") {
            group.nextDispatchAttemptAt = getNextDispatchAttemptAt({
                group,
                state,
                registry,
                groupId,
                now,
                cfg,
                dispatchStrategy,
                groupOfferStates
            });

            if (
                dispatchStrategy !== "pooling-grid" &&
                group.nextDispatchAttemptAt === Infinity
            ) {
                state.activeGroups.delete(groupId);
                for (const rider of group.riders) {
                    cancelledRiders.push(rider);
                    setRequestStatus(state, rider.id, "cancelled");
                    recordEvent(state, "rider_cancelled", {
                        requestId: rider.id,
                        groupId,
                        reason: "no_driver"
                    });
                }
                continue;
            }

            if (!group.noDriverRecorded) {
                recordEvent(state, "no_driver", { groupId });
                group.noDriverRecorded = true;
            }

            continue;
        }

        group.noDriverRecorded = false;
        const pendingOffer = {
            offers: result.offers,
            nextOfferIndex: 0,
            driverId: null,
            waitingForTimeout: false,
            deadlineAt: null
        };

        pendingOffers.set(groupId, pendingOffer);

        processOfferQueue({
            state,
            registry,
            h3Index,
            groupId,
            pendingOffer,
            now,
            groupOfferStates,
            cfg,
            pendingOffers,
            dispatchStrategy
        });
    }
}


// --------------------------------------------------
// PROCESS PENDING OFFERS
// --------------------------------------------------

function processPendingOffers({
    state,
    registry,
    h3Index,
    now,
    groupOfferStates,
    pendingOffers,
    cfg,
    dispatchStrategy
}) {
    for (const [groupId, pendingOffer] of pendingOffers) {
        if (!state.activeGroups.has(groupId)) {
            pendingOffers.delete(groupId);
            continue;
        }

        if (
            pendingOffer.waitingForTimeout &&
            now >= pendingOffer.deadlineAt
        ) {
            processOfferQueue({
                state,
                registry,
                h3Index,
                groupId,
                pendingOffer,
                now,
                groupOfferStates,
                cfg,
                pendingOffers,
                dispatchStrategy
            });
        }
    }
}


// --------------------------------------------------
// MAIN SIMULATION
// --------------------------------------------------

function runSimulation({
    requests,
    durationMs,
    stepMs,
    cfg,
    registry,
    h3Index,
    dispatchStrategy = "pooling-grid",
    validateEveryTick = true,
    performanceStats = null
}) {
    if (!registry || !h3Index) {
        throw new TypeError(
            "Driver registry and H3 index are required"
        );
    }

    if (
        !cfg ||
        !Number.isFinite(cfg.acceptProb) ||
        !Number.isFinite(cfg.timeoutProb) ||
        cfg.acceptProb < 0 ||
        cfg.timeoutProb < 0 ||
        cfg.acceptProb + cfg.timeoutProb > 1
    ) {
        throw new RangeError(
            "Invalid offer probabilities"
        );
    }

    if (![
        "pooling-grid",
        "no-pooling-brute-force",
        "no-pooling-grid"
    ].includes(dispatchStrategy)) {
        throw new TypeError("Invalid dispatch strategy");
    }

    const maxDrainSec = cfg.maxDrainSec ?? 3600;

    if (!Number.isFinite(maxDrainSec) || maxDrainSec < 0) {
        throw new RangeError("Invalid maximum drain duration");
    }

    const state = createSimulatorState({ requests });

    const groupOfferStates = new Map();
    const pendingOffers = new Map();
    const readyGroupIds = new Set();

    const dispatchedGroups = [];
    const trackedDispatchedGroupIds = new Set();
    const soloRiders = [];
    const cancelledRiders = [];
    const abortedTrips = [];
    let drainStatus = "running";

    const sortedRequests = [...requests].sort(
        (a, b) => a.requestedAt - b.requestedAt
    );

    let nextRequestIndex = 0;

    const drainDurationMs = Math.ceil(maxDrainSec * 1000);
    const simulationEndTime = durationMs + drainDurationMs;
    let drainLimitReached = false;

    const clockResult = runTickLoop(
        state,
        simulationEndTime,
        stepMs,
        now => {

            // 1. Refresh available drivers.
            refreshAvailableDriverHeartbeats(
                registry,
                now
            );

            // 2. Advance active trips.
            advanceTrips({
                state,
                registry,
                h3Index,
                now
            });

            // 3. Resolve pending offer timeouts.
            processPendingOffers({
                state,
                registry,
                h3Index,
                now,
                groupOfferStates,
                pendingOffers,
                cfg,
                dispatchStrategy
            });

            // 4. Get current active groups.
            const activeGroups = Array.from(
                state.activeGroups.values()
            );

            // 5. Process newly arrived riders.
            while (
                nextRequestIndex < sortedRequests.length &&
                sortedRequests[nextRequestIndex].requestedAt <= durationMs &&
                sortedRequests[nextRequestIndex].requestedAt <= now
            ) {
                const rider = sortedRequests[nextRequestIndex];

                recordEvent(state, "request_created", {
                    requestId: rider.id
                });

                let result;

                if (dispatchStrategy === "pooling-grid") {
                    result = processArrival(
                        rider,
                        state.waitingPool,
                        activeGroups,
                        rider.requestedAt,
                        cfg
                    );
                } else {
                    const group = {
                            riders: [rider],
                            createdAt: rider.requestedAt,
                            route: bestDropRoute(cfg.hub, [rider])
                    };
                    activeGroups.push(group);
                    result = { status: "grouped", group };
                }

                if (result.status === "waiting") {
                    setRequestStatus(
                        state,
                        rider.id,
                        "waiting"
                    );

                    recordEvent(state, "rider_waiting", {
                        requestId: rider.id
                    });
                }

                else if (result.status === "grouped") {
                    const group = result.group;

                    const groupId = registerActiveGroup(
                        state,
                        group
                    );

                    for (const member of group.riders) {
                        const requestState =
                            state.requestStates.get(member.id);

                        if (requestState.groupId === null) {
                            const assigned = assignRequestToGroup(
                                state,
                                member.id,
                                groupId
                            );

                            if (!assigned) {
                                throw new Error(
                                    `Could not assign request ${member.id}`
                                );
                            }
                        }

                        else if (requestState.groupId !== groupId) {
                            throw new Error(
                                `Request ${member.id} already belongs to another group`
                            );
                        }
                    }

                    recordEvent(state, "grouped", {
                        groupId,
                        requestIds: group.riders.map(
                            member => member.id
                        )
                    });
                }

                nextRequestIndex++;
            }

            // 6. Remember current group IDs.
            const groupIdsByRiders = new Map();
            const activeGroupsByRiders = new Map();

            for (const [groupId, group] of state.activeGroups) {
                groupIdsByRiders.set(group.riders, groupId);
                activeGroupsByRiders.set(group.riders, group);
            }

            // 7. Evaluate active groups.
            const result = processActiveGroups(
                activeGroups,
                now,
                cfg,
                dispatchStrategy !== "pooling-grid"
            );

            state.activeGroups.clear();

            for (const group of result.activeGroups) {
                const groupId = groupIdsByRiders.get(group.riders);

                if (groupId === undefined) {
                    throw new Error(
                        "Active group is missing its ID"
                    );
                }

                state.activeGroups.set(groupId, group);
            }

            for (const group of result.dispatchedGroups) {
                const groupId = groupIdsByRiders.get(group.riders);

                if (groupId === undefined) {
                    throw new Error(
                        "Dispatch-ready group is missing its ID"
                    );
                }

                const originalGroup =
                    activeGroupsByRiders.get(group.riders);

                if (!originalGroup) {
                    throw new Error(
                        "Original dispatch group not found"
                    );
                }

                // Keep it active until a driver accepts.
                state.activeGroups.set(
                    groupId,
                    originalGroup
                );

                if (!trackedDispatchedGroupIds.has(groupId)) {
                    trackedDispatchedGroupIds.add(groupId);
                    dispatchedGroups.push(group);
                }
            }



            // 9. Cancelled groups.
            cancelledRiders.push(...result.cancelledRiders);

            recordDissolvedGroups(
                state,
                result.cancelledRiders,
                "group_cancelled"
            );

            for (const rider of result.cancelledRiders) {
                setRequestStatus(
                    state,
                    rider.id,
                    "cancelled"
                );

                recordEvent(state, "rider_cancelled", {
                    requestId: rider.id,
                    groupId: state.requestStates.get(rider.id).groupId
                });
            }

            // 10. Dispatch ready groups.
            dispatchReadyGroups({
                state,
                groups: result.dispatchedGroups,
                registry,
                h3Index,
                now,
                groupOfferStates,
                pendingOffers,
                cfg,
                readyGroupIds,
                dispatchStrategy,
                cancelledRiders,
                performanceStats
            });

            const atDrainLimit = now >= simulationEndTime;

            if (atDrainLimit) {
                const unfinished = state.activeGroups.size > 0 ||
                    state.activeTrips.size > 0 ||
                    state.waitingPool.length > 0 ||
                    pendingOffers.size > 0 ||
                    nextRequestIndex < sortedRequests.length;

                drainLimitReached = unfinished;

                for (const tripId of Array.from(state.activeTrips.keys())) {
                    const trip = state.activeTrips.get(tripId);
                    const result = abortTrip({
                        state,
                        registry,
                        tripId,
                        now,
                        reason: "drain_limit"
                    });

                    if (result.success) {
                        abortedTrips.push(result);
                        cancelledRiders.push(...trip.riders);
                    }
                }

                for (const [groupId, group] of state.activeGroups) {
                    recordDissolvedGroups(
                        state,
                        group.riders,
                        "drain_limit"
                    );

                    for (const rider of group.riders) {
                        cancelledRiders.push(rider);
                        setRequestStatus(state, rider.id, "cancelled");
                        recordEvent(state, "rider_cancelled", {
                            requestId: rider.id,
                            groupId
                        });
                    }
                }
                state.activeGroups.clear();
                pendingOffers.clear();

                for (const rider of state.waitingPool) {
                    setRequestStatus(state, rider.id, "unserved");
                    recordEvent(state, "rider_unserved", {
                        requestId: rider.id,
                        reason: "drain_limit"
                    });
                }
                state.waitingPool.length = 0;

                for (const rider of sortedRequests.slice(nextRequestIndex)) {
                    setRequestStatus(state, rider.id, "unserved");
                    recordEvent(state, "rider_unserved", {
                        requestId: rider.id,
                        reason: "outside_request_window"
                    });
                }
                nextRequestIndex = sortedRequests.length;
                drainStatus = drainLimitReached
                    ? abortedTrips.length > 0
                        ? "limit_reached_aborted"
                        : "limit_reached"
                    : "completed";
            }

            // 11. Verify all simulator invariants.
            if (validateEveryTick) {
                assertSimulationInvariants({
                    state,
                    registry,
                    h3Index,
                    cfg
                });
            }

            const fullyDrained = now >= durationMs &&
                nextRequestIndex === sortedRequests.length &&
                state.activeGroups.size === 0 &&
                state.activeTrips.size === 0 &&
                state.waitingPool.length === 0 &&
                pendingOffers.size === 0;

            if (atDrainLimit || fullyDrained) {
                if (fullyDrained && !drainLimitReached) {
                    drainStatus = "completed";
                }
                return false;
            }
        },
        true
    );

    assertSimulationInvariants({
        state,
        registry,
        h3Index,
        cfg
    });

    return {
        waitingPool: state.waitingPool,
        activeGroups: Array.from(state.activeGroups.values()),
        activeTrips: state.activeTrips,
        pendingOffers,
        dispatchedGroups,
        soloRiders,
        cancelledRiders,
        abortedTrips,
        drainStatus,
        clockResult,
        drainLimitReached,
        driverIds: registry.values().map(driver => driver.id),
        state
    };
}


// --------------------------------------------------
// EXPORTS
// --------------------------------------------------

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
    dispatchReadyGroups,
    getOfferOutcome,
    getNextDispatchAttemptAt,
    recordDissolvedGroups,
    runSimulation
};
