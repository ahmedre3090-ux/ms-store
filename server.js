// server.js
// سيرفر المتجر الرئيسي — Express + EJS + SQLite.
// يشمل: الصفحة الرئيسية + صفحة القسم + صفحة الصنف + 404.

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

// ===== الجلسات =====
app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 24,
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
  } catch (err) { next(err); }
});

// صفحة القسم
app.get('/category/:slug', (req, res, next) => {
  try {
    const category = db.prepare(
      `SELECT id, name, slug FROM categories WHERE slug = ? AND is_active = 1`
    ).get(req.params.slug);

    if (!category) {
      return res.status(404).render('404', { pageTitle: 'القسم غير موجود' });
    }

    const products = db.prepare(
      `SELECT id, name, price, image_path
       FROM products
       WHERE category_id = ? AND is_visible = 1
       ORDER BY id DESC`
    ).all(category.id);

    res.render('category', {
      pageTitle: category.name,
      category,
      products,
    });
  } catch (err) { next(err); }
});

// صفحة الصنف
app.get('/product/:id', (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) {
      return res.status(404).render('404', { pageTitle: 'الصنف غير موجود' });
    }

    const product = db.prepare(
      `SELECT p.id, p.name, p.description, p.price, p.image_path,
              c.id AS category_id, c.name AS category_name, c.slug AS category_slug
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.id = ? AND p.is_visible = 1 AND c.is_active = 1`
    ).get(id);

    if (!product) {
      return res.status(404).render('404', { pageTitle: 'الصنف غير موجود' });
    }

    res.render('product', {
      pageTitle: product.name,
      product,
      category: {
        id: product.category_id,
        name: product.category_name,
        slug: product.category_slug,
      },
    });
  } catch (err) { next(err); }
});

// ===== معالج 404 =====
app.use((req, res) => {
  res.status(404).render('404', { pageTitle: 'الصفحة غير موجودة' });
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