const mongoose = require("mongoose");

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, lowercase: true, trim: true, unique: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ["passenger", "driver"], required: true },
  isSimulation: { type: Boolean, default: false, index: true },
  activeGroupId: { type: mongoose.Schema.Types.ObjectId, ref: "Group", default: null, index: true }
}, { timestamps: true });

module.exports = mongoose.models.User || mongoose.model("User", userSchema);
