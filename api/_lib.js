// Общие функции API каталога JOHNGALTAZ (Vercel Functions + Vercel Blob)
const crypto = require("crypto");
const { put, head, del } = require("@vercel/blob");

const CATALOG = "catalog.json";
// Откуда взять каталог при первом запуске в новом хранилище (перенос с прежнего аккаунта).
// Можно переопределить переменной окружения SOURCE_CATALOG_URL или выключить, задав "none".
const SOURCE_CATALOG = process.env.SOURCE_CATALOG_URL || "https://dtm8oylnf473mak7.public.blob.vercel-storage.com/catalog.json";

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Admin-Token");
}

function tokenFor(pass) {
  return crypto.createHmac("sha256", String(pass)).update("jg-admin-v1").digest("hex");
}
function isAdmin(req) {
  const pass = process.env.ADMIN_PASSWORD;
  if (!pass) return false;
  const got = String(req.headers["x-admin-token"] || "");
  const want = tokenFor(pass);
  return got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

function blobBase() {
  const t = process.env.BLOB_READ_WRITE_TOKEN || "";
  const m = t.match(/^vercel_blob_rw_([A-Za-z0-9]+)_/);
  return m ? `https://${m[1].toLowerCase()}.public.blob.vercel-storage.com` : "";
}

let seed;
function getSeed() {
  if (!seed) seed = require("../data/seed.json");
  return JSON.parse(JSON.stringify(seed));
}

// Обновления каталога из прайса клиента: применяются к текущему каталогу один раз, по id товара.
// Меняются цена, названия, бренд, короткие характеристики и таблица характеристик; фото, раздел и наличие не трогаются.
const IMPORTS = ["import-2026-12-11"];
function applyImports(data) {
  data.imports = Array.isArray(data.imports) ? data.imports : [];
  let changed = false;
  for (const name of IMPORTS) {
    if (data.imports.includes(name)) continue;
    let upd; try { upd = require("../data/" + name + ".json"); } catch (e) { continue; }
    for (const p of data.products || []) {
      const u = upd[String(p.id)]; if (!u) continue;
      if (u.price) p.price = u.price;
      if (u.name) p.name = u.name;
      if (u.short) p.short = u.short;
      if (u.brand) p.brand = u.brand;
      if (Array.isArray(u.specs) && u.specs.length) p.specs = u.specs;
      if (Array.isArray(u.table) && u.table.length) p.table = u.table;
      if (u.sku) { p.sku = u.sku; const k = Array.isArray(p.keywords) ? p.keywords : []; if (!k.includes(u.sku)) p.keywords = k.concat(u.sku); }
    }
    data.imports.push(name); changed = true;
  }
  return changed;
}

async function readCatalog() {
  const data = await readRaw();
  if (applyImports(data) && process.env.BLOB_READ_WRITE_TOKEN) {
    // сохраняем сразу, чтобы импорт выполнился один раз
    await writeCatalog(clean(data)).catch(() => {});
  }
  return data;
}

async function readRaw() {
  if (!process.env.BLOB_READ_WRITE_TOKEN) return await readSource();
  try {
    let url = blobBase() + "/" + CATALOG;
    let r = await fetch(url + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) {
      const h = await head(CATALOG).catch(() => null);
      if (!h) return await readSource();
      r = await fetch(h.url + "?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return await readSource();
    }
    return await r.json();
  } catch (e) {
    return getSeed();
  }
}

// Своего каталога ещё нет: берём прежний (публичный) и сразу сохраняем к себе. Фото пока остаются по старым адресам,
// в админке их переносит кнопка «Перенести фото».
async function readSource() {
  if (!SOURCE_CATALOG || SOURCE_CATALOG === "none" || (blobBase() && SOURCE_CATALOG.startsWith(blobBase() + "/"))) return getSeed();
  try {
    const r = await fetch(SOURCE_CATALOG + "?t=" + Date.now(), { cache: "no-store" });
    if (!r.ok) return getSeed();
    const data = await r.json();
    if (!data || !Array.isArray(data.products)) return getSeed();
    if (blobBase()) await writeCatalog(data).catch(() => {});
    return data;
  } catch (e) {
    return getSeed();
  }
}

// Адреса фото, которые лежат не в нашем хранилище
function foreignImages(data) {
  const own = blobBase() + "/";
  const set = new Set();
  const add = (u) => { if (u && /^https:\/\/[a-z0-9.-]+\.vercel-storage\.com\//.test(u) && !u.startsWith(own)) set.add(u); };
  for (const p of data.products || []) { add(p.img); for (const u of p.imgs || []) add(u); }
  for (const c of data.cats || []) add(c.iconImg);
  return [...set];
}

async function writeCatalog(data) {
  const body = JSON.stringify(data);
  // основная запись и резервная копия (на случай ошибки клиента) идут одновременно
  const main = put(CATALOG, body, {
    access: "public", addRandomSuffix: false, allowOverwrite: true,
    contentType: "application/json; charset=utf-8", cacheControlMaxAge: 60,
  });
  const backup = put(`backup/catalog-${new Date().toISOString().slice(0, 13)}.json`, body, {
    access: "public", addRandomSuffix: false, allowOverwrite: true,
    contentType: "application/json; charset=utf-8",
  }).catch(() => {});
  await Promise.all([main, backup]);
}

const BLOB_IMG = /^https:\/\/[a-z0-9.-]+\.vercel-storage\.com\//;
const str = (v, max = 300) => String(v == null ? "" : v).replace(/[\u0000-\u001f]/g, " ").trim().slice(0, max);
const slug = (v) => str(v, 40).toLowerCase().replace(/[^a-z0-9_-]/g, "");

// приводим каталог к безопасному виду: только данные, никакой разметки и стилей
function clean(input) {
  const cats = [];
  const seen = new Set();
  for (const c of Array.isArray(input.cats) ? input.cats : []) {
    const id = slug(c.id);
    if (!id || seen.has(id) || id === "all" || id === "new") continue;
    seen.add(id);
    const iconImg = str(c.iconImg, 400);
    cats.push({ id, ru: str(c.ru, 60) || id, kz: str(c.kz, 60), en: str(c.en, 60), hidden: !!c.hidden,
      icon: slug(c.icon), iconImg: BLOB_IMG.test(iconImg) ? iconImg : "" });
  }
  const ids = new Set();
  const products = [];
  for (const p of Array.isArray(input.products) ? input.products : []) {
    let id = parseInt(p.id, 10);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const price = p.price === "" || p.price == null ? null : Math.max(0, Math.round(Number(p.price) || 0)) || null;
    const okImg = (u) => /^(https:\/\/[a-z0-9.-]+\.vercel-storage\.com\/|images\/)/.test(u);
    const imgs = [...new Set((Array.isArray(p.imgs) ? p.imgs : []).map((u) => str(u, 400)).filter(okImg))].slice(0, 12);
    const img0 = str(p.img, 400);
    if (okImg(img0) && !imgs.includes(img0)) imgs.unshift(img0);
    products.push({
      id, cat: seen.has(slug(p.cat)) ? slug(p.cat) : (cats[0] ? cats[0].id : ""),
      brand: str(p.brand, 60), name: str(p.name, 200), short: str(p.short, 120),
      price, inStock: !!p.inStock,
      img: imgs[0] || "", imgs: imgs.slice(0, 12),
      tags: (Array.isArray(p.tags) ? p.tags : []).map((t) => str(t, 30)).filter(Boolean).slice(0, 4),
      kaspi: str(p.kaspi, 60), reviews: Math.max(0, parseInt(p.reviews, 10) || 0),
      specs: (Array.isArray(p.specs) ? p.specs : []).map((t) => str(t, 40)).filter(Boolean).slice(0, 6),
      table: (Array.isArray(p.table) ? p.table : []).filter((r) => Array.isArray(r) && r[0]).map((r) => [str(r[0], 80), str(r[1], 400)]).slice(0, 80),
      keywords: (Array.isArray(p.keywords) ? p.keywords : []).map((t) => str(t, 60)).filter(Boolean).slice(0, 12),
      sku: str(p.sku, 40),
      hidden: !!p.hidden,
    });
  }
  return { v: 1, updated: Date.now(), imports: (Array.isArray(input.imports) ? input.imports : []).map((x) => str(x, 40)).slice(0, 50), cats, products };
}

async function body(req) {
  if (req.body && typeof req.body === "object" && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

module.exports = { cors, tokenFor, isAdmin, readCatalog, writeCatalog, clean, body, put, del, foreignImages, blobBase };
