// Админ-панель: вход, чтение и сохранение каталога, загрузка фото
const crypto = require("crypto");
const { cors, tokenFor, isAdmin, readCatalog, writeCatalog, clean, body, put, del } = require("./_lib");

module.exports = async (req, res) => {
  cors(res);
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(204).end();
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  let b;
  try { b = await body(req); } catch (e) { return res.status(400).json({ error: "Неверный запрос" }); }

  if (b.action === "login") {
    const pass = process.env.ADMIN_PASSWORD || "";
    if (!pass || String(b.password || "") !== pass) {
      await new Promise((r) => setTimeout(r, 800));
      return res.status(401).json({ error: "Неверный пароль" });
    }
    return res.json({ token: tokenFor(pass) });
  }

  if (!isAdmin(req)) return res.status(401).json({ error: "Войдите заново" });

  try {
    if (b.action === "get") return res.json(await readCatalog());

    if (b.action === "save") {
      const data = clean(b.catalog || {});
      if (!data.cats.length) return res.status(400).json({ error: "Нужна хотя бы одна категория" });
      await writeCatalog(data);
      return res.json({ ok: true, updated: data.updated, cats: data.cats.length, products: data.products.length });
    }

    if (b.action === "upload") {
      const m = String(b.data || "").match(/^data:image\/(webp|jpeg|png);base64,(.+)$/);
      if (!m) return res.status(400).json({ error: "Нужна картинка webp, jpg или png" });
      const buf = Buffer.from(m[2], "base64");
      if (buf.length > 3 * 1024 * 1024) return res.status(400).json({ error: "Фото больше 3 МБ" });
      const ext = m[1] === "jpeg" ? "jpg" : m[1];
      const r = await put(`img/${Date.now()}-${crypto.randomBytes(4).toString("hex")}.${ext}`, buf, {
        access: "public", addRandomSuffix: false, contentType: "image/" + m[1], cacheControlMaxAge: 31536000,
      });
      return res.json({ url: r.url });
    }

    if (b.action === "delimg") {
      const u = String(b.url || "");
      if (/^https:\/\/[a-z0-9.-]+\.public\.blob\.vercel-storage\.com\/img\//.test(u)) await del(u).catch(() => {});
      return res.json({ ok: true });
    }
  } catch (e) {
    return res.status(500).json({ error: "Ошибка сервера: " + (e.message || e) });
  }
  return res.status(400).json({ error: "Неизвестное действие" });
};
