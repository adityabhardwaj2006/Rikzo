const requiredInProduction = ["MONGODB_URI", "JWT_SECRET"];

function validateEnv({ allowTestMemory = false } = {}) {
  const missing = requiredInProduction.filter(name => !process.env[name]);
  if (!allowTestMemory && missing.length) {
    throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  }
  if (process.env.MONGODB_URI && process.env.MONGODB_URI.includes("<")) {
    throw new Error("MONGODB_URI still contains placeholders; configure your MongoDB Atlas URI.");
  }
  return {
    mongodbUri: process.env.MONGODB_URI,
    jwtSecret: process.env.JWT_SECRET,
    port: Number(process.env.PORT || 4000),
    corsOrigin: process.env.CORS_ORIGIN || "*",
    testMongoUri: process.env.TEST_MONGODB_URI
  };
}

module.exports = { validateEnv };
