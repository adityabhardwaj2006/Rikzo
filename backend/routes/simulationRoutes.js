const router = require("express").Router();
const asyncHandler = require("../middleware/asyncHandler");
const controller = require("../controllers/simulationController");

router.post("/start", asyncHandler(controller.start));
router.post("/:simulationId/restart", asyncHandler(controller.restart));

module.exports = router;
