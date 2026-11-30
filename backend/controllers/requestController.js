const mongoose = require("mongoose");
const RideRequest = require("../models/RideRequest");
const Idempotency = require("../models/Idempotency");
const Group = require("../models/Group");
const Trip = require("../models/Trip");
const { assertCoordinates } = require("../utilities/coordinates");
const { cancelRideRequest } = require("../services/assignmentService");

async function createRequest(req, res) {
  const key = req.header("Idempotency-Key");
  if (!key) return res.status(400).json({ error: "Idempotency-Key header required" });
  const pickup = assertCoordinates(req.body.pickup?.lat, req.body.pickup?.lng);
  const dropoff = assertCoordinates(req.body.dropoff?.lat, req.body.dropoff?.lng);
  const passengers = Number(req.body.passengers || 1);
  if (!Number.isInteger(passengers) || passengers < 1 || passengers > 2) return res.status(400).json({ error: "Invalid passenger count" });

  const existing = await Idempotency.findOne({ key, passenger: req.user._id }).populate("request");
  if (existing) return res.status(200).json(existing.request);

  const session = await mongoose.startSession();
  let request;
  try {
    await session.withTransaction(async () => {
      request = await RideRequest.create([{
        passenger: req.user._id,
        pickup: { ...pickup, address: req.body.pickup.address },
        dropoff: { ...dropoff, address: req.body.dropoff.address },
        passengers,
        share: Boolean(req.body.share),
        fallbackChoice: req.body.fallbackChoice || "wait",
        idempotencyKey: key
      }], { session }).then(rows => rows[0]);
      await Idempotency.create([{ key, passenger: req.user._id, request: request._id }], { session });
    });
  } catch (error) {
    if (error.code === 11000) {
      const raced = await Idempotency.findOne({ key, passenger: req.user._id }).populate("request");
      if (raced) return res.status(200).json(raced.request);
    }
    throw error;
  } finally {
    await session.endSession();
  }
  if (req.app.locals.engineService) {
    setImmediate(() => req.app.locals.engineService.processPending().catch(error =>
      console.error(`Engine request processing failed: ${error.message}`)
    ));
  }
  return res.status(201).json(request);
}

async function getRequest(req, res) {
  const request = await RideRequest.findOne({ _id: req.params.id, passenger: req.user._id });
  if (!request) return res.status(404).json({ error: "Request not found" });
  return res.json(request);
}

async function cancelRequest(req, res) {
  const owned = await RideRequest.findOne({ _id: req.params.id, passenger: req.user._id });
  if (!owned) return res.status(404).json({ error: "Request not found" });
  const request = await cancelRideRequest(owned._id, req.user._id);
  return res.json(request);
}

async function getGroup(req, res) {
  const request = await RideRequest.findOne({ _id: req.params.id, passenger: req.user._id });
  if (!request) return res.status(404).json({ error: "Request not found" });
  if (!request.group) return res.status(404).json({ error: "Request is not in a group" });
  return res.json(await Group.findById(request.group).populate("requests"));
}

async function getTrip(req, res) {
  const trip = await Trip.findById(req.params.id);
  if (!trip) return res.status(404).json({ error: "Trip not found" });
  const request = await RideRequest.findOne({ trip: trip._id, passenger: req.user._id });
  if (!request) return res.status(403).json({ error: "Forbidden" });
  return res.json(trip);
}

module.exports = { createRequest, getRequest, cancelRequest, getGroup, getTrip };
