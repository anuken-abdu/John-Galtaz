// Курсы валют для пересчёта цен на сайте: официальный курс Национального банка РК на сегодня,
// запасной источник — open.er-api.com. Ответ кэшируется на 30 минут.
const { cors } = require("./_lib");

async function nbrk() {
  const d = new Date(Date.now() + 5 * 3600e3); // время Алматы
  const f = `${String(d.getUTCDate()).padStart(2, "0")}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${d.getUTCFullYear()}`;
  const xml = await fetch(`https://nationalbank.kz/rss/get_rates.cfm?fdate=${f}`, { headers: { "user-agent": "Mozilla/5.0" } }).then((r) => r.text());
  const out = {};
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const t = (m[1].match(/<title>\s*([A-Z]{3})\s*<\/title>/) || [])[1];
    const v = parseFloat(((m[1].match(/<description>\s*([\d.,]+)\s*<\/description>/) || [])[1] || "").replace(",", "."));
    const q = parseFloat((m[1].match(/<quant>\s*(\d+)\s*<\/quant>/) || [])[1] || "1");
    if (t && v > 0) out[t] = v / q; // тенге за 1 единицу валюты
  }
  if (!out.USD || !out.RUB) throw new Error("nbrk");
  return { src: "Национальный банк РК", date: f, kzt: { USD: out.USD, RUB: out.RUB } };
}
async function erapi() {
  const d = await fetch("https://open.er-api.com/v6/latest/KZT").then((r) => r.json());
  if (!d || d.result !== "success") throw new Error("erapi");
  return { src: "open.er-api.com", date: d.time_last_update_utc || "", kzt: { USD: 1 / d.rates.USD, RUB: 1 / d.rates.RUB } };
}

module.exports = async (req, res) => {
  cors(res);
  if (req.method === "OPTIONS") return res.status(204).end();
  let r;
  try { r = await nbrk(); } catch (e) { try { r = await erapi(); } catch (e2) { res.status(502).json({ error: "rates" }); return; } }
  res.setHeader("Cache-Control", "public, max-age=600, s-maxage=1800, stale-while-revalidate=86400");
  // RATES на сайте — сколько валюты за 1 тенге
  res.status(200).json({ ok: true, src: r.src, date: r.date, RUB: 1 / r.kzt.RUB, USD: 1 / r.kzt.USD, kzt: r.kzt, at: Date.now() });
};
