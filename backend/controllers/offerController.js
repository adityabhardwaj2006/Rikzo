const Offer = require("../models/Offer");
const Driver = require("../models/Driver");
const { reserveOffer, rejectOffer, conflict } = require("../services/assignmentService");
const Group = require("../models/Group");

async function myDriver(req) {
  const driver = await Driver.findOne({ user: req.user._id });
  if (!driver) throw Object.assign(new Error("Driver profile not found"), { statusCode: 404 });
  return driver;
}

async function accept(req, res) {
  const driver = await myDriver(req);
  const offer = await Offer.findOne({ _id: req.params.id, driver: driver._id });
  if (!offer) return res.status(404).json({ error: "Offer not found" });
  if (offer.state !== "pending") return res.status(409).json({ error: `Cannot accept offer in ${offer.state} state` });
  await reserveOffer(offer.group, driver._id);
  const updatedDriver = await Driver.findById(driver._id);
  req.app.locals.engineService?.registry.upsert(updatedDriver);
  const group = await Group.findById(offer.group);
  req.app.locals.engineService?.emitToGroup(group, "offer:accepted", {
    offerId: String(offer._id), groupId: String(offer.group), driverId: String(driver._id)
  });
  req.app.locals.engineService?.io?.to(`vehicle:${driver._id}`).emit("offer:accepted", {
    offerId: String(offer._id), groupId: String(offer.group)
  });
  return res.json(await Offer.findById(offer._id));
}

async function reject(req, res) {
  const driver = await myDriver(req);
  const offer = await Offer.findOne({ _id: req.params.id, driver: driver._id });
  if (!offer) return res.status(404).json({ error: "Offer not found" });
  if (offer.state !== "pending") return res.status(409).json({ error: `Cannot reject offer in ${offer.state} state` });
  const rejected = await rejectOffer(offer.group, driver._id);
  const updatedDriver = await Driver.findById(driver._id);
  req.app.locals.engineService?.registry.upsert(updatedDriver);
  const group = await Group.findById(offer.group);
  req.app.locals.engineService?.emitToGroup(group, "offer:rejected", {
    offerId: String(offer._id), groupId: String(offer.group), driverId: String(driver._id)
  });
  if (req.app.locals.engineService?.autoDispatchEnabled) {
    setImmediate(() => req.app.locals.engineService.processPending().catch(error =>
      console.error(`Engine redispatch after offer rejection failed: ${error.message}`)
    ));
  }
  return res.json(rejected);
}

module.exports = { accept, reject };
