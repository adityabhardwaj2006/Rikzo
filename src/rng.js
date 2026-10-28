//This generates a sequence of numbers which will be produce same sequence
//  when we use the same seed so we can use that to generate the dummy
//  riders coordinate
function mulberry32(seed){
    let state = seed>>>0

    return function random(){
        state += 0x6D2B79F5;

        let value = state;
        value = Math.imul(value ^ (value >>> 15), value | 1);
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61);

        return ((value ^ (value >>> 14)) >>> 0) / 4294967296
    };
}

//Here this generates random number btw min and max 
// it can be useful for random number of sharing riders
function int(random,min,max){
    if(!Number.isInteger(min)||!Number.isInteger(max)){
        throw new TypeError("Max and min should be integer")
    }
    if(min>max){
        throw new RangeError("Minimum should be less than teh maximum")
    }
    return Math.floor(random()*(max-min+1)) + min;
}

//Now writing pick which picks random location 

function pick(random, items) {
    if (!Array.isArray(items)) {
        throw new TypeError('items must be an array');
    }

    if (items.length === 0) {
        throw new RangeError('items must not be empty');
    }

    return items[int(random, 0, items.length - 1)];
}


function gaussian(random, mean = 0, stdDev = 1) {
    if (!Number.isFinite(mean)) {
        throw new TypeError('mean must be a finite number');
    }

    if (!Number.isFinite(stdDev) || stdDev < 0) {
        throw new RangeError('stdDev must be a finite, non-negative number');
    }

    if (stdDev === 0) {
        return mean;
    }

    let u1 = 0;

    // The logarithm requires a value greater than zero.
    while (u1 === 0) {
        u1 = random();
    }

    const u2 = random();

    const z = Math.sqrt(-2 * Math.log(u1)) *
        Math.cos(2 * Math.PI * u2);

    return mean + stdDev * z;
}

module.exports = {
    mulberry32,
    int,
    pick,
    gaussian
}
