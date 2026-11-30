const mongoose = require("mongoose");

const offerSchema = new mongoose.Schema({
  group: { type: mongoose.Schema.Types.ObjectId, ref: "Group", required: true, index: true },
  driver: { type: mongoose.Schema.Types.ObjectId, ref: "Driver", required: true, index: true },
  state: { type: String, enum: ["pending", "accepted", "rejected", "expired", "cancelled"], default: "pending", index: true },
  expiresAt: { type: Date, required: true },
  respondedAt: Date
}, { timestamps: true });

offerSchema.index({ driver: 1, state: 1 });
offerSchema.index({ group: 1, driver: 1 }, { unique: true });

module.exports = mongoose.models.Offer || mongoose.model("Offer", offerSchema);
