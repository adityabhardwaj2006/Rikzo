const Group = require("../models/Group");
const { dissolveGroup } = require("../services/assignmentService");

async function formAvailableGroups(req, res) {
  const engineService = req.app.locals.engineService;
  if (!engineService) return res.status(503).json({ error: "Engine service is unavailable" });
  const offers = await engineService.processPending();
  return res.json({ offersCreated: offers.length });
}

async function dissolve(req, res) {
  await dissolveGroup(req.params.id, req.body.reason || "manual_dissolve");
  return res.json(await Group.findById(req.params.id));
}

module.exports = { formAvailableGroups, dissolve };
