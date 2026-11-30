const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const Driver = require("../models/Driver");

function sign(user) {
  return jwt.sign({ sub: String(user._id), role: user.role }, process.env.JWT_SECRET, { expiresIn: "12h" });
}

async function register(req, res) {
  const { name, email, password, role = "passenger", vehicleNumber, capacity } = req.body;
  if (!name || !email || !password || !["passenger", "driver"].includes(role)) {
    return res.status(400).json({ error: "Invalid registration" });
  }
  if (role === "driver" && (!vehicleNumber || !Number.isInteger(Number(capacity)))) {
    return res.status(400).json({ error: "Driver vehicle details required" });
  }
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await User.create({ name, email, passwordHash, role });
  if (role === "driver") {
    await Driver.create({ user: user._id, vehicleNumber, capacity: Number(capacity) });
  }
  return res.status(201).json({ token: sign(user), user: { id: user._id, name, email, role } });
}

async function login(req, res) {
  const { email, password } = req.body;
  const user = await User.findOne({ email: String(email || "").toLowerCase() }).select("+passwordHash");
  if (!user || !(await bcrypt.compare(password || "", user.passwordHash))) {
    return res.status(401).json({ error: "Invalid credentials" });
  }
  return res.json({ token: sign(user), user: { id: user._id, name: user.name, email: user.email, role: user.role } });
}

module.exports = { register, login };
