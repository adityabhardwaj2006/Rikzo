const mongoose = require("mongoose");

const tripSchema = new mongoose.Schema({
  group: { type: mongoose.Schema.Types.ObjectId, ref: "Group", required: true, unique: true, index: true },
  driver: { type: mongoose.Schema.Types.ObjectId, ref: "Driver", required: true, index: true },
  requests: [{ type: mongoose.Schema.Types.ObjectId, ref: "RideRequest", required: true }],
  state: { type: String, enum: ["assigned", "started", "in_progress", "completed", "cancelled", "orphaned"], default: "assigned", index: true },
  startedAt: Date,
  expectedEndAt: Date,
  lastUpdatedAt: Date,
  completedAt: Date,
  startLocation: { lat: Number, lng: Number },
  lastLocation: { lat: Number, lng: Number },
  waypoints: [{ lat: Number, lng: Number }],
  totalDistanceKm: Number,
  speedKmh: Number,
  estimatedDurationMs: Number,
  passengerCount: Number,
  emptyDistanceKm: Number,
  distanceTravelledKm: { type: Number, default: 0 },
  fareSummaries: [{
    requestId: { type: mongoose.Schema.Types.ObjectId, ref: "RideRequest", required: true },
    currency: { type: String, required: true },
    distanceKm: { type: Number, required: true },
    baseFare: { type: Number, required: true },
    perKmRate: { type: Number, required: true },
    distanceFare: { type: Number, required: true },
    subtotal: { type: Number, required: true },
    promoCode: { type: String, default: null },
    discountRate: { type: Number, required: true },
    discountAmount: { type: Number, required: true },
    totalFare: { type: Number, required: true }
  }],
  cancelReason: String
}, { timestamps: true });

module.exports = mongoose.models.Trip || mongoose.model("Trip", tripSchema);
