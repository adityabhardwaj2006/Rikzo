const test = require("node:test")
const assert = require("node:assert/strict")

const {assertValidLatLng,haversineKm,
    bearingDeg,angleDiff,destinationPoint
} = require("../src/geo.js")

test("accepts valid coordinates", ()=> {
    assert.doesNotThrow(
        ()=>{
            assertValidLatLng(90,170)
            assertValidLatLng(88,0)
            assertValidLatLng(0,175)
            assertValidLatLng(-90,-170)
            assertValidLatLng(0,0)
        }
    )
})

test('rejects NaN coordinates', () => {
    assert.throws(() => assertValidLatLng(NaN, 0), RangeError);
    assert.throws(() => assertValidLatLng(0, NaN), RangeError);
});

test('rejects string coordinates', () => {
    assert.throws(() => assertValidLatLng('28.6', 77.2), RangeError);
    assert.throws(() => assertValidLatLng(28.6, '77.2'), RangeError);
});

test('rejects latitude outside -90 to 90', () => {
    assert.throws(() => assertValidLatLng(91, 0), RangeError);
    assert.throws(() => assertValidLatLng(-91, 0), RangeError);
});

test('rejects longitude outside -180 to 180', () => {
    assert.throws(() => assertValidLatLng(0, 181), RangeError);
    assert.throws(() => assertValidLatLng(0, -181), RangeError);
});


//Now haversine test

test('same point has zero distance', () => {
    assert.equal(haversineKm(28.6, 77.2, 28.6, 77.2), 0);
});

test('distance is symmetric', () => {
    const ab = haversineKm(28.6, 77.2, 28.7, 77.3);
    const ba = haversineKm(28.7, 77.3, 28.6, 77.2);

    assert.ok(Math.abs(ab - ba) < 1e-9);
});

test('one degree of latitude is approximately 111.2 km', () => {
    const distance = haversineKm(0, 0, 1, 0);

    assert.ok(Math.abs(distance - 111.2) < 0.2);
});

test('points across the longitude boundary are close', () => {
    const distance = haversineKm(0, 179.9, 0, -179.9);

    assert.ok(distance > 22 && distance < 23);
});

test('invalid coordinates throw RangeError', () => {
    assert.throws(
        () => haversineKm(NaN, 0, 0, 0),
        RangeError
    );

    assert.throws(
        () => haversineKm(0, 0, 91, 0),
        RangeError
    );
});

//Now bearing tests


test('bearing to north is 0 degrees', () => {
    assert.ok(Math.abs(bearingDeg(0, 0, 1, 0) - 0) < 1e-9);
});

test('bearing to east is 90 degrees', () => {
    assert.ok(Math.abs(bearingDeg(0, 0, 0, 1) - 90) < 1e-9);
});

test('bearing to south is 180 degrees', () => {
    assert.ok(Math.abs(bearingDeg(0, 0, -1, 0) - 180) < 1e-9);
});

test('bearing to west is 270 degrees', () => {
    assert.ok(Math.abs(bearingDeg(0, 0, 0, -1) - 270) < 1e-9);
});

test('bearing for the same point is null', () => {
    assert.equal(bearingDeg(28.6, 77.2, 28.6, 77.2), null);
});

test('bearing is normalized between 0 inclusive and 360 exclusive', () => {
    const bearing = bearingDeg(28.6, 77.2, 28.7, 77.1);

    assert.ok(bearing >= 0 && bearing < 360);
});

test('bearing rejects invalid coordinates', () => {
    assert.throws(() => bearingDeg(NaN, 0, 1, 1), RangeError);
    assert.throws(() => bearingDeg(0, 0, 91, 1), RangeError);
});

//Now angle diff test

test('angle difference is calculated normally', () => {
    assert.equal(angleDiff(10, 40), 30);
});

test('angle difference handles the 360-degree boundary', () => {
    assert.equal(angleDiff(350, 10), 20);
    assert.equal(angleDiff(10, 350), 20);
});

test('opposite angles have a difference of 180 degrees', () => {
    assert.equal(angleDiff(90, 270), 180);
});

test('equivalent angles have zero difference', () => {
    assert.equal(angleDiff(45, 45), 0);
    assert.equal(angleDiff(0, 360), 0);
    assert.equal(angleDiff(-10, 350), 0);
});

test('angle difference supports angles outside the standard range', () => {
    assert.equal(angleDiff(370, 10), 0);
    assert.equal(angleDiff(-90, 90), 180);
});

test('angle difference rejects invalid inputs', () => {
    assert.throws(() => angleDiff(NaN, 10), RangeError);
    assert.throws(() => angleDiff(10, Infinity), RangeError);
    assert.throws(() => angleDiff('10', 20), RangeError);
});

//Now test cases for the destinationPoint

test('destination point round-trips north by one kilometre', () => {
    const destination = destinationPoint(28.6, 77.2, 0, 1);

    const distance = haversineKm(
        28.6, 77.2,
        destination.lat, destination.lng
    );

    assert.ok(Math.abs(distance - 1) < 1e-6);
});

test('destination point round-trips east by one kilometre', () => {
    const destination = destinationPoint(28.6, 77.2, 90, 1);

    const distance = haversineKm(
        28.6, 77.2,
        destination.lat, destination.lng
    );

    assert.ok(Math.abs(distance - 1) < 1e-6);
});

test('zero distance returns the starting location', () => {
    const destination = destinationPoint(28.6, 77.2, 45, 0);

    assert.ok(Math.abs(destination.lat - 28.6) < 1e-9);
    assert.ok(Math.abs(destination.lng - 77.2) < 1e-9);
});

test('destination point rejects invalid inputs', () => {
    assert.throws(() => destinationPoint(NaN, 77.2, 0, 1), RangeError);
    assert.throws(() => destinationPoint(28.6, 77.2, Infinity, 1), RangeError);
    assert.throws(() => destinationPoint(28.6, 77.2, 0, -1), RangeError);
});
