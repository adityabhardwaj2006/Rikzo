const mongoose = require("mongoose");

const rideRequestSchema = new mongoose.Schema({
  passenger: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  pickup: { lat: Number, lng: Number, address: String },
  dropoff: { lat: Number, lng: Number, address: String },
  passengers: { type: Number, min: 1, max: 2, default: 1 },
  share: { type: Boolean, default: false },
  promoCode: { type: String, enum: ["BOOKNEW"], default: null },
  isSimulation: { type: Boolean, default: false, index: true },
  simulationSourceRequest: { type: mongoose.Schema.Types.ObjectId, ref: "RideRequest" },
  simulationSeededAt: { type: Date, select: false },
  matchingAttempts: { type: Number, min: 0, default: 0 },
  lastMatchingAttemptAt: Date,
  fallbackChoice: { type: String, enum: ["wait", "solo", "cancel"], default: "wait" },
  state: {
    type: String,
    enum: ["pending", "grouped", "offered", "accepted", "started", "completed", "cancelled", "expired"],
    default: "pending",
    index: true
  },
  group: { type: mongoose.Schema.Types.ObjectId, ref: "Group", default: null },
  trip: { type: mongoose.Schema.Types.ObjectId, ref: "Trip", default: null },
  idempotencyKey: { type: String, required: true, index: true },
  cancelledAt: Date
}, { timestamps: true });

rideRequestSchema.index({ passenger: 1, state: 1 });
rideRequestSchema.index({ idempotencyKey: 1, passenger: 1 }, { unique: true });

module.exports = mongoose.models.RideRequest || mongoose.model("RideRequest", rideRequestSchema);
