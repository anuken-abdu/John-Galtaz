// Публичный каталог для сайта: GET /api/catalog/
const { cors, readCatalog } = require("./_lib");

module.exports = async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  const data = await readCatalog();
  data.cats = (data.cats || []).filter((c) => !c.hidden);
  const vis = new Set(data.cats.map((c) => c.id));
  data.products = (data.products || []).filter((p) => !p.hidden && vis.has(p.cat));
  res.setHeader("Cache-Control", "public, max-age=0, s-maxage=30, stale-while-revalidate=600");
  res.status(200).json(data);
};
