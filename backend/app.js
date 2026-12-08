const express = require("express");
const mongoose = require("mongoose");
const authRoutes = require("./routes/authRoutes");
const requestRoutes = require("./routes/requestRoutes");
const driverRoutes = require("./routes/driverRoutes");
const metricsRoutes = require("./routes/metricsRoutes");
const simulationRoutes = require("./routes/simulationRoutes");
const { SimulationRunService } = require("./services/simulationRunService");
const errorHandler = require("./middleware/errorHandler");

function createApp({ engineService = null, simulationRunService = null } = {}) {
  const app = express();
  app.locals.engineService = engineService;
  app.locals.simulationRunService = simulationRunService ||
    new SimulationRunService({ graphEtaProvider: engineService?.etaProvider || null });
  app.use(express.json({ limit: "1mb" }));
  app.get("/health", (req, res) => res.json({
    http: "running",
    mongodb: mongoose.connection.readyState === 1 ? "connected" : "disconnected"
  }));
  app.get("/api/health", (req, res) => res.json({
    http: "running",
    mongodb: mongoose.connection.readyState === 1 ? "connected" : "disconnected"
  }));
  app.use("/api/auth", authRoutes);
  app.use("/api/requests", requestRoutes);
  app.use("/api/drivers", driverRoutes);
  app.use("/api/metrics", metricsRoutes);
  app.use("/api/simulation", simulationRoutes);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
