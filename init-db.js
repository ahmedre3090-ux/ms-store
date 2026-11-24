// init-db.js
// سكريبت يُشغّل مرة واحدة لتهيئة قاعدة البيانات.

require('dotenv').config();
const bcrypt = require('bcryptjs');
const db = require('./db');

console.log('--- تهيئة قاعدة البيانات ---');

const adminUsername = process.env.ADMIN_USERNAME;
const adminPassword = process.env.ADMIN_PASSWORD;

if (!adminUsername || !adminPassword) {
  console.error('❌ خطأ: ADMIN_USERNAME أو ADMIN_PASSWORD غير موجود في .env');
  process.exit(1);
}

const existingAdmin = db.prepare('SELECT id FROM users WHERE username = ?').get(adminUsername);

if (existingAdmin) {
  console.log(`ℹ️  المستخدم "${adminUsername}" موجود بالفعل — لن يتم تعديله.`);
} else {
  const hash = bcrypt.hashSync(adminPassword, 10);
  db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)')
    .run(adminUsername, hash);
  console.log(`✅ تم إنشاء مستخدم الأدمن: ${adminUsername}`);
}

const defaultCategories = [
  { name: 'شعر',              slug: 'hair',        sort_order: 1 },
  { name: 'بشرة',             slug: 'skin',        sort_order: 2 },
  { name: 'جسم',              slug: 'body',        sort_order: 3 },
  { name: 'الأم والطفل',      slug: 'mother-baby', sort_order: 4 },
  { name: 'فيتامينات',        slug: 'vitamins',    sort_order: 5 },
  { name: 'العناية اليومية',  slug: 'daily-care',  sort_order: 6 },
  { name: 'المستلزمات الطبية', slug: 'medical',    sort_order: 7 },
];

const insertCat = db.prepare(
  'INSERT INTO categories (name, slug, sort_order, is_active) VALUES (?, ?, ?, 1)'
);
const findCat = db.prepare('SELECT id FROM categories WHERE slug = ?');

let addedCats = 0;
for (const c of defaultCategories) {
  if (!findCat.get(c.slug)) {
    insertCat.run(c.name, c.slug, c.sort_order);
    addedCats++;
  }
}
console.log(`✅ الأقسام: تمت إضافة ${addedCats} قسم جديد (الإجمالي 7).`);

console.log('--- اكتملت التهيئة بنجاح ---');