// migrate-brands-discounts.js
// Migration لإضافة العلامات التجارية + خصومات الأصناف.
// آمن لتشغيله أكثر من مرة.

require('dotenv').config();
const db = require('./db');

console.log('--- Migration: Brands + Discounts ---');

function columnExists(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === column);
}
function tableExists(name) {
  return !!db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`).get(name);
}

// ===== 1) جدول brands =====
if (!tableExists('brands')) {
  db.exec(`
    CREATE TABLE brands (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      name       TEXT NOT NULL,
      slug       TEXT NOT NULL UNIQUE,
      logo_path  TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active  INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX idx_brands_active ON brands(is_active);
  `);
  console.log('✅ تم إنشاء جدول brands');
} else {
  console.log('ℹ️  جدول brands موجود بالفعل');
}

// ===== 2) عمود brand_id في products =====
if (!columnExists('products', 'brand_id')) {
  db.exec(`ALTER TABLE products ADD COLUMN brand_id INTEGER REFERENCES brands(id) ON DELETE SET NULL`);
  console.log('✅ تم إضافة عمود brand_id إلى products');
} else {
  console.log('ℹ️  عمود brand_id موجود بالفعل');
}

// ===== 3) أعمدة الخصم في products =====
if (!columnExists('products', 'discount_type')) {
  db.exec(`ALTER TABLE products ADD COLUMN discount_type TEXT`);
  console.log('✅ تم إضافة عمود discount_type إلى products');
} else {
  console.log('ℹ️  عمود discount_type موجود بالفعل');
}

if (!columnExists('products', 'discount_value')) {
  db.exec(`ALTER TABLE products ADD COLUMN discount_value REAL`);
  console.log('✅ تم إضافة عمود discount_value إلى products');
} else {
  console.log('ℹ️  عمود discount_value موجود بالفعل');
}

if (!columnExists('products', 'discount_label')) {
  db.exec(`ALTER TABLE products ADD COLUMN discount_label TEXT`);
  console.log('✅ تم إضافة عمود discount_label إلى products');
} else {
  console.log('ℹ️  عمود discount_label موجود بالفعل');
}

// ===== 4) إضافة علامات تجارية مبدئية (اختياري) =====
const seedBrands = [
  { name: 'Capixy', slug: 'capixy', sort_order: 1 },
  { name: 'Vichy', slug: 'vichy', sort_order: 2 },
  { name: 'La Roche-Posay', slug: 'la-roche-posay', sort_order: 3 },
  { name: 'Eucerin', slug: 'eucerin', sort_order: 4 },
  { name: 'Cetaphil', slug: 'cetaphil', sort_order: 5 },
  { name: 'Neutrogena', slug: 'neutrogena', sort_order: 6 },
];

const findBrand = db.prepare('SELECT id FROM brands WHERE slug = ?');
const insertBrand = db.prepare('INSERT INTO brands (name, slug, sort_order, is_active) VALUES (?, ?, ?, 1)');
let addedBrands = 0;
for (const b of seedBrands) {
  if (!findBrand.get(b.slug)) {
    insertBrand.run(b.name, b.slug, b.sort_order);
    addedBrands++;
  }
}
console.log(`✅ العلامات التجارية: تمت إضافة ${addedBrands} علامة جديدة.`);

console.log('--- Migration اكتمل بنجاح ---');