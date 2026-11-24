
function validateClockInput(state, durationMs, stepMs) {
    if (!state || !Number.isFinite(state.now) || state.now < 0) {
        throw new TypeError("Invalid simulator state");
    }

    if (!Number.isInteger(durationMs) || durationMs < 0) {
        throw new RangeError("durationMs must be a non-negative integer");
    }

    if (!Number.isInteger(stepMs) || stepMs <= 0) {
        throw new RangeError("stepMs must be a positive integer");
    }
}


// Move simulation time forward by one step.
function advanceClock(state, stepMs) {
    if (!state || !Number.isFinite(state.now) || state.now < 0) {
        throw new TypeError("Invalid simulator state");
    }

    if (!Number.isInteger(stepMs) || stepMs <= 0) {
        throw new RangeError("stepMs must be a positive integer");
    }

    state.now += stepMs;

    return state.now;
}


// Run the simulation from its current time through durationMs.
function runTickLoop(state, durationMs, stepMs, onTick, includeEnd = false) {
    validateClockInput(state, durationMs, stepMs);
 
    if (typeof onTick !== "function") {
        throw new TypeError("onTick must be a function");
    }

    const startTime = state.now;
    const endTime = startTime + durationMs;

    let tickCount = 0;

    // Process the starting time as the first tick.
    while (state.now <= endTime) {
        const shouldContinue = onTick(state.now, state);
        tickCount++;

        if (shouldContinue === false || state.now === endTime) {
            break;
        }

        if (state.now + stepMs > endTime) {
            if (includeEnd) {
                state.now = endTime;
                continue;
            }
            break;
        }

        advanceClock(state, stepMs);
    }

    return {
        startTime,
        endTime,
        finalTime: state.now,
        tickCount
    };
}


module.exports = {
    advanceClock,
    runTickLoop
};
