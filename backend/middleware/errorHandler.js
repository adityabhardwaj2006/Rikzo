module.exports = (error, req, res, next) => {
  if (error.statusCode) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  if (error.code === 11000) {
    return res.status(409).json({ error: "Duplicate resource" });
  }
  console.error(error);
  return res.status(500).json({ error: "Internal server error" });
};
