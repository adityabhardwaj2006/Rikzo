const mongoose = require("mongoose");

const groupSchema = new mongoose.Schema({
  requests: [{ type: mongoose.Schema.Types.ObjectId, ref: "RideRequest", required: true }],
  state: { type: String, enum: ["forming", "formed", "offering", "claimed", "trip", "dissolved", "completed"], default: "forming", index: true },
  seatsOccupied: { type: Number, min: 0, default: 0 },
  driver: { type: mongoose.Schema.Types.ObjectId, ref: "Driver", default: null },
  dispatchedAt: Date,
  pickup: { lat: Number, lng: Number },
  dropoff: { lat: Number, lng: Number },
  route: { type: mongoose.Schema.Types.Mixed, default: null },
  dissolveReason: String
}, { timestamps: true });

groupSchema.index({ driver: 1, state: 1 });

module.exports = mongoose.models.Group || mongoose.model("Group", groupSchema);
