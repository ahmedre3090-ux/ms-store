// check-schema.js
// سكريبت فحص فقط: بيعرض الجداول والأعمدة في قاعدة البيانات. مش بيعدّل أي حاجة.

require('dotenv').config();
const db = require('./db');

const tables = db.prepare(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
).all();

for (const t of tables) {
  const cols = db.prepare(`PRAGMA table_info("${t.name}")`).all();
  console.log(`\n=== ${t.name} ===`);
  console.log(cols.map(c => c.name).join(', '));
}

console.log('\n--- الأعمدة المستخدمة فعلا في جدول الأصناف (عدد الأصناف اللي فيها قيمة) ---');
const pcols = db.prepare('PRAGMA table_info("products")').all();
const rows = [];
for (const c of pcols) {
  const n = db.prepare(`SELECT COUNT(*) AS n FROM products WHERE "${c.name}" IS NOT NULL AND "${c.name}" != ''`).get().n;
  rows.push({ العمود: c.name, 'أصناف فيها قيمة': n });
}
console.table(rows);