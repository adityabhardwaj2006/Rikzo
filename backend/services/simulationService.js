const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const { bearingDeg, destinationPoint, haversineKm } = require("../../src/geo");
const Driver = require("../models/Driver");
const RideRequest = require("../models/RideRequest");
const User = require("../models/User");
const { int, mulberry32 } = require("../../src/rng");

const SIMULATED_RIDER_MIN_COUNT = 1;
const SIMULATED_RIDER_MAX_COUNT = 2;
const SIMULATED_DRIVER_COUNT = 4;
const MIN_GROUP_PASSENGERS = 3;
const DRIVER_CAPACITY = 4;
let passwordHashPromise;

function getPasswordHash() {
  if (!passwordHashPromise) {
    passwordHashPromise = bcrypt.hash(crypto.randomBytes(32).toString("hex"), 4);
  }
  return passwordHashPromise;
}

function createSimulatedRiders(request, seed, now) {
  if (!request.share) return [];
  if (!Number.isInteger(request.passengers) || request.passengers < 1 || request.passengers > 2) {
    throw new TypeError("A shared request must have one or two passengers");
  }

  const random = mulberry32(seed);
  const riderCount = int(random, SIMULATED_RIDER_MIN_COUNT, SIMULATED_RIDER_MAX_COUNT);
  const minPrimaryPassengerCount = Math.max(1, MIN_GROUP_PASSENGERS - request.passengers);
  const maxPrimaryPassengerCount = riderCount === 1
    ? Math.min(2, DRIVER_CAPACITY - request.passengers)
    : minPrimaryPassengerCount;
  const primaryPassengerCount = int(
    random,
    minPrimaryPassengerCount,
    maxPrimaryPassengerCount
  );
  const passengerCounts = [primaryPassengerCount];
  if (riderCount === 2) passengerCounts.push(1);
  const tripDistance = haversineKm(
    request.pickup.lat,
    request.pickup.lng,
    request.dropoff.lat,
    request.dropoff.lng
  );
  const routeBearing = bearingDeg(
    request.pickup.lat,
    request.pickup.lng,
    request.dropoff.lat,
    request.dropoff.lng
  ) ?? 0;
  const nearbyPickupRadiusKm = Math.min(0.2, Math.max(0.05, tripDistance * 0.1));
  const moderatePickupRadiusKm = Math.min(
    1.25,
    Math.max(nearbyPickupRadiusKm + 0.15, tripDistance * 0.5)
  );

  return passengerCounts.map((passengers, index) => {
    const pickupDistanceKm = index === 0
      ? random() * nearbyPickupRadiusKm
      : nearbyPickupRadiusKm + 0.15 + random() * Math.max(
        0,
        moderatePickupRadiusKm - nearbyPickupRadiusKm - 0.15
      );
    const pickup = destinationPoint(
      request.pickup.lat,
      request.pickup.lng,
      random() * 360,
      pickupDistanceKm
    );
    const dropoff = destinationPoint(
      pickup.lat,
      pickup.lng,
      routeBearing + (random() - 0.5) * 6,
      Math.max(0.1, tripDistance)
    );

    return {
      pickup,
      dropoff,
      passengers,
      share: true,
      fallbackChoice: "cancel",
      idempotencyKey: `simulation:${request._id}:${index}`,
      isSimulation: true,
      simulationSourceRequest: request._id,
      createdAt: new Date(now)
    };
  });
}

function createSimulatedDrivers(request, seed) {
  const random = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  return Array.from({ length: SIMULATED_DRIVER_COUNT }, (_, index) => {
    const nearby = index < 2;
    const minDistanceKm = nearby ? 0.2 : 1.25;
    const maxDistanceKm = nearby ? 0.9 : 3.5;
    const location = destinationPoint(
      request.pickup.lat,
      request.pickup.lng,
      random() * 360,
      minDistanceKm + random() * (maxDistanceKm - minDistanceKm)
    );
    return { lat: location.lat, lng: location.lng };
  });
}

async function seedSimulationPopulation(request) {
  if (!request?._id || !request.pickup || !request.dropoff) {
    throw new TypeError("A persisted ride request with pickup and dropoff is required");
  }
  if (!request.share) return { riders: 0, drivers: 0 };

  const sourceId = String(request._id);
  const seed = Number.parseInt(sourceId.slice(-8), 16) || 1;
  const now = Date.now();
  const passwordHash = await getPasswordHash();
  const drivers = createSimulatedDrivers(request, seed);
  const simulatedRiders = createSimulatedRiders(request, seed, now);
  const session = await RideRequest.startSession();
  let created = false;

  try {
    await session.withTransaction(async () => {
      const source = await RideRequest.findOneAndUpdate(
        {
          _id: request._id,
          state: "pending",
          isSimulation: { $ne: true },
          simulationSeededAt: { $exists: false }
        },
        { $set: { simulationSeededAt: new Date(now) } },
        { new: true, session }
      );
      if (!source) return;

      const reusableDrivers = await Driver.find({
        isSimulation: true,
        status: "available"
      }).sort({ updatedAt: 1 }).limit(SIMULATED_DRIVER_COUNT).session(session);
      for (let index = 0; index < reusableDrivers.length; index++) {
        const location = drivers[index];
        await Driver.updateOne(
          { _id: reusableDrivers[index]._id, isSimulation: true, status: "available" },
          {
            $set: {
              location: {
                lat: location.lat,
                lng: location.lng,
                heartbeatAt: new Date(now)
              }
            }
          },
          { session }
        );
      }
      const newDrivers = drivers.slice(reusableDrivers.length);
      const users = await User.insertMany([
        ...simulatedRiders.map((_, index) => ({
          name: `Simulated Rider ${index + 1}`,
          email: `sim-rider-${sourceId}-${index}@rikzo.invalid`,
          passwordHash,
          role: "passenger",
          isSimulation: true
        })),
        ...newDrivers.map((_, index) => ({
          name: `Simulated Driver ${index + 1}`,
          email: `sim-driver-${sourceId}-${index}@rikzo.invalid`,
          passwordHash,
          role: "driver",
          isSimulation: true
        }))
      ], { session });

      if (simulatedRiders.length) {
        await RideRequest.insertMany(simulatedRiders.map((simulatedRider, index) => ({
          ...simulatedRider,
          passenger: users[index]._id
        })), { session });
      }

      await Driver.insertMany(newDrivers.map((driver, index) => ({
        user: users[simulatedRiders.length + index]._id,
        vehicleNumber: `SIM-${sourceId.slice(-12).toUpperCase()}-${index + 1}`,
        capacity: DRIVER_CAPACITY,
        status: "available",
        isSimulation: true,
        simulationSourceRequest: request._id,
        location: {
          lat: driver.lat,
          lng: driver.lng,
          heartbeatAt: new Date(now)
        }
      })), { session });
      created = true;
    });
  } finally {
    await session.endSession();
  }

  return created
    ? { riders: simulatedRiders.length, drivers: drivers.length }
    : { riders: 0, drivers: 0 };
}

module.exports = {
  createSimulatedDrivers,
  createSimulatedRiders,
  seedSimulationPopulation
};
