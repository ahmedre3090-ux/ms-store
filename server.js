// server.js
require('dotenv').config();
const path = require('path');
const fs = require('fs');
const express = require('express');
const session = require('express-session');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const ejs = require('ejs');
const multer = require('multer');
const db = require('./db');
const requireAdmin = require('./middleware/requireAdmin');

const app = express();
const PORT = process.env.PORT || 3000;

// ===== إعدادات المحرك =====
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// ===== ملفات ثابتة =====
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ===== تحليل البيانات =====
app.use(express.urlencoded({ extended: true }));
app.use(express.json());

// ===== الجلسات =====
app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: true,
  cookie: { httpOnly: true, maxAge: 1000 * 60 * 60 * 24 },
}));

// ===== إعداد multer لرفع الصور =====
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    const name = Date.now() + '-' + crypto.randomBytes(4).toString('hex') + ext;
    cb(null, name);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|webp|gif/i;
    const extOk = allowed.test(path.extname(file.originalname));
    const mimeOk = allowed.test(file.mimetype);
    if (extOk && mimeOk) return cb(null, true);
    cb(new Error('نوع الملف غير مسموح. المسموح: JPG, PNG, WEBP, GIF.'));
  },
});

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

// ===== helpers =====
function renderAdminView(viewName, data) {
  const filePath = path.join(__dirname, 'views', 'admin', viewName + '.ejs');
  return ejs.render(fs.readFileSync(filePath, 'utf8'), data, { filename: filePath });
}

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
    items.push({ product_id: p.id, name: p.name, price: p.price, image_path: p.image_path, quantity });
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

// ===== السلة =====
app.post('/cart/add', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  const quantity = Math.max(1, Math.min(99, parseInt(req.body.quantity, 10) || 1));
  if (!productId) return res.status(400).json({ ok: false, error: 'invalid product' });
  const product = db.prepare(`SELECT id FROM products WHERE id = ? AND is_visible = 1`).get(productId);
  if (!product) return res.status(404).json({ ok: false, error: 'not found' });
  if (!req.session.cart) req.session.cart = [];
  const existing = req.session.cart.find(x => x.product_id === productId);
  if (existing) existing.quantity = Math.min(99, existing.quantity + quantity);
  else req.session.cart.push({ product_id: productId, quantity });
  const count = req.session.cart.reduce((s, x) => s + x.quantity, 0);
  res.json({ ok: true, cartCount: count });
});

app.post('/cart/update', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  const quantity = parseInt(req.body.quantity, 10);
  if (!productId || isNaN(quantity)) return res.status(400).json({ ok: false });
  if (!req.session.cart) req.session.cart = [];
  if (quantity <= 0) req.session.cart = req.session.cart.filter(x => x.product_id !== productId);
  else {
    const line = req.session.cart.find(x => x.product_id === productId);
    if (line) line.quantity = Math.min(99, quantity);
  }
  const count = req.session.cart.reduce((s, x) => s + x.quantity, 0);
  res.json({ ok: true, cartCount: count });
});

app.post('/cart/remove', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  if (!productId) return res.status(400).json({ ok: false });
  if (req.session.cart) req.session.cart = req.session.cart.filter(x => x.product_id !== productId);
  const count = (req.session.cart || []).reduce((s, x) => s + x.quantity, 0);
  res.json({ ok: true, cartCount: count });
});

app.get('/cart', (req, res, next) => {
  try {
    const { items, total } = getCartFull(req);
    res.render('cart', { pageTitle: 'السلة', items, total });
  } catch (err) { next(err); }
});

app.get('/checkout', (req, res, next) => {
  try {
    const { items, total } = getCartFull(req);
    if (items.length === 0) return res.redirect('/cart');
    res.render('checkout', { pageTitle: 'إتمام الطلب', items, total, error: null, form: null });
  } catch (err) { next(err); }
});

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
        pageTitle: 'إتمام الطلب', items, total, error: errors.join(' '), form: req.body,
      });
    }
    const now = new Date();
    const ymd = now.getFullYear().toString() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
    const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
    const orderNumber = `MS-${ymd}-${rand}`;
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
    const lines = [];
    lines.push(`طلب جديد رقم: ${orderNumber}`);
    lines.push('');
    lines.push('الأصناف:');
    for (const it of items) lines.push(`• ${it.name} × ${it.quantity} = ${(it.price * it.quantity).toFixed(2)} ج.م`);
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
    req.session.cart = [];
    res.render('checkout-success', {
      pageTitle: 'تم استلام الطلب',
      order: { order_number: orderNumber, total_amount: total },
      whatsappUrl,
    });
  } catch (err) { next(err); }
});

// ===== لوحة الأدمن =====
app.get('/admin/login', (req, res) => {
  if (req.session && req.session.adminUserId) return res.redirect('/admin');
  res.render('admin/login', { pageTitle: 'تسجيل الدخول', error: null, username: '' });
});

app.post('/admin/login', (req, res, next) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    if (!username || !password) {
      return res.status(400).render('admin/login', {
        pageTitle: 'تسجيل الدخول', error: 'اسم المستخدم وكلمة السر مطلوبان.', username,
      });
    }
    const user = db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?').get(username);
    if (!user) {
      return res.status(401).render('admin/login', {
        pageTitle: 'تسجيل الدخول', error: 'اسم المستخدم أو كلمة السر غير صحيحة.', username,
      });
    }
    const ok = bcrypt.compareSync(password, user.password_hash);
    if (!ok) {
      return res.status(401).render('admin/login', {
        pageTitle: 'تسجيل الدخول', error: 'اسم المستخدم أو كلمة السر غير صحيحة.', username,
      });
    }
    req.session.adminUserId = user.id;
    req.session.adminUsername = user.username;
    return res.redirect('/admin');
  } catch (err) { next(err); }
});

app.post('/admin/logout', (req, res) => {
  if (req.session) {
    req.session.adminUserId = null;
    req.session.adminUsername = null;
  }
  res.redirect('/admin/login');
});

app.get('/admin', requireAdmin, (req, res, next) => {
  try {
    const stats = {
      products: db.prepare('SELECT COUNT(*) AS c FROM products').get().c,
      categories: db.prepare('SELECT COUNT(*) AS c FROM categories').get().c,
      offers: db.prepare('SELECT COUNT(*) AS c FROM offers WHERE is_active = 1').get().c,
      newOrders: db.prepare(`SELECT COUNT(*) AS c FROM orders WHERE status = 'new'`).get().c,
    };
    const recentOrders = db.prepare(
      `SELECT id, order_number, customer_name, phone, total_amount, status, created_at
       FROM orders ORDER BY id DESC LIMIT 5`
    ).all();
    const statusLabels = { new: 'جديد', confirmed: 'مؤكد', delivered: 'تم التوصيل', cancelled: 'ملغي' };
    const statusLabel = (s) => statusLabels[s] || s;
    const body = renderAdminView('dashboard', {
      pageTitle: 'الرئيسية', active: 'dashboard', stats, recentOrders, statusLabel,
    });
    res.render('admin/layout', { pageTitle: 'الرئيسية', active: 'dashboard', body });
  } catch (err) { next(err); }
});

// ===== إدارة الأصناف =====
app.get('/admin/products', requireAdmin, (req, res, next) => {
  try {
    const products = db.prepare(
      `SELECT p.id, p.name, p.price, p.image_path, p.is_visible, c.name AS category_name
       FROM products p JOIN categories c ON c.id = p.category_id ORDER BY p.id DESC`
    ).all();
    const body = renderAdminView('products', { pageTitle: 'الأصناف', active: 'products', products });
    res.render('admin/layout', { pageTitle: 'الأصناف', active: 'products', body });
  } catch (err) { next(err); }
});

app.get('/admin/products/new', requireAdmin, (req, res, next) => {
  try {
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    const body = renderAdminView('product-form', {
      pageTitle: 'إضافة صنف', active: 'products', mode: 'new',
      product: {}, categories, form: { is_visible: true }, error: null,
    });
    res.render('admin/layout', { pageTitle: 'إضافة صنف', active: 'products', body });
  } catch (err) { next(err); }
});

app.post('/admin/products/new', requireAdmin, upload.single('image'), (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const category_id = parseInt(req.body.category_id, 10);
    const price = parseFloat(req.body.price);
    const description = String(req.body.description || '').trim();
    const is_visible = req.body.is_visible === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!category_id) errors.push('القسم مطلوب.');
    if (isNaN(price) || price < 0) errors.push('السعر غير صحيح.');
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('product-form', {
        pageTitle: 'إضافة صنف', active: 'products', mode: 'new', product: {}, categories,
        form: { ...req.body, is_visible: req.body.is_visible === '1' }, error: errors.join(' '),
      });
      return res.status(400).render('admin/layout', { pageTitle: 'إضافة صنف', active: 'products', body });
    }
    const image_path = req.file ? req.file.filename : null;
    db.prepare(
      `INSERT INTO products (category_id, name, description, price, image_path, is_visible) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(category_id, name, description || null, price, image_path, is_visible);
    res.redirect('/admin/products');
  } catch (err) { next(err); }
});

app.get('/admin/products/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/products');
    const product = db.prepare(
      `SELECT id, name, description, price, image_path, is_visible, category_id FROM products WHERE id = ?`
    ).get(id);
    if (!product) return res.redirect('/admin/products');
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    const body = renderAdminView('product-form', {
      pageTitle: 'تعديل صنف', active: 'products', mode: 'edit', product, categories,
      form: { name: product.name, category_id: product.category_id, price: product.price,
              description: product.description || '', is_visible: !!product.is_visible },
      error: null,
    });
    res.render('admin/layout', { pageTitle: 'تعديل صنف', active: 'products', body });
  } catch (err) { next(err); }
});

app.post('/admin/products/:id/edit', requireAdmin, upload.single('image'), (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/products');
    const existing = db.prepare(`SELECT id, image_path FROM products WHERE id = ?`).get(id);
    if (!existing) return res.redirect('/admin/products');
    const name = String(req.body.name || '').trim();
    const category_id = parseInt(req.body.category_id, 10);
    const price = parseFloat(req.body.price);
    const description = String(req.body.description || '').trim();
    const is_visible = req.body.is_visible === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!category_id) errors.push('القسم مطلوب.');
    if (isNaN(price) || price < 0) errors.push('السعر غير صحيح.');
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('product-form', {
        pageTitle: 'تعديل صنف', active: 'products', mode: 'edit', product: existing, categories,
        form: { ...req.body, is_visible: req.body.is_visible === '1' }, error: errors.join(' '),
      });
      return res.status(400).render('admin/layout', { pageTitle: 'تعديل صنف', active: 'products', body });
    }
    let image_path = existing.image_path;
    if (req.file) {
      if (existing.image_path) {
        const oldFile = path.join(uploadDir, existing.image_path);
        if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
      }
      image_path = req.file.filename;
    }
    db.prepare(
      `UPDATE products SET category_id = ?, name = ?, description = ?, price = ?, image_path = ?,
           is_visible = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(category_id, name, description || null, price, image_path, is_visible, id);
    res.redirect('/admin/products');
  } catch (err) { next(err); }
});

app.post('/admin/products/:id/delete', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/products');
    const p = db.prepare(`SELECT image_path FROM products WHERE id = ?`).get(id);
    if (p && p.image_path) {
      const f = path.join(uploadDir, p.image_path);
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    db.prepare(`DELETE FROM products WHERE id = ?`).run(id);
    res.redirect('/admin/products');
  } catch (err) { next(err); }
});

app.post('/admin/products/:id/toggle', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/products');
    db.prepare(`UPDATE products SET is_visible = 1 - is_visible, updated_at = datetime('now') WHERE id = ?`).run(id);
    res.redirect('/admin/products');
  } catch (err) { next(err); }
});

// ===== إدارة الأقسام =====
app.get('/admin/categories', requireAdmin, (req, res, next) => {
  try {
    const categories = db.prepare(
      `SELECT c.id, c.name, c.slug, c.sort_order, c.is_active,
              (SELECT COUNT(*) FROM products WHERE category_id = c.id) AS products_count
       FROM categories c ORDER BY c.sort_order ASC, c.id ASC`
    ).all();
    const body = renderAdminView('categories', { pageTitle: 'الأقسام', active: 'categories', categories });
    res.render('admin/layout', { pageTitle: 'الأقسام', active: 'categories', body });
  } catch (err) { next(err); }
});

app.get('/admin/categories/new', requireAdmin, (req, res, next) => {
  try {
    const body = renderAdminView('category-form', {
      pageTitle: 'إضافة قسم', active: 'categories', mode: 'new', category: {},
      form: { sort_order: 0, is_active: true }, error: null,
    });
    res.render('admin/layout', { pageTitle: 'إضافة قسم', active: 'categories', body });
  } catch (err) { next(err); }
});

app.post('/admin/categories/new', requireAdmin, (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!slug) errors.push('الـ slug مطلوب.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('الـ slug يجب أن يحتوي على حروف إنجليزية صغيرة وأرقام وشرطات فقط.');
    const existing = db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug);
    if (existing) errors.push('هذا الـ slug مستخدم بالفعل.');
    if (errors.length) {
      const body = renderAdminView('category-form', {
        pageTitle: 'إضافة قسم', active: 'categories', mode: 'new', category: {},
        form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' '),
      });
      return res.status(400).render('admin/layout', { pageTitle: 'إضافة قسم', active: 'categories', body });
    }
    db.prepare('INSERT INTO categories (name, slug, sort_order, is_active) VALUES (?, ?, ?, ?)').run(name, slug, sort_order, is_active);
    res.redirect('/admin/categories');
  } catch (err) { next(err); }
});

app.get('/admin/categories/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/categories');
    const category = db.prepare('SELECT id, name, slug, sort_order, is_active FROM categories WHERE id = ?').get(id);
    if (!category) return res.redirect('/admin/categories');
    const body = renderAdminView('category-form', {
      pageTitle: 'تعديل قسم', active: 'categories', mode: 'edit', category,
      form: { name: category.name, slug: category.slug, sort_order: category.sort_order, is_active: !!category.is_active },
      error: null,
    });
    res.render('admin/layout', { pageTitle: 'تعديل قسم', active: 'categories', body });
  } catch (err) { next(err); }
});

app.post('/admin/categories/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/categories');
    const existing = db.prepare('SELECT id FROM categories WHERE id = ?').get(id);
    if (!existing) return res.redirect('/admin/categories');
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!slug) errors.push('الـ slug مطلوب.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('الـ slug يجب أن يحتوي على حروف إنجليزية صغيرة وأرقام وشرطات فقط.');
    const duplicate = db.prepare('SELECT id FROM categories WHERE slug = ? AND id != ?').get(slug, id);
    if (duplicate) errors.push('هذا الـ slug مستخدم بالفعل.');
    if (errors.length) {
      const body = renderAdminView('category-form', {
        pageTitle: 'تعديل قسم', active: 'categories', mode: 'edit', category: existing,
        form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' '),
      });
      return res.status(400).render('admin/layout', { pageTitle: 'تعديل قسم', active: 'categories', body });
    }
    db.prepare('UPDATE categories SET name = ?, slug = ?, sort_order = ?, is_active = ? WHERE id = ?').run(name, slug, sort_order, is_active, id);
    res.redirect('/admin/categories');
  } catch (err) { next(err); }
});

app.post('/admin/categories/:id/toggle', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/categories');
    db.prepare('UPDATE categories SET is_active = 1 - is_active WHERE id = ?').run(id);
    res.redirect('/admin/categories');
  } catch (err) { next(err); }
});

// ===== إدارة العروض =====
app.get('/admin/offers', requireAdmin, (req, res, next) => {
  try {
    const offers = db.prepare(
      `SELECT id, title, image_path, link_url, sort_order, is_active FROM offers ORDER BY sort_order ASC, id DESC`
    ).all();
    const body = renderAdminView('offers', { pageTitle: 'العروض', active: 'offers', offers });
    res.render('admin/layout', { pageTitle: 'العروض', active: 'offers', body });
  } catch (err) { next(err); }
});

app.get('/admin/offers/new', requireAdmin, (req, res, next) => {
  try {
    const body = renderAdminView('offer-form', {
      pageTitle: 'إضافة عرض', active: 'offers', mode: 'new', offer: {},
      form: { sort_order: 0, is_active: true }, error: null,
    });
    res.render('admin/layout', { pageTitle: 'إضافة عرض', active: 'offers', body });
  } catch (err) { next(err); }
});

app.post('/admin/offers/new', requireAdmin, upload.single('image'), (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    const link_url = String(req.body.link_url || '').trim();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!title) errors.push('العنوان مطلوب.');
    if (!req.file) errors.push('الصورة مطلوبة.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('offer-form', {
        pageTitle: 'إضافة عرض', active: 'offers', mode: 'new', offer: {},
        form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' '),
      });
      return res.status(400).render('admin/layout', { pageTitle: 'إضافة عرض', active: 'offers', body });
    }
    db.prepare(
      `INSERT INTO offers (title, image_path, link_url, sort_order, is_active) VALUES (?, ?, ?, ?, ?)`
    ).run(title, req.file.filename, link_url || null, sort_order, is_active);
    res.redirect('/admin/offers');
  } catch (err) { next(err); }
});

app.get('/admin/offers/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/offers');
    const offer = db.prepare(
      `SELECT id, title, image_path, link_url, sort_order, is_active FROM offers WHERE id = ?`
    ).get(id);
    if (!offer) return res.redirect('/admin/offers');
    const body = renderAdminView('offer-form', {
      pageTitle: 'تعديل عرض', active: 'offers', mode: 'edit', offer,
      form: { title: offer.title, link_url: offer.link_url || '', sort_order: offer.sort_order, is_active: !!offer.is_active },
      error: null,
    });
    res.render('admin/layout', { pageTitle: 'تعديل عرض', active: 'offers', body });
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/edit', requireAdmin, upload.single('image'), (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/offers');
    const existing = db.prepare(`SELECT id, image_path FROM offers WHERE id = ?`).get(id);
    if (!existing) return res.redirect('/admin/offers');
    const title = String(req.body.title || '').trim();
    const link_url = String(req.body.link_url || '').trim();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!title) errors.push('العنوان مطلوب.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('offer-form', {
        pageTitle: 'تعديل عرض', active: 'offers', mode: 'edit', offer: existing,
        form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' '),
      });
      return res.status(400).render('admin/layout', { pageTitle: 'تعديل عرض', active: 'offers', body });
    }
    let image_path = existing.image_path;
    if (req.file) {
      if (existing.image_path) {
        const oldFile = path.join(uploadDir, existing.image_path);
        if (fs.existsSync(oldFile)) fs.unlinkSync(oldFile);
      }
      image_path = req.file.filename;
    }
    db.prepare(
      `UPDATE offers SET title = ?, image_path = ?, link_url = ?, sort_order = ?, is_active = ? WHERE id = ?`
    ).run(title, image_path, link_url || null, sort_order, is_active, id);
    res.redirect('/admin/offers');
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/delete', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/offers');
    const o = db.prepare(`SELECT image_path FROM offers WHERE id = ?`).get(id);
    if (o && o.image_path) {
      const f = path.join(uploadDir, o.image_path);
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    db.prepare(`DELETE FROM offers WHERE id = ?`).run(id);
    res.redirect('/admin/offers');
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/toggle', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/offers');
    db.prepare('UPDATE offers SET is_active = 1 - is_active WHERE id = ?').run(id);
    res.redirect('/admin/offers');
  } catch (err) { next(err); }
});

// ===== إدارة الطلبات =====
const statusLabels = { new: 'جديد', confirmed: 'مؤكد', delivered: 'تم التوصيل', cancelled: 'ملغي' };
const statusLabel = (s) => statusLabels[s] || s;

// قائمة الطلبات
app.get('/admin/orders', requireAdmin, (req, res, next) => {
  try {
    const orders = db.prepare(
      `SELECT id, order_number, customer_name, phone, total_amount, status, created_at
       FROM orders ORDER BY id DESC`
    ).all();
    const body = renderAdminView('orders', {
      pageTitle: 'الطلبات', active: 'orders', orders, statusLabel,
    });
    res.render('admin/layout', { pageTitle: 'الطلبات', active: 'orders', body });
  } catch (err) { next(err); }
});

// تفاصيل طلب
app.get('/admin/orders/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/orders');
    const order = db.prepare(
      `SELECT id, order_number, customer_name, address, phone, phone_alt, total_amount, status, created_at
       FROM orders WHERE id = ?`
    ).get(id);
    if (!order) return res.redirect('/admin/orders');
    const items = db.prepare(
      `SELECT product_name, unit_price, quantity, line_total FROM order_items WHERE order_id = ?`
    ).all(id);
    const body = renderAdminView('order-detail', {
      pageTitle: 'طلب ' + order.order_number, active: 'orders', order, items, statusLabel,
    });
    res.render('admin/layout', { pageTitle: 'طلب ' + order.order_number, active: 'orders', body });
  } catch (err) { next(err); }
});

// تغيير حالة الطلب
app.post('/admin/orders/:id/status', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/orders');
    const status = String(req.body.status || '').trim();
    const allowed = ['new', 'confirmed', 'delivered', 'cancelled'];
    if (!allowed.includes(status)) return res.redirect('/admin/orders/' + id);
    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
    res.redirect('/admin/orders/' + id);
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