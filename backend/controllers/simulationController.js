async function start(req, res) {
  const simulation = await req.app.locals.simulationRunService.start(req.body);
  return res.status(201).json(simulation);
}

async function restart(req, res) {
  const simulation = await req.app.locals.simulationRunService.restart(
    req.params.simulationId,
    req.body
  );
  return res.json(simulation);
}

async function get(req, res) {
  const simulation = req.app.locals.simulationRunService.get(req.params.simulationId);
  return res.json(simulation);
}

module.exports = { start, restart, get };
