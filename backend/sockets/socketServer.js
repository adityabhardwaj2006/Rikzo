const { Server } = require("socket.io");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const Driver = require("../models/Driver");
const RideRequest = require("../models/RideRequest");
const Group = require("../models/Group");
const Trip = require("../models/Trip");
const { assertCoordinates } = require("../utilities/coordinates");
const { updateDriverLocation } = require("../services/locationService");

async function canJoinRoom(socket, room) {
  const match = /^((request|group|vehicle|trip):([a-zA-Z0-9_-]+))$/.exec(room);
  if (!match) return false;
  const type = match[2];
  const id = match[3];

  if (type === "request") {
    if (socket.user.role !== "passenger") return false;
    return Boolean(await RideRequest.findOne({ _id: id, passenger: socket.user._id }).select("_id"));
  }
  if (type === "group") {
    if (socket.user.role === "passenger") {
      return Boolean(await RideRequest.findOne({ passenger: socket.user._id, group: id }).select("_id"));
    }
    if (socket.user.role === "driver") {
      const driver = await Driver.findOne({ user: socket.user._id }).select("_id");
      return Boolean(driver && await Group.findOne({ _id: id, driver: driver._id }).select("_id"));
    }
  }
  if (type === "vehicle") {
    if (socket.user.role !== "driver") return false;
    const driver = await Driver.findOne({ user: socket.user._id }).select("_id");
    return Boolean(driver && String(driver._id) === id);
  }
  if (type === "trip") {
    if (socket.user.role === "passenger") {
      return Boolean(await RideRequest.findOne({ passenger: socket.user._id, trip: id }).select("_id"));
    }
    if (socket.user.role === "driver") {
      const driver = await Driver.findOne({ user: socket.user._id }).select("_id");
      return Boolean(driver && await Trip.findOne({ _id: id, driver: driver._id }).select("_id"));
    }
  }
  return false;
}

function registerSockets(httpServer, registry, engineService = null) {
  const io = new Server(httpServer, { cors: { origin: process.env.CORS_ORIGIN || "*" } });
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      const user = await User.findById(payload.sub);
      if (!user) return next(new Error("Unauthorized"));
      socket.user = user;
      return next();
    } catch {
      return next(new Error("Unauthorized"));
    }
  });

  io.on("connection", socket => {
    socket.on("join", async ({ room }) => {
      if (typeof room !== "string") return;
      if (!(await canJoinRoom(socket, room))) {
        socket.emit("error", { message: "Forbidden room" });
        return;
      }
      socket.join(room);
      socket.emit("room_joined", { room });
    });

    socket.on("leave", ({ room }) => {
      if (typeof room === "string") socket.leave(room);
    });

    socket.on("driver:location", async payload => {
      if (socket.user.role !== "driver") return socket.emit("error", { message: "Forbidden" });
      try {
        const lat = payload?.lat;
        const lng = payload?.lng;
        assertCoordinates(lat, lng);
        const now = Date.now();
        const last = socket.data.locationUpdateAt || 0;
        if (now - last < 1000) return socket.emit("error", { message: "Location update throttled" });
        socket.data.locationUpdateAt = now;
        const driver = await Driver.findOne({ user: socket.user._id });
        if (!driver) return socket.emit("error", { message: "Driver not found" });
        const updatedDriver = await updateDriverLocation(driver, lat, lng, now, 1000);
        const updated = updatedDriver.location;
        registry.upsert(updatedDriver);
        engineService?.processPending().catch(error => console.error(`Engine dispatch after socket location failed: ${error.message}`));
        const locationEvent = { driverId: String(driver._id), lat: updated.lat, lng: updated.lng };
        if (updatedDriver.reservationGroupId) {
          const group = await Group.findById(updatedDriver.reservationGroupId);
          if (group) engineService?.emitToGroup(group, "driver:location", locationEvent);
          const trip = await Trip.findOne({
            group: updatedDriver.reservationGroupId,
            state: { $in: ["started", "in_progress"] }
          }).select("_id");
          if (trip) io.to(`trip:${trip._id}`).emit("driver:location", locationEvent);
        } else {
          io.to(`vehicle:${driver._id}`).emit("driver:location", locationEvent);
        }
      } catch (error) {
        socket.emit("error", { message: error.statusCode ? error.message : "Invalid location update" });
      }
    });
  });

  return io;
}

module.exports = { registerSockets, canJoinRoom };
