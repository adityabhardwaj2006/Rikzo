require("dotenv").config();
const http = require("http");
const { validateEnv } = require("./config/env");
const { connectDatabase } = require("./config/database");
const { createApp } = require("./app");
const { registerSockets } = require("./sockets/socketServer");
const { DriverRegistry } = require("./registry/driverRegistry");
const { EngineService } = require("./services/engineService");
const Driver = require("./models/Driver");
const { recoverOrphans, synchronizePassengerGroupLeases } = require("./services/assignmentService");

async function start() {
  const env = validateEnv();
  await connectDatabase(env.mongodbUri);
  await recoverOrphans();
  await synchronizePassengerGroupLeases();
  const registry = new DriverRegistry();
  const drivers = await Driver.find({});
  for (const driver of drivers) registry.upsert(driver);
  const engineService = new EngineService({ registry });
  const app = createApp({ engineService });
  const httpServer = http.createServer(app);
  const io = registerSockets(httpServer, registry, engineService);
  engineService.setSocketServer(io);
  engineService.startScheduler();
  httpServer.listen(env.port, '0.0.0.0',() => {
    console.log(`Rikzo backend listening on port ${env.port}`);
  });
  return { app, httpServer, io, registry, engineService };
}

if (require.main === module) {
  start().catch(error => {
    if (error?.name === "MongooseServerSelectionError" || error?.name === "MongoServerSelectionError") {
      console.error("MongoDB connection failed: unable to reach the configured MongoDB server.");
      console.error(error.message);
    } else if (error?.name === "MongoParseError") {
      console.error("MongoDB connection failed: invalid MONGODB_URI.");
    } else {
      console.error(`Server startup failed: ${error?.message || error?.name || "UnknownError"}`);
    }
    process.exit(1);
  });
}

module.exports = { start };
