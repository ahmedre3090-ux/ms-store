// reset-admin-password.js
// سكريبت لتغيير كلمة سر الأدمن (أو إنشاء حساب أدمن لو مش موجود).
// الاستخدام:  node reset-admin-password.js
// بيشتغل على قاعدة البيانات اللي في DB_PATH (على جهازك أو على السيرفر).

require('dotenv').config();
const readline = require('readline');
const bcrypt = require('bcryptjs');
const db = require('./db');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
const lines = rl[Symbol.asyncIterator]();

async function ask(question) {
  process.stdout.write(question);
  const { value } = await lines.next();
  return (value || '').trim();
}

(async () => {
  const defaultUser = process.env.ADMIN_USERNAME || 'admin';
  const username = (await ask(`اسم المستخدم [${defaultUser}]: `)) || defaultUser;
  const password = await ask('كلمة السر الجديدة (12 حرف على الأقل): ');
  rl.close();

  if (password.length < 12) {
    console.error('❌ كلمة السر قصيرة. لازم 12 حرف على الأقل. ماتغيّرتش.');
    process.exit(1);
  }

  const hash = bcrypt.hashSync(password, 10);
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);

  if (existing) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, existing.id);
    console.log(`✅ تم تغيير كلمة سر المستخدم: ${username}`);
  } else {
    db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(username, hash);
    console.log(`✅ تم إنشاء مستخدم أدمن جديد: ${username}`);
  }
  process.exit(0);
})().catch((err) => {
  console.error('❌ حصل خطأ:', err.message);
  process.exit(1);
});
