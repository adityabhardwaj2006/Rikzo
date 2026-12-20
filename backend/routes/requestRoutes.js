const router = require("express").Router();
const asyncHandler = require("../middleware/asyncHandler");
const { authenticate, authorize } = require("../middleware/auth");
const c = require("../controllers/requestController");

router.use(authenticate);
router.post("/estimate", authorize("passenger"), asyncHandler(c.estimateFare));
router.post("/", authorize("passenger"), asyncHandler(c.createRequest));
router.get("/:id/matching", authorize("passenger"), asyncHandler(c.getMatchingStatus));
router.get("/:id", authorize("passenger"), asyncHandler(c.getRequest));
router.post("/:id/cancel", authorize("passenger"), asyncHandler(c.cancelRequest));
router.get("/:id/group", authorize("passenger"), asyncHandler(c.getGroup));
router.get("/trips/:id", authorize("passenger"), asyncHandler(c.getTrip));

router.get("/:id/live", authorize("passenger"), asyncHandler(c.getLive));

module.exports = router;
