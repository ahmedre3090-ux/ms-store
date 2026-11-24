// server.js
// سيرفر المتجر الرئيسي — Express + EJS + SQLite.
// المرحلة الحالية: الصفحة الرئيسية فقط (عروض + أقسام).
// المراحل القادمة: صفحات الأقسام والأصناف، السلة، الطلبات، لوحة الأدمن.

require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

// ===== إعدادات المحرك =====
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// ===== ملفات ثابتة =====
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ===== تحليل بيانات النماذج =====
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// ===== الجلسات (هنستخدمها لاحقًا في السلة والأدمن) =====
app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 24, // 24 ساعة
  },
}));

// ===== متغيرات مشتركة لكل القوالب =====
app.use((req, res, next) => {
  res.locals.pharmacy = {
    name: process.env.PHARMACY_NAME || 'صيدليات محمد سعد',
    whatsapp: process.env.PHARMACY_WHATSAPP || '',
    phone: process.env.PHARMACY_PHONE || '',
    address: process.env.PHARMACY_ADDRESS || '',
  };
  next();
});

// ===== المسارات =====

// الصفحة الرئيسية
app.get('/', (req, res, next) => {
  try {
    const offers = db.prepare(
      `SELECT id, title, image_path, link_url
       FROM offers
       WHERE is_active = 1
       ORDER BY sort_order ASC, id DESC`
    ).all();

    const categories = db.prepare(
      `SELECT id, name, slug
       FROM categories
       WHERE is_active = 1
       ORDER BY sort_order ASC, id ASC`
    ).all();

    res.render('home', {
      pageTitle: 'الرئيسية',
      offers,
      categories,
    });
  } catch (err) {
    next(err);
  }
});

// ===== معالج 404 =====
app.use((req, res) => {
  res.status(404).send('الصفحة غير موجودة');
});

// ===== معالج الأخطاء =====
app.use((err, req, res, next) => {
  console.error('❌ خطأ في السيرفر:', err);
  res.status(500).send('حدث خطأ في السيرفر');
});

// ===== التشغيل =====
app.listen(PORT, () => {
  console.log(`✅ السيرفر شغال على: http://localhost:${PORT}`);
});