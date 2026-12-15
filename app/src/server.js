const path = require('path');
const express = require('express');
const { pool, migrate } = require('./db');

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'public')));

let ready = false;

// Liveness: the process is up. Readiness: migrations ran and the DB answers.
app.get('/healthz', (_req, res) => res.json({ ok: true }));
app.get('/ready', async (_req, res) => {
  if (!ready) return res.status(503).json({ ready: false });
  try {
    await pool.query('SELECT 1');
    res.json({ ready: true });
  } catch {
    res.status(503).json({ ready: false });
  }
});

app.get('/api/info', (_req, res) => {
  res.json({ app: 'demo-kontiner-shop', version: process.env.APP_VERSION || 'dev' });
});

app.get('/api/products', async (_req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM products ORDER BY id');
    res.json(rows);
  } catch (e) { next(e); }
});

app.get('/api/products/:id', async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM products WHERE id = $1', [req.params.id]);
    if (!rows.length) return res.status(404).json({ error: 'product not found' });
    res.json(rows[0]);
  } catch (e) { next(e); }
});

app.post('/api/products', async (req, res, next) => {
  const { sku, name, description = '', price_cents, stock = 0 } = req.body || {};
  if (!sku || !name || !Number.isInteger(price_cents)) {
    return res.status(400).json({ error: 'sku, name and integer price_cents are required' });
  }
  try {
    const { rows } = await pool.query(
      'INSERT INTO products (sku, name, description, price_cents, stock) VALUES ($1,$2,$3,$4,$5) RETURNING *',
      [sku, name, description, price_cents, stock],
    );
    res.status(201).json(rows[0]);
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'sku already exists' });
    next(e);
  }
});

app.get('/api/orders', async (_req, res, next) => {
  try {
    const { rows } = await pool.query(`
      SELECT o.*, COALESCE(json_agg(json_build_object(
               'product_id', i.product_id, 'name', p.name,
               'quantity', i.quantity, 'price_cents', i.price_cents)
             ) FILTER (WHERE i.id IS NOT NULL), '[]') AS items
        FROM orders o
        LEFT JOIN order_items i ON i.order_id = o.id
        LEFT JOIN products p ON p.id = i.product_id
       GROUP BY o.id
       ORDER BY o.id DESC
       LIMIT 50`);
    res.json(rows);
  } catch (e) { next(e); }
});

// Checkout: lock the products, check and decrement stock, record the order,
// all in one transaction.
app.post('/api/orders', async (req, res, next) => {
  const { customer_name, customer_email, items } = req.body || {};
  if (!customer_name || !customer_email || !Array.isArray(items) || !items.length) {
    return res.status(400).json({ error: 'customer_name, customer_email and items[] are required' });
  }
  for (const it of items) {
    if (!Number.isInteger(it.product_id) || !Number.isInteger(it.quantity) || it.quantity < 1) {
      return res.status(400).json({ error: 'each item needs integer product_id and quantity >= 1' });
    }
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    let total = 0;
    const lines = [];
    for (const it of items) {
      const { rows } = await client.query(
        'SELECT id, name, price_cents, stock FROM products WHERE id = $1 FOR UPDATE', [it.product_id]);
      if (!rows.length) throw Object.assign(new Error(`product ${it.product_id} not found`), { status: 404 });
      const p = rows[0];
      if (p.stock < it.quantity) {
        throw Object.assign(new Error(`not enough stock for ${p.name}`), { status: 409 });
      }
      await client.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [it.quantity, p.id]);
      total += p.price_cents * it.quantity;
      lines.push({ ...it, price_cents: p.price_cents });
    }
    const { rows: [order] } = await client.query(
      'INSERT INTO orders (customer_name, customer_email, total_cents) VALUES ($1,$2,$3) RETURNING *',
      [customer_name, customer_email, total]);
    for (const l of lines) {
      await client.query(
        'INSERT INTO order_items (order_id, product_id, quantity, price_cents) VALUES ($1,$2,$3,$4)',
        [order.id, l.product_id, l.quantity, l.price_cents]);
    }
    await client.query('COMMIT');
    res.status(201).json({ ...order, items: lines });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  } finally {
    client.release();
  }
});

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: 'internal error' });
});

const port = Number(process.env.PORT || 8080);
const server = app.listen(port, () => console.log(`shop listening on :${port}`));

migrate()
  .then(() => { ready = true; console.log('database ready'); })
  .catch((err) => { console.error('migration failed', err); process.exit(1); });

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    console.log(`${sig} received, shutting down`);
    server.close(() => pool.end().then(() => process.exit(0)));
    setTimeout(() => process.exit(0), 10000).unref();
  });
}
