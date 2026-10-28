const test = require('node:test');
const assert = require('node:assert/strict');

const { mulberry32, int, pick, gaussian} = require('../src/rng');

test('same seed produces the same sequence', () => {
    const randomA = mulberry32(42);
    const randomB = mulberry32(42);

    for (let i = 0; i < 10; i++) {
        assert.equal(randomA(), randomB());
    }
});

test('different seeds produce different sequences', () => {
    const randomA = mulberry32(42);
    const randomB = mulberry32(99);

    assert.notEqual(randomA(), randomB());
});

test('generated values are in the range [0, 1)', () => {
    const random = mulberry32(123);

    for (let i = 0; i < 1000; i++) {
        const value = random();

        assert.ok(value >= 0);
        assert.ok(value < 1);
    }
});

//Now test case for int
test('generated numbers in correct range',()=>{
    const random = mulberry32(42)

    for(let i = 0;i<100;i++){
        const value = int(random,1,3);
        assert.ok(Number.isInteger(value))
        assert.ok(value>=1)
        assert.ok(value<=3)
    }

});
test('int supports a range containing only one value', () => {
    const random = mulberry32(42);

    assert.equal(int(random, 5, 5), 5);
});

test('int rejects invalid ranges', () => {
    const random = mulberry32(42);

    assert.throws(() => int(random, 5, 2), RangeError);
    assert.throws(() => int(random, 1.5, 4), TypeError);
});

//Now test for the pick

test('pick returns an element from the array', () => {
    const random = mulberry32(42);
    const items = ['Janakpuri', 'Dwarka', 'Rohini'];

    for (let i = 0; i < 100; i++) {
        assert.ok(items.includes(pick(random, items)));
    }
});

test('pick works with a single-element array', () => {
    const random = mulberry32(42);

    assert.equal(pick(random, ['Janakpuri']), 'Janakpuri');
});

test('pick rejects invalid or empty arrays', () => {
    const random = mulberry32(42);

    assert.throws(() => pick(random, []), RangeError);
    assert.throws(() => pick(random, 'Janakpuri'), TypeError);
});

//Gaussian distribution which is used to generate the How much distance rider is 
//going the gaussian makes the distribution to be around mean so it is not same
//for all the riders it will vary which is what in real life scenerio

test('gaussian produces reproducible values for the same seed', () => {
    const randomA = mulberry32(42);
    const randomB = mulberry32(42);

    for (let i = 0; i < 10; i++) {
        assert.equal(gaussian(randomA), gaussian(randomB));
    }
});

test('gaussian values are centered approximately around the mean', () => {
    const random = mulberry32(123);
    const mean = 10;
    const stdDev = 2;
    const samples = 10000;

    let sum = 0;

    for (let i = 0; i < samples; i++) {
        sum += gaussian(random, mean, stdDev);
    }

    const sampleMean = sum / samples;

    assert.ok(Math.abs(sampleMean - mean) < 0.1);
});

test('gaussian returns the mean when standard deviation is zero', () => {
    const random = mulberry32(42);

    assert.equal(gaussian(random, 10, 0), 10);
});

test('gaussian rejects invalid parameters', () => {
    const random = mulberry32(42);

    assert.throws(() => gaussian(random, NaN, 1), TypeError);
    assert.throws(() => gaussian(random, 0, -1), RangeError);
});
