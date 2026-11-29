// db.js
// طبقة الاتصال بقاعدة البيانات + إنشاء كل الجداول (القديمة والجديدة).
// بيستخدم better-sqlite3 لو متاحة، وإلا بيستخدم sqlite المدمجة في Node (node:sqlite).

const path = require('path');
const fs = require('fs');
require('dotenv').config();

const DB_PATH = process.env.DB_PATH || './database/store.db';
const absolutePath = path.isAbsolute(DB_PATH) ? DB_PATH : path.resolve(__dirname, DB_PATH);

const dbDir = path.dirname(absolutePath);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

let db;
try {
  const Database = require('better-sqlite3');
  db = new Database(absolutePath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
} catch (e) {
  const { DatabaseSync } = require('node:sqlite');
  const raw = new DatabaseSync(absolutePath);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db = {
    prepare: (sql) => {
      const st = raw.prepare(sql);
      return {
        get: (...args) => st.get(...args),
        all: (...args) => st.all(...args),
        run: (...args) => st.run(...args),
      };
    },
    exec: (sql) => raw.exec(sql),
    pragma: (text, options) => {
      const rows = raw.prepare('PRAGMA ' + text).all();
      if (options && options.simple) return rows[0] ? Object.values(rows[0])[0] : undefined;
      return rows;
    },
    transaction: (fn) => (...args) => {
      raw.exec('BEGIN');
      try {
        const result = fn(...args);
        raw.exec('COMMIT');
        return result;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    },
    close: () => raw.close(),
  };
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      username      TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      slug       TEXT NOT NULL UNIQUE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active  INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      image_path TEXT
    );

    CREATE TABLE IF NOT EXISTS brands (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      slug       TEXT NOT NULL UNIQUE,
      logo_path  TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active  INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS products (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      category_id    INTEGER NOT NULL,
      name           TEXT NOT NULL,
      description    TEXT,
      price          REAL NOT NULL,
      image_path     TEXT,
      is_visible     INTEGER NOT NULL DEFAULT 1,
      created_at     TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at     TEXT NOT NULL DEFAULT (datetime('now')),
      brand_id       INTEGER REFERENCES brands(id) ON DELETE SET NULL,
      discount_type  TEXT,
      discount_value REAL,
      discount_label TEXT,
      FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS offers (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      title       TEXT NOT NULL,
      image_path  TEXT NOT NULL,
      link_url    TEXT,
      sort_order  INTEGER NOT NULL DEFAULT 0,
      is_active   INTEGER NOT NULL DEFAULT 1,
      created_at  TEXT NOT NULL DEFAULT (datetime('now')),
      caption     TEXT,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS offer_products (
      offer_id   INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      PRIMARY KEY (offer_id, product_id),
      FOREIGN KEY (offer_id) REFERENCES offers(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS offer_groups (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      offer_id   INTEGER NOT NULL,
      name       TEXT NOT NULL,
      slug       TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active  INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (offer_id) REFERENCES offers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS offer_group_products (
      group_id   INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      PRIMARY KEY (group_id, product_id),
      FOREIGN KEY (group_id) REFERENCES offer_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS promo_codes (
      id             INTEGER PRIMARY KEY AUTOINCREMENT,
      code           TEXT NOT NULL UNIQUE,
      discount_type  TEXT NOT NULL,
      discount_value REAL NOT NULL,
      min_order      REAL,
      max_uses       INTEGER,
      used_count     INTEGER NOT NULL DEFAULT 0,
      expires_at     TEXT,
      is_active      INTEGER NOT NULL DEFAULT 1,
      created_at     TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS orders (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      order_number  TEXT NOT NULL UNIQUE,
      customer_name TEXT NOT NULL,
      address       TEXT NOT NULL,
      phone         TEXT NOT NULL,
      phone_alt     TEXT,
      total_amount  REAL NOT NULL,
      status        TEXT NOT NULL DEFAULT 'new',
      created_at    TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id      INTEGER NOT NULL,
      product_id    INTEGER NOT NULL,
      product_name  TEXT NOT NULL,
      unit_price    REAL NOT NULL,
      quantity      INTEGER NOT NULL,
      line_total    REAL NOT NULL,
      FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
    );

    CREATE INDEX IF NOT EXISTS idx_products_category  ON products(category_id);
    CREATE INDEX IF NOT EXISTS idx_products_visible   ON products(is_visible);
    CREATE INDEX IF NOT EXISTS idx_orders_status      ON orders(status);
    CREATE INDEX IF NOT EXISTS idx_order_items_order  ON order_items(order_id);
  `);
}

// لو القاعدة قديمة (اتعملت قبل الميزات الجديدة)، بنضيف الأعمدة الناقصة من غير ما نمس البيانات.
function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

function upgradeSchema() {
  ensureColumn('categories', 'image_path', 'TEXT');
  ensureColumn('products', 'brand_id', 'INTEGER REFERENCES brands(id) ON DELETE SET NULL');
  ensureColumn('products', 'discount_type', 'TEXT');
  ensureColumn('products', 'discount_value', 'REAL');
  ensureColumn('products', 'discount_label', 'TEXT');
  ensureColumn('offers', 'caption', 'TEXT');
  ensureColumn('offers', 'description', 'TEXT');
  ensureColumn('orders', 'promo_code', 'TEXT');
  ensureColumn('orders', 'discount_amount', 'REAL NOT NULL DEFAULT 0');
  db.exec('CREATE INDEX IF NOT EXISTS idx_products_brand ON products(brand_id)');
}

initSchema();
upgradeSchema();

module.exports = db;
