const router = require("express").Router();
const asyncHandler = require("../middleware/asyncHandler");
const { authenticate, authorize } = require("../middleware/auth");
const c = require("../controllers/driverController");
const offers = require("../controllers/offerController");
const groups = require("../controllers/groupController");
const { startTrip } = require("../services/assignmentService");
const Group = require("../models/Group");

router.use(authenticate, authorize("driver"));
router.put("/availability", asyncHandler(c.setAvailability));
router.put("/location", asyncHandler(c.updateLocation));
router.get("/offers", asyncHandler(c.getOffers));
router.post("/offers/:id/accept", asyncHandler(offers.accept));
router.post("/offers/:id/reject", asyncHandler(offers.reject));
router.get("/trips/active", asyncHandler(c.getActiveTrip));
router.post("/trips/:id/start", asyncHandler(async (req, res) => {
  const Driver = require("../models/Driver");
  const mongoose = require("mongoose");
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(409).json({ error: "Invalid group state" });
  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) return res.status(404).json({ error: "Driver profile not found" });
  const result = await startTrip(req.params.id, driver._id);
  const group = await Group.findById(req.params.id);
  req.app.locals.engineService?.emitToGroup(group, "trip:started", {
    tripId: String(result._id), groupId: String(group._id), driverId: String(driver._id)
  });
  if (req.app.locals.engineService?.io) {
    const tripEvent = result.toObject();
    delete tripEvent.fareSummaries;
    req.app.locals.engineService.io.to(`trip:${result._id}`).emit("trip:started", tripEvent);
  }
  return res.json(result);
}));
router.post("/trips/:id/complete", asyncHandler(c.completeTrip));
router.post("/trips/:id/cancel", asyncHandler(c.cancelTrip));

router.post("/groups/form", asyncHandler(groups.formAvailableGroups));
router.post("/groups/:id/dissolve", asyncHandler(groups.dissolve));

module.exports = router;
