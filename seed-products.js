// seed-products.js
// سكريبت يضيف أصناف تجريبية (6 لكل قسم = 42 صنف) للتجربة.
// آمن لتشغيله أكثر من مرة: يتأكد إنه ما يضيفش نفس الصنف مرتين.

require('dotenv').config();
const db = require('./db');

const categories = db.prepare('SELECT id, slug FROM categories').all();
const catBySlug = {};
categories.forEach(c => { catBySlug[c.slug] = c.id; });

// أصناف تجريبية لكل قسم (6 أصناف)
const seeds = {
  hair: [
    'شامبو للشعر الجاف 400 مل',
    'بلسم مرطب للشعر 300 مل',
    'زيت جوز الهند للشعر 200 مل',
    'ماسك بروتين للشعر 250 مل',
    'سيروم لتقوية الشعر 100 مل',
    'أمبولات تغذية الشعر (6 أمبولات)',
  ],
  skin: [
    'غسول وجه للبشرة الدهنية 150 مل',
    'كريم مرطب ليللي 50 مل',
    'سيروم فيتامين سي 30 مل',
    'واقي شمس SPF 50 60 مل',
    'تونر لطيف للبشرة 200 مل',
    'كريم أساس للبشرة الجافة 50 مل',
  ],
  body: [
    'لوشن مرطب للجسم 400 مل',
    'كريم تفتيح المناطق الحساسة 50 مل',
    'مقشر جسم طبيعي 200 مل',
    'زيت للتدليك 250 مل',
    'كريم لترطيب القدمين 75 مل',
    'صابون طبيعي للجسم 150 جم',
  ],
  'mother-baby': [
    'كريم مضاد لالتهابات الحفاض 50 جم',
    'شامبو أطفال لطيف 300 مل',
    'لوشن أطفال مرطب 250 مل',
    'كريم حلمات الأم المرضعة 30 جم',
    'زيت تدليك للأطفال 200 مل',
    'فرشاة شعر أطفال ناعمة',
  ],
  vitamins: [
    'فيتامين C 1000 ملجم (60 قرص)',
    'فيتامين D3 2000 IU (90 كبسولة)',
    'أوميجا 3 (60 كبسولة)',
    'زنك 50 ملجم (100 قرص)',
    'حديد + حمض الفوليك (30 قرص)',
    'مكمل الكولاجين (30 كيس)',
  ],
  'daily-care': [
    'معجون أسنان بالفلورايد 100 مل',
    'فرشاة أسنان ناعمة',
    'غسول فم مضاد للبكتيريا 250 مل',
    'مزيل عرق للجنسين 50 مل',
    'صابون يدين سائل 500 مل',
    'مناديل ورقية (5 علب)',
  ],
  medical: [
    'قطن طبي 100 جم',
    'شاش طبي معقم 10 قطع',
    'لاصق طبي 5 سم × 5 م',
    'قفازات طبية (50 قفاز)',
    'كمامة طبية (50 كمامة)',
    'ترمومتر رقمي',
  ],
};

// سعر عشوائي معقول لكل صنف (بين 30 و 250 ج.م)
function priceFor(name) {
  const base = 30 + (name.length * 7) % 220;
  return Math.round(base / 5) * 5 - 0.05;
}

const find = db.prepare('SELECT id FROM products WHERE name = ? AND category_id = ?');
const insert = db.prepare(
  `INSERT INTO products (category_id, name, price, image_path, is_visible)
   VALUES (?, ?, ?, NULL, 1)`
);

let added = 0;
const insertMany = db.transaction(() => {
  for (const [slug, items] of Object.entries(seeds)) {
    const catId = catBySlug[slug];
    if (!catId) {
      console.warn(`⚠️ قسم غير موجود: ${slug}`);
      continue;
    }
    for (const name of items) {
      if (!find.get(name, catId)) {
        insert.run(catId, name, priceFor(name));
        added++;
      }
    }
  }
});

insertMany();
console.log(`✅ تمت إضافة ${added} صنف تجريبي.`);

const total = db.prepare('SELECT COUNT(*) AS c FROM products').get().c;
console.log(`📦 إجمالي الأصناف في القاعدة: ${total}`);
