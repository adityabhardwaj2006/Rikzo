
const test = require("node:test");
const assert = require("node:assert/strict");

const {
    advanceClock,
    runTickLoop
} = require("../src/simulator-clock.js");


test("advances simulation time", () => {
    const state = { now: 1000 };

    const result = advanceClock(state, 500);

    assert.equal(result, 1500);
    assert.equal(state.now, 1500);
});


test("runs ticks at fixed intervals including the end time", () => {
    const state = { now: 0 };
    const observedTimes = [];

    const result = runTickLoop(
        state,
        3000,
        1000,
        (now) => {
            observedTimes.push(now);
        }
    );

    assert.deepEqual(observedTimes, [
        0,
        1000,
        2000,
        3000
    ]);

    assert.deepEqual(result, {
        startTime: 0,
        endTime: 3000,
        finalTime: 3000,
        tickCount: 4
    });
});


test("starts from the state's current time", () => {
    const state = { now: 5000 };
    const observedTimes = [];

    runTickLoop(state, 2000, 1000, (now) => {
        observedTimes.push(now);
    });

    assert.deepEqual(observedTimes, [
        5000,
        6000,
        7000
    ]);

    assert.equal(state.now, 7000);
});


test("does not advance beyond the requested end time", () => {
    const state = { now: 0 };
    const observedTimes = [];

    const result = runTickLoop(
        state,
        2500,
        1000,
        now => observedTimes.push(now)
    );

    assert.deepEqual(observedTimes, [0, 1000, 2000]);
    assert.equal(result.finalTime, 2000);
    assert.equal(result.endTime, 2500);
});


test("rejects an invalid step size", () => {
    const state = { now: 0 };

    assert.throws(
        () => advanceClock(state, 0),
        /stepMs/
    );

    assert.throws(
        () => runTickLoop(state, 1000, -1, () => {}),
        /stepMs/
    );
});


test("rejects invalid duration", () => {
    const state = { now: 0 };

    assert.throws(
        () => runTickLoop(state, -1000, 1000, () => {}),
        /durationMs/
    );
});


test("rejects a missing tick callback", () => {
    const state = { now: 0 };

    assert.throws(
        () => runTickLoop(state, 1000, 1000, null),
        /onTick/
    );
});
