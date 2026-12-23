require("dotenv").config();
const fs = require("fs");
const path = require("path");
const express = require("express");
const { Pool } = require("pg");

const app = express();
app.use(express.json({ limit: "40mb" }));
app.use(express.static(__dirname));

app.get(["/", "/index.html"], (_req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

function envValue(name, fallback = "") {
  return process.env[name] || fallback;
}

function getDatabaseUrl() {
  const raw = fs.existsSync(path.join(__dirname, ".env"))
    ? fs.readFileSync(path.join(__dirname, ".env"), "utf8")
    : "";
  const line = raw.split(/\r?\n/).find((item) => item.trim().startsWith("postgresql://"));
  if (line) return line.trim();
  return process.env.DATABASE_URL || "";
}

const supabaseUrl = envValue("NEXT_PUBLIC_SUPABASE_URL", envValue("SUPABASE_URL"));
const publishableKey = envValue("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", envValue("SUPABASE_PUBLISHABLE_KEY"));
const secretKey = envValue("SUPABASE_SECRET_KEY");
const pool = new Pool({
  connectionString: getDatabaseUrl(),
  ssl: getDatabaseUrl() ? { rejectUnauthorized: false } : false,
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});
let bootstrapCache = null;
let bootstrapCacheAt = 0;
const invalidateBootstrap = () => { bootstrapCache = null; bootstrapCacheAt = 0; };

async function requireAdmin(req, res, next) {
  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  if (!token) return res.status(401).json({ error: "Login required" });
  try {
    const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: publishableKey, authorization: `Bearer ${token}` },
    });
    if (!response.ok) return res.status(401).json({ error: "Invalid session" });
    const user = await response.json();
    const result = await pool.query("select 1 from public.app_admins where user_id = $1", [user.id]);
    if (!result.rowCount) return res.status(403).json({ error: "This account is not an administrator" });
    req.user = user;
    next();
  } catch (error) {
    res.status(401).json({ error: "Authentication failed" });
  }
}

app.get("/api/config", (_req, res) => {
  res.json({ supabaseUrl, publishableKey });
});

app.post("/api/admin/login", async (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: "Email and password are required" });
  if (String(email).length > 254 || String(password).length > 200) {
    return res.status(400).json({ error: "Invalid login details" });
  }
  const response = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await response.json();
  if (!response.ok) return res.status(response.status).json({ error: data.msg || data.error_description || "Login failed" });
  const admin = await pool.query("select 1 from public.app_admins where user_id = $1", [data.user.id]);
  if (!admin.rowCount) return res.status(403).json({ error: "This account is not an administrator" });
  res.json({ access_token: data.access_token });
});

app.get("/api/admin/session", requireAdmin, (req, res) => {
  res.json({ ok: true, email: req.user.email, user_id: req.user.id });
});

app.get("/api/bootstrap", async (_req, res) => {
  if (bootstrapCache && Date.now() - bootstrapCacheAt < 15000) {
    res.set("Cache-Control", "private, max-age=10");
    return res.json(bootstrapCache);
  }
  try {
    const [settings, categories, products] = await Promise.all([
      pool.query("select * from public.store_settings where id = 1"),
      pool.query("select name from public.categories order by sort_order, name"),
      pool.query("select * from public.products where stock <> 'Hidden' order by id desc"),
    ]);
    bootstrapCache = {
      store: settings.rows[0]?.name || "VVS",
      pay: settings.rows[0]?.payment || {},
      music_url: settings.rows[0]?.music_url || "",
      delivery_fee: Number(settings.rows[0]?.delivery_fee ?? 100),
      categories: categories.rows.map((row) => row.name),
      products: products.rows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        cat: row.category,
        price: Number(row.price),
        colours: row.colours,
        desc: row.description,
        days: row.delivery_days,
        stock: row.stock,
        imgs: row.images || [],
      })),
    };
    bootstrapCacheAt = Date.now();
    res.set("Cache-Control", "private, max-age=10");
    res.json(bootstrapCache);
  } catch (error) {
    res.status(500).json({ error: "Could not load the catalog" });
  }
});

app.post("/api/admin/upload", requireAdmin, async (req, res) => {
  const { dataUrl, filename } = req.body || {};
  if (!dataUrl?.startsWith("data:image/") || !secretKey) {
    return res.status(400).json({ error: "A valid image and storage credentials are required" });
  }
  const match = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
  if (!match) return res.status(400).json({ error: "Only JPG, PNG, and WebP images are supported" });
  const safeName = (filename || "product.jpg").replace(/[^a-zA-Z0-9_.-]/g, "-");
  const key = `products/${Date.now()}-${Math.random().toString(36).slice(2)}-${safeName}`;
  const response = await fetch(`${supabaseUrl}/storage/v1/object/vvs-products/${key}`, {
    method: "POST",
    headers: {
      apikey: secretKey,
      authorization: `Bearer ${secretKey}`,
      "Content-Type": match[1],
      "x-upsert": "true",
    },
    body: Buffer.from(match[2], "base64"),
  });
  if (!response.ok) {
    const text = await response.text();
    return res.status(response.status).json({ error: "Upload failed", detail: text });
  }
  res.json({ url: `${supabaseUrl}/storage/v1/object/public/vvs-products/${key}` });
});

app.post("/api/admin/music/upload-url", requireAdmin, async (req, res) => {
  const { contentType, size } = req.body || {};
  const extensions = { "audio/mpeg": "mp3", "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/wav": "wav" };
  if (!extensions[contentType] || !Number.isInteger(size) || size < 1 || size > 15 * 1024 * 1024 || !secretKey) {
    return res.status(400).json({ error: "Choose an MP3, M4A, OGG, or WAV file smaller than 15 MB" });
  }
  const key = `music/${Date.now()}-${require("crypto").randomUUID()}.${extensions[contentType]}`;
  const signed = await fetch(`${supabaseUrl}/storage/v1/object/upload/sign/vvs-products/${key}`, {
    method: "POST",
    headers: {
      apikey: secretKey,
      authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/json",
      "x-upsert": "false",
    },
  });
  const data = await signed.json().catch(() => ({}));
  if (!signed.ok || !data.token) {
    return res.status(signed.status || 502).json({ error: "Could not prepare the background song upload", detail: data.message });
  }
  res.json({ key, token: data.token, upload_url: `${supabaseUrl}/storage/v1/object/upload/sign/vvs-products/${key}` });
});

app.put("/api/admin/music", requireAdmin, async (req, res) => {
  const { key } = req.body || {};
  if (typeof key !== "string" || !/^music\/[0-9]+-[a-f0-9-]+\.(mp3|m4a|ogg|wav)$/.test(key)) {
    return res.status(400).json({ error: "Invalid background song path" });
  }
  const stored = await fetch(`${supabaseUrl}/storage/v1/object/vvs-products/${key}`, {
    method: "HEAD",
    headers: { apikey: secretKey, authorization: `Bearer ${secretKey}` },
  });
  if (!stored.ok) return res.status(400).json({ error: "The audio upload could not be verified" });
  const url = `${supabaseUrl}/storage/v1/object/public/vvs-products/${key}`;
  try {
    await pool.query("update public.store_settings set music_url=$1,updated_at=now() where id=1", [url]);
    invalidateBootstrap();
    res.json({ ok: true, music_url: url });
  } catch (error) {
    res.status(500).json({ error: "Song uploaded, but the store setting could not be saved" });
  }
});

app.delete("/api/admin/music", requireAdmin, async (_req, res) => {
  await pool.query("update public.store_settings set music_url='',updated_at=now() where id=1");
  invalidateBootstrap();
  res.json({ ok: true });
});

app.put("/api/admin/products/:id", requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const p = req.body;
  await pool.query(
    `insert into public.products
      (id,name,category,price,cost,colours,description,delivery_days,stock,images,updated_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     on conflict (id) do update set
      name=excluded.name, category=excluded.category, price=excluded.price, cost=excluded.cost,
      colours=excluded.colours, description=excluded.description, delivery_days=excluded.delivery_days,
      stock=excluded.stock, images=excluded.images, updated_at=now()`,
    [id, p.name, p.cat, p.price, p.cost || 0, p.colours || "", p.desc || "", p.days || "", p.stock || "Available", JSON.stringify(p.imgs || [])]
  );
  invalidateBootstrap();
  res.json({ ok: true });
});

app.delete("/api/admin/products/:id", requireAdmin, async (req, res) => {
  await pool.query("delete from public.products where id = $1", [Number(req.params.id)]);
  invalidateBootstrap();
  res.json({ ok: true });
});

app.put("/api/admin/categories", requireAdmin, async (req, res) => {
  const names = Array.isArray(req.body.categories) ? req.body.categories : [];
  await pool.query("delete from public.categories");
  for (let i = 0; i < names.length; i++) {
    await pool.query("insert into public.categories(name,sort_order) values($1,$2)", [names[i], i]);
  }
  invalidateBootstrap();
  res.json({ ok: true });
});

app.put("/api/admin/settings", requireAdmin, async (req, res) => {
  await pool.query(
    "update public.store_settings set name=$1,payment=$2,delivery_fee=$3,updated_at=now() where id=1",
    [req.body.store || "VVS", JSON.stringify(req.body.pay || {}), Number(req.body.delivery_fee || 100)]
  );
  invalidateBootstrap();
  res.json({ ok: true });
});

app.post("/api/orders", async (req, res) => {
  const o = req.body;
  if (!o?.number || !o?.customer || !Array.isArray(o.items) || o.items.length > 100) {
    return res.status(400).json({ error: "Invalid order" });
  }
  let subtotal = 0;
  const verifiedItems = [];
  try {
    for (const item of o.items) {
      const productId = Number(item.product_id);
      const quantity = Number(item.quantity);
      if (!Number.isInteger(productId) || productId < 1 || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
        return res.status(400).json({ error: "Invalid item or quantity" });
      }
      const result = await pool.query(
        "select id,name,price,stock from public.products where id=$1",
        [productId]
      );
      const product = result.rows[0];
      if (!product || product.stock === "Hidden" || product.stock === "Out of stock") {
        return res.status(400).json({ error: "A product is unavailable" });
      }
      const price = Number(product.price);
      subtotal += price * quantity;
      verifiedItems.push([product.name, quantity, price]);
    }
  } catch (error) {
    return res.status(500).json({ error: "Could not verify the order" });
  }
  const settings = await pool.query("select delivery_fee from public.store_settings where id=1");
  const deliveryFee = o.delivery_method === "Customer collection"
    ? 0
    : Number(settings.rows[0]?.delivery_fee ?? 100);
  const total = subtotal + deliveryFee;
  await pool.query(
    `insert into public.orders(number,customer,items,subtotal,delivery_fee,total,payment_method)
     values($1,$2,$3,$4,$5,$6,$7)`,
    [o.number, JSON.stringify(o.customer), JSON.stringify(verifiedItems), subtotal, deliveryFee, total, o.payment_method]
  );
  res.status(201).json({ ok: true, subtotal, delivery_fee: deliveryFee, total });
});

app.get("/api/admin/orders", requireAdmin, async (_req, res) => {
  const result = await pool.query("select * from public.orders order by created_at desc");
  res.json(result.rows);
});

if (require.main === module) {
  const port = Number(process.env.PORT || 8091);
  app.listen(port, "127.0.0.1", () => console.log(`VVS Store API running at http://127.0.0.1:${port}`));
}

module.exports = app;
