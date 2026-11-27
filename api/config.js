module.exports = (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.status(200).json({
    apiBase: (process.env.API_BASE || "").replace(/\/+$/, "")
  });
};
