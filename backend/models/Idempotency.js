const mongoose = require("mongoose");

const idempotencySchema = new mongoose.Schema({
  key: { type: String, required: true },
  passenger: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  request: { type: mongoose.Schema.Types.ObjectId, ref: "RideRequest", required: true }
}, { timestamps: true });

idempotencySchema.index({ key: 1, passenger: 1 }, { unique: true });

module.exports = mongoose.models.Idempotency || mongoose.model("Idempotency", idempotencySchema);
