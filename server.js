// server.js
require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const crypto = require('crypto');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: true,
  cookie: { httpOnly: true, maxAge: 1000 * 60 * 60 * 24 },
}));

// ===== متغيرات مشتركة =====
app.use((req, res, next) => {
  res.locals.pharmacy = {
    name: process.env.PHARMACY_NAME || 'صيدليات محمد سعد',
    whatsapp: process.env.PHARMACY_WHATSAPP || '',
    phone: process.env.PHARMACY_PHONE || '',
    address: process.env.PHARMACY_ADDRESS || '',
  };
  const cart = req.session.cart || [];
  res.locals.cartCount = cart.reduce((s, x) => s + x.quantity, 0);
  next();
});

// ===== مساعدات السلة =====
function getCartFull(req) {
  const cart = req.session.cart || [];
  if (cart.length === 0) return { items: [], total: 0 };

  const ids = cart.map(x => x.product_id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT id, name, price, image_path FROM products
     WHERE id IN (${placeholders}) AND is_visible = 1`
  ).all(...ids);

  const byId = {};
  rows.forEach(r => { byId[r.id] = r; });

  const items = [];
  let total = 0;
  for (const line of cart) {
    const p = byId[line.product_id];
    if (!p) continue;
    const quantity = line.quantity;
    const subtotal = p.price * quantity;
    total += subtotal;
    items.push({
      product_id: p.id,
      name: p.name,
      price: p.price,
      image_path: p.image_path,
      quantity,
    });
  }
  return { items, total };
}

function validateEgyptPhone(phone) {
  return /^01[0125][0-9]{8}$/.test(String(phone || '').trim());
}

// ===== الصفحة الرئيسية =====
app.get('/', (req, res, next) => {
  try {
    const offers = db.prepare(
      `SELECT id, title, image_path, link_url FROM offers
       WHERE is_active = 1 ORDER BY sort_order ASC, id DESC`
    ).all();
    const categories = db.prepare(
      `SELECT id, name, slug FROM categories
       WHERE is_active = 1 ORDER BY sort_order ASC, id ASC`
    ).all();
    res.render('home', { pageTitle: 'الرئيسية', offers, categories });
  } catch (err) { next(err); }
});

// ===== صفحة القسم =====
app.get('/category/:slug', (req, res, next) => {
  try {
    const category = db.prepare(
      `SELECT id, name, slug FROM categories WHERE slug = ? AND is_active = 1`
    ).get(req.params.slug);
    if (!category) return res.status(404).render('404', { pageTitle: 'القسم غير موجود' });
    const products = db.prepare(
      `SELECT id, name, price, image_path FROM products
       WHERE category_id = ? AND is_visible = 1 ORDER BY id DESC`
    ).all(category.id);
    res.render('category', { pageTitle: category.name, category, products });
  } catch (err) { next(err); }
});

// ===== صفحة الصنف =====
app.get('/product/:id', (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(404).render('404', { pageTitle: 'الصنف غير موجود' });
    const product = db.prepare(
      `SELECT p.id, p.name, p.description, p.price, p.image_path,
              c.id AS category_id, c.name AS category_name, c.slug AS category_slug
       FROM products p JOIN categories c ON c.id = p.category_id
       WHERE p.id = ? AND p.is_visible = 1 AND c.is_active = 1`
    ).get(id);
    if (!product) return res.status(404).render('404', { pageTitle: 'الصنف غير موجود' });
    res.render('product', {
      pageTitle: product.name,
      product,
      category: { id: product.category_id, name: product.category_name, slug: product.category_slug },
    });
  } catch (err) { next(err); }
});

// ===== السلة: إضافة =====
app.post('/cart/add', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  const quantity = Math.max(1, Math.min(99, parseInt(req.body.quantity, 10) || 1));
  if (!productId) return res.status(400).json({ ok: false, error: 'invalid product' });

  const product = db.prepare(`SELECT id FROM products WHERE id = ? AND is_visible = 1`).get(productId);
  if (!product) return res.status(404).json({ ok: false, error: 'not found' });

  if (!req.session.cart) req.session.cart = [];
  const existing = req.session.cart.find(x => x.product_id === productId);
  if (existing) {
    existing.quantity = Math.min(99, existing.quantity + quantity);
  } else {
    req.session.cart.push({ product_id: productId, quantity });
  }
  const count = req.session.cart.reduce((s, x) => s + x.quantity, 0);
  res.json({ ok: true, cartCount: count });
});

// ===== السلة: تعديل كمية =====
app.post('/cart/update', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  const quantity = parseInt(req.body.quantity, 10);
  if (!productId || isNaN(quantity)) return res.status(400).json({ ok: false });
  if (!req.session.cart) req.session.cart = [];

  if (quantity <= 0) {
    req.session.cart = req.session.cart.filter(x => x.product_id !== productId);
  } else {
    const line = req.session.cart.find(x => x.product_id === productId);
    if (line) line.quantity = Math.min(99, quantity);
  }
  const count = req.session.cart.reduce((s, x) => s + x.quantity, 0);
  res.json({ ok: true, cartCount: count });
});

// ===== السلة: حذف =====
app.post('/cart/remove', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  if (!productId) return res.status(400).json({ ok: false });
  if (req.session.cart) {
    req.session.cart = req.session.cart.filter(x => x.product_id !== productId);
  }
  const count = (req.session.cart || []).reduce((s, x) => s + x.quantity, 0);
  res.json({ ok: true, cartCount: count });
});

// ===== صفحة السلة =====
app.get('/cart', (req, res, next) => {
  try {
    const { items, total } = getCartFull(req);
    res.render('cart', { pageTitle: 'السلة', items, total });
  } catch (err) { next(err); }
});

// ===== صفحة إتمام الطلب =====
app.get('/checkout', (req, res, next) => {
  try {
    const { items, total } = getCartFull(req);
    if (items.length === 0) return res.redirect('/cart');
    res.render('checkout', { pageTitle: 'إتمام الطلب', items, total, error: null, form: null });
  } catch (err) { next(err); }
});

// ===== تأكيد الطلب =====
app.post('/checkout', (req, res, next) => {
  try {
    const { items, total } = getCartFull(req);
    if (items.length === 0) return res.redirect('/cart');

    const customer_name = String(req.body.customer_name || '').trim();
    const address = String(req.body.address || '').trim();
    const phone = String(req.body.phone || '').trim();
    const phone_alt = String(req.body.phone_alt || '').trim();

    const errors = [];
    if (!customer_name) errors.push('الاسم مطلوب.');
    if (!address) errors.push('العنوان مطلوب.');
    if (!validateEgyptPhone(phone)) errors.push('رقم التليفون غير صحيح (11 رقم يبدأ بـ 010/011/012/015).');
    if (phone_alt && !validateEgyptPhone(phone_alt)) errors.push('رقم التليفون الثاني غير صحيح.');

    if (errors.length) {
      return res.status(400).render('checkout', {
        pageTitle: 'إتمام الطلب', items, total,
        error: errors.join(' '),
        form: req.body,
      });
    }

    // توليد رقم طلب فريد: MS-YYYYMMDD-XXXXXX
    const now = new Date();
    const ymd = now.getFullYear().toString() +
      String(now.getMonth() + 1).padStart(2, '0') +
      String(now.getDate()).padStart(2, '0');
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    const orderNumber = `MS-${ymd}-${rand}`;

    // حفظ الطلب في معاملة
    const insertOrder = db.prepare(
      `INSERT INTO orders (order_number, customer_name, address, phone, phone_alt, total_amount, status)
       VALUES (?, ?, ?, ?, ?, ?, 'new')`
    );
    const insertItem = db.prepare(
      `INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    const saveTx = db.transaction(() => {
      const info = insertOrder.run(orderNumber, customer_name, address, phone, phone_alt || null, total);
      const orderId = info.lastInsertRowid;
      for (const it of items) {
        insertItem.run(orderId, it.product_id, it.name, it.price, it.quantity, it.price * it.quantity);
      }
      return orderId;
    });
    saveTx();

    // بناء رسالة الواتساب
    const lines = [];
    lines.push(`طلب جديد رقم: ${orderNumber}`);
    lines.push('');
    lines.push('الأصناف:');
    for (const it of items) {
      lines.push(`• ${it.name} × ${it.quantity} = ${(it.price * it.quantity).toFixed(2)} ج.م`);
    }
    lines.push('');
    lines.push(`الإجمالي: ${total.toFixed(2)} ج.م`);
    lines.push('');
    lines.push(`الاسم: ${customer_name}`);
    lines.push(`التليفون: ${phone}`);
    if (phone_alt) lines.push(`تليفون إضافي: ${phone_alt}`);
    lines.push(`العنوان: ${address}`);

    const message = encodeURIComponent(lines.join('\n'));
    const whatsappNumber = process.env.PHARMACY_WHATSAPP || '';
    const whatsappUrl = `https://wa.me/${whatsappNumber}?text=${message}`;

    // تفريغ السلة
    req.session.cart = [];

    // عرض صفحة نجاح مع رابط واتساب (المتصفح هيفتحها تلقائيًا لو ممكن)
    res.render('checkout-success', {
      pageTitle: 'تم استلام الطلب',
      order: { order_number: orderNumber, total_amount: total },
      whatsappUrl,
    });
  } catch (err) { next(err); }
});

// ===== 404 =====
app.use((req, res) => {
  res.status(404).render('404', { pageTitle: 'الصفحة غير موجودة' });
});

// ===== أخطاء =====
app.use((err, req, res, next) => {
  console.error('❌ خطأ في السيرفر:', err);
  res.status(500).send('حدث خطأ في السيرفر');
});

app.listen(PORT, () => {
  console.log(`✅ السيرفر شغال على: http://localhost:${PORT}`);
});