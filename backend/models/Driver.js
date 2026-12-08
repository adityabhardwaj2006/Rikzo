const mongoose = require("mongoose");

const driverSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true, index: true },
  vehicleNumber: { type: String, required: true, trim: true, unique: true },
  capacity: { type: Number, required: true, min: 1, max: 12 },
  isSimulation: { type: Boolean, default: false, index: true },
  simulationSourceRequest: { type: mongoose.Schema.Types.ObjectId, ref: "RideRequest" },
  status: { type: String, enum: ["offline", "available", "reserved", "on_trip"], default: "offline" },
  reservationGroupId: { type: mongoose.Schema.Types.ObjectId, ref: "Group", default: null },
  location: {
    lat: { type: Number, default: null },
    lng: { type: Number, default: null },
    heartbeatAt: { type: Date, default: null }
  },
  lastTripEndAt: { type: Date, default: null },
  chargePercent: { type: Number, min: 0, max: 100, default: 100 }
}, { timestamps: true });

driverSchema.index({ status: 1, "location.lat": 1, "location.lng": 1 });

module.exports = mongoose.models.Driver || mongoose.model("Driver", driverSchema);
