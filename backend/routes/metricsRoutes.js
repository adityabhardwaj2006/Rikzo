const router = require("express").Router();
const asyncHandler = require("../middleware/asyncHandler");
const { authenticate, authorize } = require("../middleware/auth");

router.get("/", authenticate, authorize("driver"), asyncHandler(async (req, res) => {
  const engineService = req.app.locals.engineService;
  if (!engineService) return res.status(503).json({ error: "Engine service is unavailable" });
  return res.json(await engineService.metrics());
}));

module.exports = router;
