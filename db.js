// db.js
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

// استخدام DB_PATH من متغيرات البيئة (على Fly.io هيكون /data/store.db)
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'database', 'store.db');

// تأكد إن المجلد موجود
const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) fs.mkdirSync(dbDir, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

module.exports = db;