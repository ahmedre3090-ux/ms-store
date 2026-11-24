// check-db.js — للتحقق من الجداول (يمكن حذفه بعدين)
const db = require('./db');
const tables = db.prepare(
  "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
).all();
console.log('الجداول:', tables.map(t => t.name).join(', '));

const cats = db.prepare('SELECT id, name, slug FROM categories ORDER BY sort_order').all();
console.log('الأقسام:', cats.map(c => `${c.id}. ${c.name}`).join(' | '));

const admin = db.prepare('SELECT id, username FROM users').all();
console.log('المستخدمون:', admin.map(u => `${u.id}. ${u.username}`).join(' | '));