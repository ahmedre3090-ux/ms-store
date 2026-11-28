// migrate-offers-v2.js
// Migration لإضافة العروض المتقدمة (مجموعات + أصناف مباشرة).
// آمن لتشغيله أكثر من مرة (idempotent).

require('dotenv').config();
const db = require('./db');

console.log('--- Migration: العروض المتقدمة (v2) ---');

function columnExists(table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some(c => c.name === column);
}

function tableExists(name) {
  const row = db.prepare(
    `SELECT name FROM sqlite_master WHERE type='table' AND name=?`
  ).get(name);
  return !!row;
}

// ===== 1) إضافة أعمدة لجدول offers =====
if (!columnExists('offers', 'caption')) {
  db.exec(`ALTER TABLE offers ADD COLUMN caption TEXT`);
  console.log('✅ تم إضافة عمود caption إلى offers');
} else {
  console.log('ℹ️  عمود caption موجود بالفعل');
}

if (!columnExists('offers', 'description')) {
  db.exec(`ALTER TABLE offers ADD COLUMN description TEXT`);
  console.log('✅ تم إضافة عمود description إلى offers');
} else {
  console.log('ℹ️  عمود description موجود بالفعل');
}

// ===== 2) جدول offer_groups =====
if (!tableExists('offer_groups')) {
  db.exec(`
    CREATE TABLE offer_groups (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      offer_id   INTEGER NOT NULL,
      name       TEXT NOT NULL,
      slug       TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active  INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (offer_id) REFERENCES offers(id) ON DELETE CASCADE,
      UNIQUE (offer_id, slug)
    );
    CREATE INDEX idx_offer_groups_offer ON offer_groups(offer_id);
  `);
  console.log('✅ تم إنشاء جدول offer_groups');
} else {
  console.log('ℹ️  جدول offer_groups موجود بالفعل');
}

// ===== 3) جدول offer_group_products (many-to-many) =====
if (!tableExists('offer_group_products')) {
  db.exec(`
    CREATE TABLE offer_group_products (
      group_id   INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      PRIMARY KEY (group_id, product_id),
      FOREIGN KEY (group_id) REFERENCES offer_groups(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
    CREATE INDEX idx_ogp_group ON offer_group_products(group_id);
    CREATE INDEX idx_ogp_product ON offer_group_products(product_id);
  `);
  console.log('✅ تم إنشاء جدول offer_group_products');
} else {
  console.log('ℹ️  جدول offer_group_products موجود بالفعل');
}

// ===== 4) جدول offer_products (أصناف مباشرة بدون مجموعة) =====
if (!tableExists('offer_products')) {
  db.exec(`
    CREATE TABLE offer_products (
      offer_id   INTEGER NOT NULL,
      product_id INTEGER NOT NULL,
      PRIMARY KEY (offer_id, product_id),
      FOREIGN KEY (offer_id) REFERENCES offers(id) ON DELETE CASCADE,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
    );
    CREATE INDEX idx_op_offer ON offer_products(offer_id);
    CREATE INDEX idx_op_product ON offer_products(product_id);
  `);
  console.log('✅ تم إنشاء جدول offer_products');
} else {
  console.log('ℹ️  جدول offer_products موجود بالفعل');
}

console.log('--- Migration اكتمل بنجاح ---');