const fs = require('fs');
const { Pool } = require('pg');

// The password comes from a mounted Kontiner Secret file when DB_PASSWORD_FILE
// is set, so it never appears in the manifest or the environment.
function readPassword() {
  if (process.env.DB_PASSWORD_FILE) {
    return fs.readFileSync(process.env.DB_PASSWORD_FILE, 'utf8').trim();
  }
  return process.env.DB_PASSWORD || '';
}

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'shop',
  user: process.env.DB_USER || 'shop',
  password: readPassword(),
  max: 10,
});

const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
  id          SERIAL PRIMARY KEY,
  sku         TEXT UNIQUE NOT NULL,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  stock       INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS orders (
  id             SERIAL PRIMARY KEY,
  customer_name  TEXT NOT NULL,
  customer_email TEXT NOT NULL,
  total_cents    INTEGER NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS order_items (
  id          SERIAL PRIMARY KEY,
  order_id    INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  quantity    INTEGER NOT NULL CHECK (quantity > 0),
  price_cents INTEGER NOT NULL
);
`;

const SEED = [
  ['KOP-001', 'Kopi Gayo 250g', 'Arabica beans from Aceh, medium roast.', 85000, 40],
  ['KOP-002', 'Kopi Toraja 250g', 'Full-bodied arabica from South Sulawesi.', 92000, 25],
  ['TEH-001', 'Teh Melati 100g', 'Jasmine tea, a Javanese classic.', 35000, 60],
  ['BTK-001', 'Batik Tote Bag', 'Hand-stamped batik cotton tote.', 120000, 15],
  ['GLA-001', 'Gula Aren 500g', 'Palm sugar block for drinks and desserts.', 28000, 80],
  ['SMB-001', 'Sambal Matah Jar', 'Balinese raw shallot sambal, 200ml.', 45000, 30],
];

// The database may still be initialising on first start: retry for a while.
async function migrate({ retries = 40, delayMs = 3000 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query(SCHEMA);
      break;
    } catch (err) {
      if (attempt >= retries) throw err;
      console.log(`database not ready (${err.code || err.message}), retry ${attempt}/${retries}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM products');
  if (rows[0].n === 0) {
    for (const p of SEED) {
      await pool.query(
        'INSERT INTO products (sku, name, description, price_cents, stock) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (sku) DO NOTHING',
        p,
      );
    }
    console.log(`seeded ${SEED.length} products`);
  }
}

module.exports = { pool, migrate };
