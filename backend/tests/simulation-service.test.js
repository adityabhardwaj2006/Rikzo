const test = require("node:test");
const assert = require("node:assert/strict");
const { distanceKm } = require("../utilities/coordinates");
const { formGroup, groupCompatible } = require("../../src/grouping");
const {
  createSimulatedDrivers,
  createSimulatedRiders
} = require("../services/simulationService");

test("simulation creates one or two shared bookings with a nearby groupable rider", () => {
  const pickup = { lat: 37.7749, lng: -122.4194 };
  const dropoff = { lat: 37.7849, lng: -122.4094 };
  const now = Date.now();
  const riderCounts = new Set();
  const passengerCounts = new Set();

  for (let seed = 1; seed <= 16; seed++) {
    for (const passengers of [1, 2]) {
      const source = {
        _id: `source-${seed}-${passengers}`,
        pickup,
        dropoff,
        passengers,
        share: true
      };
      const simulated = createSimulatedRiders(source, seed, now);
      assert.ok(simulated.length >= 1 && simulated.length <= 2);
      riderCounts.add(simulated.length);
      for (const rider of simulated) {
        assert.ok(rider.passengers === 1 || rider.passengers === 2);
        passengerCounts.add(rider.passengers);
      }

      const sourceRider = { ...source, id: "source", requestedAt: now };
      const nearbyRider = {
        ...simulated[0],
        id: "simulated-nearby",
        requestedAt: now
      };
      assert.equal(groupCompatible([sourceRider, nearbyRider]), true);
      const group = formGroup(
        [sourceRider, ...simulated.map((rider, index) => ({
          ...rider,
          id: `simulated-${index}`,
          requestedAt: now
        }))],
        now,
        {
          hub: { lat: 28.6139, lng: 77.209 },
          minGroupPassengers: 3,
          capacity: 4
        }
      );
      assert.ok(group);
      assert.ok(group.some(rider => rider.id === "source"));
      assert.ok(group.some(rider => rider.id === "simulated-0"));
    }
  }

  assert.deepEqual([...riderCounts].sort(), [1, 2]);
  assert.deepEqual([...passengerCounts].sort(), [1, 2]);
});

test("simulation places drivers in nearby and moderate-distance bands", () => {
  const request = {
    pickup: { lat: 37.7749, lng: -122.4194 }
  };
  const drivers = createSimulatedDrivers(request, 42);
  const distances = drivers.map(driver => distanceKm(request.pickup, driver));

  assert.equal(drivers.length, 4);
  assert.ok(distances.slice(0, 2).every(distance => distance >= 0.2 && distance <= 0.9));
  assert.ok(distances.slice(2).every(distance => distance >= 1.25 && distance <= 3.5));
});
