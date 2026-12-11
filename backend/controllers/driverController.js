const Driver = require("../models/Driver");
const Trip = require("../models/Trip");
const RideRequest = require("../models/RideRequest");
const { updateDriverLocation } = require("../services/locationService");
const { advancePersistentTrip, cancelPersistentTrip } = require("../services/assignmentService");

async function getMyDriver(req) {
  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) throw Object.assign(new Error("Driver profile not found"), { statusCode: 404 });
  return driver;
}

async function setAvailability(req, res) {
  const driver = await getMyDriver(req);
  if (!["offline", "available"].includes(req.body.status)) return res.status(400).json({ error: "Invalid availability status" });
  if (req.body.status !== "available" || driver.status !== "offline") {
    return res.status(409).json({ error: `Cannot transition from ${driver.status} to ${req.body.status}` });
  }
  driver.status = "available";
  await driver.save();
  req.app.locals.engineService?.registry.upsert(driver);
  if (req.body.status === "available" && req.app.locals.engineService?.autoDispatchEnabled) {
    setImmediate(() => req.app.locals.engineService?.processPending().catch(error =>
      console.error(`Engine dispatch after availability update failed: ${error.message}`)
    ));
  }
  return res.json(driver);
}

async function updateLocation(req, res) {
  const driver = await getMyDriver(req);
  const lat = req.body.lat ?? driver.location?.lat;
  const lng = req.body.lng ?? driver.location?.lng;
  if (lat == null || lng == null) return res.status(400).json({ error: "Invalid coordinates" });
  const updated = await updateDriverLocation(driver, lat, lng);

  req.app.locals.engineService?.registry.upsert(updated);
  await req.app.locals.engineService?.emitDriverLocation(updated, updated.location);
  if (req.app.locals.engineService?.autoDispatchEnabled) {
    setImmediate(() => req.app.locals.engineService.processPending().catch(error =>
      console.error(`Engine dispatch after location update failed: ${error.message}`)
    ));
  }
  return res.json({ location: updated.location, status: updated.status });
}

async function getOffers(req, res) {
  const driver = await getMyDriver(req);
  const Offer = require("../models/Offer");
  return res.json(await Offer.find({ driver: driver._id }).sort({ createdAt: -1 }).limit(50));
}

async function getActiveTrip(req, res) {
  const driver = await getMyDriver(req);
  const trip = await Trip.findOne({ driver: driver._id, state: { $in: ["assigned", "started", "in_progress"] } }).sort({ createdAt: -1 });
  if (!trip) return res.status(404).json({ error: "No active trip" });
  return res.json(trip);
}

async function completeTrip(req, res) {
  const driver = await getMyDriver(req);
  const trip = await Trip.findOne({ _id: req.params.id, driver: driver._id });
  if (!trip) return res.status(404).json({ error: "Trip not found" });
  if (!["started", "in_progress"].includes(trip.state)) return res.status(409).json({ error: `Cannot complete trip in ${trip.state} state` });
  const advanced = await advancePersistentTrip(trip._id, driver._id, Date.now());
  if (advanced.status !== "completed") {
    req.app.locals.engineService?.emitTripProgress(trip, advanced);
    return res.status(409).json({ error: "Trip has not reached its expected completion time", trip: advanced });
  }
  const updatedDriver = await Driver.findById(driver._id);
  req.app.locals.engineService?.registry.upsert(updatedDriver);
  const completed = await Trip.findById(trip._id);
  req.app.locals.engineService?.emitTripProgress(completed, {
    status: "completed",
    completedAt: completed.completedAt,
    lastLocation: completed.lastLocation,
    distanceTravelledKm: completed.distanceTravelledKm,
    fareSummaries: completed.fareSummaries
  });
  return res.json(completed);
}

async function cancelTrip(req, res) {
  const driver = await getMyDriver(req);
  const trip = await Trip.findOne({ _id: req.params.id, driver: driver._id });
  if (!trip) return res.status(404).json({ error: "Trip not found" });
  const cancelled = await cancelPersistentTrip(trip._id, driver._id, req.body.reason || "driver_cancelled");
  const updatedDriver = await Driver.findById(driver._id);
  req.app.locals.engineService?.registry.upsert(updatedDriver);
  const group = await require("../models/Group").findById(trip.group);
  req.app.locals.engineService?.emitToGroup(group, "trip:cancelled", { tripId: String(trip._id), state: "cancelled" });
  req.app.locals.engineService?.io?.to(`trip:${trip._id}`).emit("trip:cancelled", cancelled);
  return res.json(cancelled);
}

module.exports = { setAvailability, updateLocation, getOffers, getActiveTrip, completeTrip, cancelTrip };
