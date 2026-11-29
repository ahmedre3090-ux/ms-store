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

// ===== إعدادات الاستضافة =====
const IS_PROD = process.env.NODE_ENV === 'production';
if (IS_PROD && !process.env.SESSION_SECRET) {
  console.error('❌ SESSION_SECRET غير موجود. ضيفه في أسرار الاستضافة قبل التشغيل.');
  process.exit(1);
}
// مكان الصور المرفوعة: على الاستضافة لازم يكون على القرص الدائم (مثلا /data/uploads)
const UPLOADS_DIR = process.env.UPLOADS_DIR ? path.resolve(process.env.UPLOADS_DIR) : path.join(__dirname, 'uploads');
if (IS_PROD) app.set('trust proxy', 1);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOADS_DIR));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(session({
  secret: process.env.SESSION_SECRET || 'dev-secret-change-me',
  resave: false,
  saveUninitialized: true,
  cookie: { httpOnly: true, sameSite: 'lax', secure: IS_PROD, maxAge: 1000 * 60 * 60 * 24 },
}));

const uploadDir = UPLOADS_DIR;
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg';
    cb(null, Date.now() + '-' + crypto.randomBytes(4).toString('hex') + ext);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|webp|gif/i;
    if (allowed.test(path.extname(file.originalname)) && allowed.test(file.mimetype)) return cb(null, true);
    cb(new Error('نوع الملف غير مسموح.'));
  },
});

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

function renderAdminView(viewName, data) {
  const filePath = path.join(__dirname, 'views', 'admin', viewName + '.ejs');
  return ejs.render(fs.readFileSync(filePath, 'utf8'), data, { filename: filePath });
}

// ===== ترقية قاعدة البيانات: عمود صورة القسم (بيتضاف مرة واحدة تلقائي لو مش موجود) =====
(function ensureCategoryImageColumn() {
  const hasTable = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'categories'`).get();
  if (!hasTable) return;
  const cols = db.prepare(`PRAGMA table_info(categories)`).all();
  if (!cols.some(c => c.name === 'image_path')) {
    db.exec(`ALTER TABLE categories ADD COLUMN image_path TEXT`);
    console.log('✅ تمت إضافة عمود image_path لجدول الأقسام');
  }
})();

function discardUpload(req) {
  if (req.file) {
    try { fs.unlinkSync(path.join(uploadDir, req.file.filename)); } catch (e) { /* ignore */ }
  }
}

// ===== الخصومات =====
// discount_type: 'percent' (نسبة %) أو 'amount' (مبلغ ثابت بالجنيه). بيرجع نسخة جديدة من الصنف
// فيها price = السعر بعد الخصم، و old_price = السعر الأصلي، و discount_badge = نص الشارة.
function applyDiscount(row) {
  if (!row) return row;
  const base = Number(row.price) || 0;
  const type = row.discount_type;
  const val = Number(row.discount_value) || 0;
  let final = base;
  if (type === 'percent' && val > 0 && val < 100) {
    final = Math.round(base * (100 - val)) / 100;
  } else if (type === 'amount' && val > 0 && val < base) {
    final = Math.round((base - val) * 100) / 100;
  }
  if (!(final < base)) return Object.assign({}, row);
  const shown = (val % 1 === 0) ? String(val) : val.toFixed(2);
  const auto = type === 'percent' ? ('خصم ' + shown + '%') : ('خصم ' + shown + ' ج.م');
  return Object.assign({}, row, {
    price: final,
    old_price: base,
    discount_badge: (row.discount_label && String(row.discount_label).trim()) || auto
  });
}
function applyDiscounts(rows) { return rows.map(applyDiscount); }

function parseDiscountInput(body, price) {
  const type = String(body.discount_type || '').trim();
  if (!type) return { ok: true, type: null, value: null, label: null };
  if (type !== 'percent' && type !== 'amount') return { ok: false, error: 'نوع الخصم غير صحيح.' };
  const value = parseFloat(body.discount_value);
  if (isNaN(value) || value <= 0) return { ok: false, error: 'قيمة الخصم لازم تكون أكبر من صفر.' };
  if (type === 'percent' && value >= 100) return { ok: false, error: 'نسبة الخصم لازم تكون أقل من 100.' };
  if (type === 'amount' && !isNaN(price) && value >= price) return { ok: false, error: 'مبلغ الخصم لازم يكون أقل من سعر الصنف.' };
  const label = String(body.discount_label || '').trim().slice(0, 30) || null;
  return { ok: true, type, value, label };
}

// ===== أكواد الخصم (بريموكود) =====
function round2(n) { return Math.round(n * 100) / 100; }
function money(n) { n = Number(n) || 0; return Number.isInteger(n) ? String(n) : n.toFixed(2); }

// بيحوّل الكود لشكل موحّد: حروف كبيرة، من غير مسافات، والأرقام العربية بتتحول لإنجليزي
function normalizeCode(v) {
  return String(v || '')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, d => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, '')
    .toUpperCase();
}

function todayCairo() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
}

function promoState(p) {
  if (!p.is_active) return 'disabled';
  if (p.expires_at && todayCairo() > p.expires_at) return 'expired';
  if (p.max_uses != null && p.used_count >= p.max_uses) return 'exhausted';
  return 'active';
}

// بيتأكد إن الكود صالح للمجموع ده، وبيحسب قيمة الخصم
function evaluatePromo(code, subtotal) {
  const promo = db.prepare(`SELECT * FROM promo_codes WHERE code = ?`).get(code);
  if (!promo || !promo.is_active) return { ok: false, error: 'كود الخصم غير صحيح.' };
  if (promo.expires_at && todayCairo() > promo.expires_at) return { ok: false, error: 'كود الخصم منتهي.' };
  if (promo.max_uses != null && promo.used_count >= promo.max_uses) return { ok: false, error: 'كود الخصم وصل للحد الأقصى من الاستخدام.' };
  if (promo.min_order != null && subtotal < promo.min_order) return { ok: false, error: 'كود الخصم ده للطلبات من ' + money(promo.min_order) + ' ج.م فأكتر.' };
  let discount = promo.discount_type === 'percent' ? Math.round(subtotal * promo.discount_value) / 100 : promo.discount_value;
  discount = round2(Math.min(discount, subtotal));
  if (!(discount > 0)) return { ok: false, error: 'كود الخصم غير صحيح.' };
  return { ok: true, promo, discount };
}

// حماية بسيطة من تخمين الأكواد: 10 محاولات فاشلة لكل جهاز كل 15 دقيقة
const promoFails = new Map();
function promoBlocked(ip) {
  const e = promoFails.get(ip);
  return !!(e && Date.now() < e.until && e.count >= 10);
}
function promoFailed(ip) {
  const now = Date.now();
  if (promoFails.size > 2000) { for (const [k, v] of promoFails) { if (now > v.until) promoFails.delete(k); } }
  const e = promoFails.get(ip);
  if (!e || now > e.until) promoFails.set(ip, { count: 1, until: now + 15 * 60 * 1000 });
  else e.count++;
}

// أصناف السلة والمجموع قبل كود الخصم
function getCartBase(req) {
  const cart = req.session.cart || [];
  if (cart.length === 0) return { items: [], subtotal: 0 };
  const ids = cart.map(x => x.product_id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT id, name, price, image_path, discount_type, discount_value, discount_label FROM products WHERE id IN (${placeholders}) AND is_visible = 1`
  ).all(...ids);
  const byId = {};
  rows.forEach(r => { byId[r.id] = r; });
  const items = [];
  let sum = 0;
  for (const line of cart) {
    const p = applyDiscount(byId[line.product_id]);
    if (!p) continue;
    sum += p.price * line.quantity;
    items.push({ product_id: p.id, name: p.name, price: p.price, old_price: p.old_price || null, image_path: p.image_path, quantity: line.quantity });
  }
  return { items, subtotal: round2(sum) };
}

// السلة كاملة: الأصناف + المجموع + كود الخصم (لو متطبق وصالح) + الإجمالي النهائي
function getCartFull(req) {
  const base = getCartBase(req);
  const out = { items: base.items, subtotal: base.subtotal, discount: 0, promo_code: null, promo_error: null, total: base.subtotal };
  const code = req.session.promo_code;
  if (code && base.items.length > 0) {
    const r = evaluatePromo(code, base.subtotal);
    if (r.ok) {
      out.discount = r.discount;
      out.promo_code = r.promo.code;
      out.total = round2(base.subtotal - r.discount);
    } else {
      req.session.promo_code = null;
      out.promo_error = r.error;
    }
  }
  return out;
}

function validateEgyptPhone(phone) {
  return /^01[0125][0-9]{8}$/.test(String(phone || '').trim());
}

// ===== الصفحة الرئيسية =====
app.get('/', (req, res, next) => {
  try {
    const offers = db.prepare(`SELECT id, title, caption, image_path, link_url FROM offers WHERE is_active = 1 ORDER BY sort_order ASC, id DESC`).all();
    const categories = db.prepare(`SELECT c.id, c.name, c.slug, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_visible = 1) AS products_count, COALESCE(NULLIF(c.image_path, ''), (SELECT p.image_path FROM products p WHERE p.category_id = c.id AND p.is_visible = 1 AND p.image_path IS NOT NULL AND p.image_path != '' ORDER BY p.id ASC LIMIT 1)) AS cover_image, (c.image_path IS NOT NULL AND c.image_path != '') AS has_own_image FROM categories c WHERE c.is_active = 1 ORDER BY c.sort_order ASC, c.id ASC`).all();
    const brands = db.prepare(`SELECT b.id, b.name, b.slug, b.logo_path FROM brands b WHERE b.is_active = 1 AND EXISTS (SELECT 1 FROM products p WHERE p.brand_id = b.id AND p.is_visible = 1) ORDER BY b.sort_order ASC, b.id ASC`).all();
    const bestSellers = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path, SUM(oi.quantity) AS sold FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id JOIN categories c ON c.id = p.category_id WHERE o.status != 'cancelled' AND p.is_visible = 1 AND c.is_active = 1 GROUP BY p.id ORDER BY sold DESC, p.id DESC LIMIT 8`).all());
    const newArrivals = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM products p JOIN categories c ON c.id = p.category_id WHERE p.is_visible = 1 AND c.is_active = 1 ORDER BY p.id DESC LIMIT 8`).all());
    res.render('home', { pageTitle: 'الرئيسية', offers, categories, brands, bestSellers, newArrivals });
  } catch (err) { next(err); }
});

// ===== البحث عن صنف =====
app.get('/search', (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 60);
    let products = [];
    if (q) {
      const like = '%' + q.replace(/[\\%_]/g, m => '\\' + m) + '%';
      products = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM products p JOIN categories c ON c.id = p.category_id WHERE p.is_visible = 1 AND c.is_active = 1 AND p.name LIKE ? ESCAPE '\\' ORDER BY p.id DESC LIMIT 60`).all(like));
    }
    res.render('search', { pageTitle: q ? 'بحث: ' + q : 'بحث', q, products });
  } catch (err) { next(err); }
});

// ===== صفحة الماركة =====
app.get('/brand/:slug', (req, res, next) => {
  try {
    const brand = db.prepare(`SELECT id, name, slug, logo_path FROM brands WHERE slug = ? AND is_active = 1`).get(req.params.slug);
    if (!brand) return res.status(404).render('404', { pageTitle: 'الماركة غير موجودة' });
    const products = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM products p JOIN categories c ON c.id = p.category_id WHERE p.brand_id = ? AND p.is_visible = 1 AND c.is_active = 1 ORDER BY p.id DESC`).all(brand.id));
    res.render('brand', { pageTitle: brand.name, brand, products });
  } catch (err) { next(err); }
});

// ===== صفحة العرض =====
app.get('/offer/:slug', (req, res, next) => {
  try {
    const slug = req.params.slug;
    let offer;
    if (/^\d+$/.test(slug)) offer = db.prepare(`SELECT * FROM offers WHERE id = ? AND is_active = 1`).get(parseInt(slug, 10));
    else offer = db.prepare(`SELECT * FROM offers WHERE slug = ? AND is_active = 1`).get(slug);
    if (!offer) return res.status(404).render('404', { pageTitle: 'العرض غير موجود' });
    const groupRows = db.prepare(`SELECT id, name, slug, sort_order FROM offer_groups WHERE offer_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC`).all(offer.id);
    const groups = groupRows.map(g => {
      const prods = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM offer_group_products ogp JOIN products p ON p.id = ogp.product_id WHERE ogp.group_id = ? AND p.is_visible = 1 ORDER BY p.id DESC`).all(g.id));
      return { ...g, products: prods, products_count: prods.length };
    });
    const directProducts = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM offer_products op JOIN products p ON p.id = op.product_id WHERE op.offer_id = ? AND p.is_visible = 1 ORDER BY p.id DESC`).all(offer.id));
    res.render('offer', { pageTitle: offer.title, offer, groups, directProducts });
  } catch (err) { next(err); }
});

// ===== صفحة القسم =====
app.get('/category/:slug', (req, res, next) => {
  try {
    const category = db.prepare(`SELECT id, name, slug FROM categories WHERE slug = ? AND is_active = 1`).get(req.params.slug);
    if (!category) return res.status(404).render('404', { pageTitle: 'القسم غير موجود' });
    const brands = db.prepare(`SELECT b.id, b.name, b.slug, b.logo_path FROM brands b WHERE b.is_active = 1 AND EXISTS (SELECT 1 FROM products p WHERE p.brand_id = b.id AND p.category_id = ? AND p.is_visible = 1) ORDER BY b.sort_order ASC, b.id ASC`).all(category.id);
    const brandSlug = String(req.query.brand || '').trim();
    const activeBrand = brands.find(b => b.slug === brandSlug) || null;
    let products;
    if (activeBrand) {
      products = applyDiscounts(db.prepare(`SELECT id, name, price, discount_type, discount_value, discount_label, image_path FROM products WHERE category_id = ? AND brand_id = ? AND is_visible = 1 ORDER BY id DESC`).all(category.id, activeBrand.id));
    } else {
      products = applyDiscounts(db.prepare(`SELECT id, name, price, discount_type, discount_value, discount_label, image_path FROM products WHERE category_id = ? AND is_visible = 1 ORDER BY id DESC`).all(category.id));
    }
    res.render('category', { pageTitle: category.name, category, products, brands, activeBrand });
  } catch (err) { next(err); }
});

// ===== صفحة الصنف =====
app.get('/product/:id', (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(404).render('404', { pageTitle: 'الصنف غير موجود' });
    const product = applyDiscount(db.prepare(`SELECT p.id, p.name, p.description, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path, c.id AS category_id, c.name AS category_name, c.slug AS category_slug FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = ? AND p.is_visible = 1 AND c.is_active = 1`).get(id));
    if (!product) return res.status(404).render('404', { pageTitle: 'الصنف غير موجود' });
    res.render('product', { pageTitle: product.name, product, category: { id: product.category_id, name: product.category_name, slug: product.category_slug } });
  } catch (err) { next(err); }
});

// ===== السلة =====
app.post('/cart/add', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  const quantity = Math.max(1, Math.min(99, parseInt(req.body.quantity, 10) || 1));
  if (!productId) return res.status(400).json({ ok: false });
  const product = db.prepare(`SELECT id FROM products WHERE id = ? AND is_visible = 1`).get(productId);
  if (!product) return res.status(404).json({ ok: false });
  if (!req.session.cart) req.session.cart = [];
  const ex = req.session.cart.find(x => x.product_id === productId);
  if (ex) ex.quantity = Math.min(99, ex.quantity + quantity);
  else req.session.cart.push({ product_id: productId, quantity });
  res.json({ ok: true, cartCount: req.session.cart.reduce((s, x) => s + x.quantity, 0) });
});

app.post('/cart/update', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  const quantity = parseInt(req.body.quantity, 10);
  if (!productId || isNaN(quantity)) return res.status(400).json({ ok: false });
  if (!req.session.cart) req.session.cart = [];
  if (quantity <= 0) req.session.cart = req.session.cart.filter(x => x.product_id !== productId);
  else { const l = req.session.cart.find(x => x.product_id === productId); if (l) l.quantity = Math.min(99, quantity); }
  res.json({ ok: true, cartCount: req.session.cart.reduce((s, x) => s + x.quantity, 0) });
});

app.post('/cart/remove', (req, res) => {
  const productId = parseInt(req.body.product_id, 10);
  if (!productId) return res.status(400).json({ ok: false });
  if (req.session.cart) req.session.cart = req.session.cart.filter(x => x.product_id !== productId);
  res.json({ ok: true, cartCount: (req.session.cart || []).reduce((s, x) => s + x.quantity, 0) });
});

app.get('/cart', (req, res, next) => {
  try {
    const cart = getCartFull(req);
    const flash = req.session.promo_flash || null;
    req.session.promo_flash = null;
    const promoFlash = cart.promo_error ? { type: 'error', text: cart.promo_error } : flash;
    res.render('cart', { pageTitle: 'السلة', items: cart.items, subtotal: cart.subtotal, discount: cart.discount, promoCode: cart.promo_code, total: cart.total, promoFlash });
  } catch (err) { next(err); }
});

app.post('/cart/promo', (req, res, next) => {
  try {
    const base = getCartBase(req);
    if (base.items.length === 0) return res.redirect('/cart');
    if (promoBlocked(req.ip)) {
      req.session.promo_flash = { type: 'error', text: 'محاولات كتير غلط. جرّب تاني بعد شوية.' };
      return res.redirect('/cart');
    }
    const code = normalizeCode(req.body.code);
    if (!code) {
      req.session.promo_flash = { type: 'error', text: 'اكتب كود الخصم الأول.' };
      return res.redirect('/cart');
    }
    const r = evaluatePromo(code, base.subtotal);
    if (!r.ok) {
      promoFailed(req.ip);
      req.session.promo_flash = { type: 'error', text: r.error };
      return res.redirect('/cart');
    }
    req.session.promo_code = r.promo.code;
    req.session.promo_flash = { type: 'success', text: 'تم تطبيق كود الخصم.' };
    res.redirect('/cart');
  } catch (err) { next(err); }
});

app.post('/cart/promo/remove', (req, res) => {
  req.session.promo_code = null;
  req.session.promo_flash = null;
  res.redirect('/cart');
});

app.get('/checkout', (req, res, next) => {
  try {
    const cart = getCartFull(req);
    if (cart.items.length === 0) return res.redirect('/cart');
    res.render('checkout', { pageTitle: 'إتمام الطلب', items: cart.items, subtotal: cart.subtotal, discount: cart.discount, promoCode: cart.promo_code, total: cart.total, error: cart.promo_error, form: null });
  } catch (err) { next(err); }
});

app.post('/checkout', (req, res, next) => {
  try {
    const cart = getCartFull(req);
    if (cart.items.length === 0) return res.redirect('/cart');
    const showCheckout = (c, error) => res.status(400).render('checkout', { pageTitle: 'إتمام الطلب', items: c.items, subtotal: c.subtotal, discount: c.discount, promoCode: c.promo_code, total: c.total, error, form: req.body });

    const customer_name = String(req.body.customer_name || '').trim();
    const address = String(req.body.address || '').trim();
    const phone = String(req.body.phone || '').trim();
    const phone_alt = String(req.body.phone_alt || '').trim();
    const errors = [];
    if (!customer_name) errors.push('الاسم مطلوب.');
    if (!address) errors.push('العنوان مطلوب.');
    if (!validateEgyptPhone(phone)) errors.push('رقم التليفون غير صحيح.');
    if (phone_alt && !validateEgyptPhone(phone_alt)) errors.push('رقم التليفون الثاني غير صحيح.');
    if (errors.length) return showCheckout(cart, errors.join(' '));

    // لو الإجمالي اتغير من وقت ما العميل شافه (كود انتهى أو سعر اتعدل)، منكمّلش الطلب من غير ما يراجعه
    const expected = parseFloat(req.body.expected_total);
    if (!isNaN(expected) && Math.abs(expected - cart.total) > 0.009) {
      return showCheckout(cart, (cart.promo_error ? cart.promo_error + ' ' : '') + 'إجمالي الطلب اتغير. راجع الإجمالي الجديد وأكّد الطلب تاني.');
    }

    const now = new Date();
    const ymd = now.getFullYear().toString() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
    const orderNumber = `MS-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const insertOrder = db.prepare(`INSERT INTO orders (order_number, customer_name, address, phone, phone_alt, total_amount, status, promo_code, discount_amount) VALUES (?, ?, ?, ?, ?, ?, 'new', ?, ?)`);
    const insertItem = db.prepare(`INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total) VALUES (?, ?, ?, ?, ?, ?)`);
    try {
      db.transaction(() => {
        if (cart.promo_code) {
          const row = db.prepare(`SELECT id FROM promo_codes WHERE code = ?`).get(cart.promo_code);
          const upd = row ? db.prepare(`UPDATE promo_codes SET used_count = used_count + 1 WHERE id = ? AND is_active = 1 AND (max_uses IS NULL OR used_count < max_uses)`).run(row.id) : { changes: 0 };
          if (upd.changes !== 1) throw new Error('PROMO_UNAVAILABLE');
        }
        const info = insertOrder.run(orderNumber, customer_name, address, phone, phone_alt || null, cart.total, cart.promo_code || null, cart.discount);
        const orderId = info.lastInsertRowid;
        for (const it of cart.items) insertItem.run(orderId, it.product_id, it.name, it.price, it.quantity, it.price * it.quantity);
      })();
    } catch (e) {
      if (e && e.message === 'PROMO_UNAVAILABLE') {
        req.session.promo_code = null;
        return showCheckout(getCartFull(req), 'كود الخصم لم يعد متاحا. راجع الإجمالي الجديد وأكّد الطلب تاني.');
      }
      throw e;
    }

    const lines = [`طلب جديد رقم: ${orderNumber}`, '', 'الأصناف:'];
    for (const it of cart.items) lines.push(`• ${it.name} × ${it.quantity} = ${(it.price * it.quantity).toFixed(2)} ج.م`);
    lines.push('');
    if (cart.discount > 0) {
      lines.push(`المجموع: ${cart.subtotal.toFixed(2)} ج.م`, `كود الخصم: ${cart.promo_code}`, `الخصم: -${cart.discount.toFixed(2)} ج.م`, `الإجمالي بعد الخصم: ${cart.total.toFixed(2)} ج.م`);
    } else {
      lines.push(`الإجمالي: ${cart.total.toFixed(2)} ج.م`);
    }
    lines.push('', `الاسم: ${customer_name}`, `التليفون: ${phone}`);
    if (phone_alt) lines.push(`تليفون إضافي: ${phone_alt}`);
    lines.push(`العنوان: ${address}`);
    const whatsappUrl = `https://wa.me/${process.env.PHARMACY_WHATSAPP || ''}?text=${encodeURIComponent(lines.join('\n'))}`;
    req.session.cart = [];
    req.session.promo_code = null;
    res.render('checkout-success', { pageTitle: 'تم استلام الطلب', order: { order_number: orderNumber, total_amount: cart.total, promo_code: cart.promo_code, discount_amount: cart.discount }, whatsappUrl });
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
    if (!username || !password) return res.status(400).render('admin/login', { pageTitle: 'تسجيل الدخول', error: 'اسم المستخدم وكلمة السر مطلوبان.', username });
    const user = db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?').get(username);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).render('admin/login', { pageTitle: 'تسجيل الدخول', error: 'اسم المستخدم أو كلمة السر غير صحيحة.', username });
    }
    req.session.adminUserId = user.id;
    req.session.adminUsername = user.username;
    res.redirect('/admin');
  } catch (err) { next(err); }
});

app.post('/admin/logout', (req, res) => {
  if (req.session) { req.session.adminUserId = null; req.session.adminUsername = null; }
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
    const recentOrders = db.prepare(`SELECT id, order_number, customer_name, phone, total_amount, status, created_at FROM orders ORDER BY id DESC LIMIT 5`).all();
    const statusLabels = { new: 'جديد', confirmed: 'مؤكد', delivered: 'تم التوصيل', cancelled: 'ملغي' };
    const statusLabel = (s) => statusLabels[s] || s;
    const body = renderAdminView('dashboard', { pageTitle: 'الرئيسية', active: 'dashboard', stats, recentOrders, statusLabel });
    res.render('admin/layout', { pageTitle: 'الرئيسية', active: 'dashboard', body });
  } catch (err) { next(err); }
});

// ===== إدارة الأصناف =====
app.get('/admin/products', requireAdmin, (req, res, next) => {
  try {
    const products = db.prepare(`SELECT p.id, p.name, p.price, p.image_path, p.is_visible, c.name AS category_name FROM products p JOIN categories c ON c.id = p.category_id ORDER BY p.id DESC`).all();
    const body = renderAdminView('products', { pageTitle: 'الأصناف', active: 'products', products });
    res.render('admin/layout', { pageTitle: 'الأصناف', active: 'products', body });
  } catch (err) { next(err); }
});

app.get('/admin/products/new', requireAdmin, (req, res, next) => {
  try {
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    const brands = db.prepare(`SELECT id, name, is_active FROM brands ORDER BY sort_order ASC, id ASC`).all();
    const body = renderAdminView('product-form', { pageTitle: 'إضافة صنف', active: 'products', mode: 'new', product: {}, categories, brands, form: { is_visible: true }, error: null });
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
    const brand_id = parseInt(req.body.brand_id, 10) || null;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!category_id) errors.push('القسم مطلوب.');
    if (isNaN(price) || price < 0) errors.push('السعر غير صحيح.');
    if (brand_id && !db.prepare(`SELECT id FROM brands WHERE id = ?`).get(brand_id)) errors.push('الماركة غير صحيحة.');
    const disc = parseDiscountInput(req.body, price);
    if (!disc.ok) errors.push(disc.error);
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const brands = db.prepare(`SELECT id, name, is_active FROM brands ORDER BY sort_order ASC, id ASC`).all();
      const body = renderAdminView('product-form', { pageTitle: 'إضافة صنف', active: 'products', mode: 'new', product: {}, categories, brands, form: { ...req.body, is_visible: req.body.is_visible === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: 'إضافة صنف', active: 'products', body });
    }
    const image_path = req.file ? req.file.filename : null;
    db.prepare(`INSERT INTO products (category_id, brand_id, name, description, price, image_path, is_visible, discount_type, discount_value, discount_label) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(category_id, brand_id, name, description || null, price, image_path, is_visible, disc.type, disc.value, disc.label);
    res.redirect('/admin/products');
  } catch (err) { next(err); }
});

app.get('/admin/products/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/products');
    const product = db.prepare(`SELECT id, name, description, price, image_path, is_visible, category_id, brand_id, discount_type, discount_value, discount_label FROM products WHERE id = ?`).get(id);
    if (!product) return res.redirect('/admin/products');
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    const brands = db.prepare(`SELECT id, name, is_active FROM brands ORDER BY sort_order ASC, id ASC`).all();
    const body = renderAdminView('product-form', { pageTitle: 'تعديل صنف', active: 'products', mode: 'edit', product, categories, brands, form: { name: product.name, category_id: product.category_id, brand_id: product.brand_id, price: product.price, discount_type: product.discount_type || '', discount_value: (product.discount_value == null ? '' : product.discount_value), discount_label: product.discount_label || '', description: product.description || '', is_visible: !!product.is_visible }, error: null });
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
    const brand_id = parseInt(req.body.brand_id, 10) || null;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!category_id) errors.push('القسم مطلوب.');
    if (isNaN(price) || price < 0) errors.push('السعر غير صحيح.');
    if (brand_id && !db.prepare(`SELECT id FROM brands WHERE id = ?`).get(brand_id)) errors.push('الماركة غير صحيحة.');
    const disc = parseDiscountInput(req.body, price);
    if (!disc.ok) errors.push(disc.error);
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const brands = db.prepare(`SELECT id, name, is_active FROM brands ORDER BY sort_order ASC, id ASC`).all();
      const body = renderAdminView('product-form', { pageTitle: 'تعديل صنف', active: 'products', mode: 'edit', product: existing, categories, brands, form: { ...req.body, is_visible: req.body.is_visible === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: 'تعديل صنف', active: 'products', body });
    }
    let image_path = existing.image_path;
    if (req.file) {
      if (existing.image_path) { const f = path.join(uploadDir, existing.image_path); if (fs.existsSync(f)) fs.unlinkSync(f); }
      image_path = req.file.filename;
    }
    db.prepare(`UPDATE products SET category_id = ?, brand_id = ?, name = ?, description = ?, price = ?, image_path = ?, is_visible = ?, discount_type = ?, discount_value = ?, discount_label = ?, updated_at = datetime('now') WHERE id = ?`).run(category_id, brand_id, name, description || null, price, image_path, is_visible, disc.type, disc.value, disc.label, id);
    res.redirect('/admin/products');
  } catch (err) { next(err); }
});

app.post('/admin/products/:id/delete', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/products');
    const p = db.prepare(`SELECT image_path FROM products WHERE id = ?`).get(id);
    if (p && p.image_path) { const f = path.join(uploadDir, p.image_path); if (fs.existsSync(f)) fs.unlinkSync(f); }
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
    const categories = db.prepare(`SELECT c.id, c.name, c.slug, c.sort_order, c.is_active, (SELECT COUNT(*) FROM products WHERE category_id = c.id) AS products_count FROM categories c ORDER BY c.sort_order ASC, c.id ASC`).all();
    const body = renderAdminView('categories', { pageTitle: 'الأقسام', active: 'categories', categories });
    res.render('admin/layout', { pageTitle: 'الأقسام', active: 'categories', body });
  } catch (err) { next(err); }
});

app.get('/admin/categories/new', requireAdmin, (req, res, next) => {
  try {
    const body = renderAdminView('category-form', { pageTitle: 'إضافة قسم', active: 'categories', mode: 'new', category: {}, form: { sort_order: 0, is_active: true }, error: null });
    res.render('admin/layout', { pageTitle: 'إضافة قسم', active: 'categories', body });
  } catch (err) { next(err); }
});

app.post('/admin/categories/new', requireAdmin, upload.single('image'), (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!slug) errors.push('الـ slug مطلوب.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('الـ slug غير صحيح.');
    if (db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug)) errors.push('هذا الـ slug مستخدم.');
    if (errors.length) {
      discardUpload(req);
      const body = renderAdminView('category-form', { pageTitle: 'إضافة قسم', active: 'categories', mode: 'new', category: {}, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: 'إضافة قسم', active: 'categories', body });
    }
    const image_path = req.file ? req.file.filename : null;
    db.prepare('INSERT INTO categories (name, slug, sort_order, is_active, image_path) VALUES (?, ?, ?, ?, ?)').run(name, slug, sort_order, is_active, image_path);
    res.redirect('/admin/categories');
  } catch (err) { next(err); }
});

app.get('/admin/categories/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/categories');
    const category = db.prepare('SELECT id, name, slug, sort_order, is_active, image_path FROM categories WHERE id = ?').get(id);
    if (!category) return res.redirect('/admin/categories');
    const body = renderAdminView('category-form', { pageTitle: 'تعديل قسم', active: 'categories', mode: 'edit', category, form: { name: category.name, slug: category.slug, sort_order: category.sort_order, is_active: !!category.is_active }, error: null });
    res.render('admin/layout', { pageTitle: 'تعديل قسم', active: 'categories', body });
  } catch (err) { next(err); }
});

app.post('/admin/categories/:id/edit', requireAdmin, upload.single('image'), (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) { discardUpload(req); return res.redirect('/admin/categories'); }
    const existing = db.prepare('SELECT id, image_path FROM categories WHERE id = ?').get(id);
    if (!existing) { discardUpload(req); return res.redirect('/admin/categories'); }
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!slug) errors.push('الـ slug مطلوب.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('الـ slug غير صحيح.');
    if (db.prepare('SELECT id FROM categories WHERE slug = ? AND id != ?').get(slug, id)) errors.push('هذا الـ slug مستخدم.');
    if (errors.length) {
      discardUpload(req);
      const body = renderAdminView('category-form', { pageTitle: 'تعديل قسم', active: 'categories', mode: 'edit', category: existing, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: 'تعديل قسم', active: 'categories', body });
    }
    let image_path = existing.image_path;
    if (req.file) {
      if (existing.image_path) { const f = path.join(uploadDir, existing.image_path); if (fs.existsSync(f)) fs.unlinkSync(f); }
      image_path = req.file.filename;
    } else if (req.body.remove_image === '1' && existing.image_path) {
      const f = path.join(uploadDir, existing.image_path); if (fs.existsSync(f)) fs.unlinkSync(f);
      image_path = null;
    }
    db.prepare('UPDATE categories SET name = ?, slug = ?, sort_order = ?, is_active = ?, image_path = ? WHERE id = ?').run(name, slug, sort_order, is_active, image_path, id);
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

// ===== إدارة العلامات التجارية =====
app.get('/admin/brands', requireAdmin, (req, res, next) => {
  try {
    const brands = db.prepare(
      `SELECT b.id, b.name, b.slug, b.logo_path, b.sort_order, b.is_active,
              (SELECT COUNT(*) FROM products WHERE brand_id = b.id) AS products_count
       FROM brands b ORDER BY b.sort_order ASC, b.id ASC`
    ).all();
    const body = renderAdminView('brands', { pageTitle: 'العلامات التجارية', active: 'brands', brands });
    res.render('admin/layout', { pageTitle: 'العلامات التجارية', active: 'brands', body });
  } catch (err) { next(err); }
});

app.get('/admin/brands/new', requireAdmin, (req, res, next) => {
  try {
    const body = renderAdminView('brand-form', { pageTitle: 'إضافة علامة', active: 'brands', mode: 'new', brand: {}, form: { sort_order: 0, is_active: true }, error: null });
    res.render('admin/layout', { pageTitle: 'إضافة علامة', active: 'brands', body });
  } catch (err) { next(err); }
});

app.post('/admin/brands/new', requireAdmin, upload.single('logo'), (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!slug) errors.push('الـ slug مطلوب.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('الـ slug غير صحيح.');
    if (db.prepare('SELECT id FROM brands WHERE slug = ?').get(slug)) errors.push('هذا الـ slug مستخدم.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('brand-form', { pageTitle: 'إضافة علامة', active: 'brands', mode: 'new', brand: {}, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: 'إضافة علامة', active: 'brands', body });
    }
    const logo_path = req.file ? req.file.filename : null;
    db.prepare('INSERT INTO brands (name, slug, logo_path, sort_order, is_active) VALUES (?, ?, ?, ?, ?)').run(name, slug, logo_path, sort_order, is_active);
    res.redirect('/admin/brands');
  } catch (err) { next(err); }
});

app.get('/admin/brands/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/brands');
    const brand = db.prepare('SELECT * FROM brands WHERE id = ?').get(id);
    if (!brand) return res.redirect('/admin/brands');
    const body = renderAdminView('brand-form', { pageTitle: 'تعديل علامة', active: 'brands', mode: 'edit', brand, form: { name: brand.name, slug: brand.slug, sort_order: brand.sort_order, is_active: !!brand.is_active }, error: null });
    res.render('admin/layout', { pageTitle: 'تعديل علامة', active: 'brands', body });
  } catch (err) { next(err); }
});

app.post('/admin/brands/:id/edit', requireAdmin, upload.single('logo'), (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/brands');
    const existing = db.prepare('SELECT * FROM brands WHERE id = ?').get(id);
    if (!existing) return res.redirect('/admin/brands');
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('الاسم مطلوب.');
    if (!slug) errors.push('الـ slug مطلوب.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('الـ slug غير صحيح.');
    if (db.prepare('SELECT id FROM brands WHERE slug = ? AND id != ?').get(slug, id)) errors.push('هذا الـ slug مستخدم.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('brand-form', { pageTitle: 'تعديل علامة', active: 'brands', mode: 'edit', brand: existing, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: 'تعديل علامة', active: 'brands', body });
    }
    let logo_path = existing.logo_path;
    if (req.file) {
      if (existing.logo_path) { const f = path.join(uploadDir, existing.logo_path); if (fs.existsSync(f)) fs.unlinkSync(f); }
      logo_path = req.file.filename;
    }
    db.prepare('UPDATE brands SET name = ?, slug = ?, logo_path = ?, sort_order = ?, is_active = ? WHERE id = ?').run(name, slug, logo_path, sort_order, is_active, id);
    res.redirect('/admin/brands');
  } catch (err) { next(err); }
});

app.post('/admin/brands/:id/toggle', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/brands');
    db.prepare('UPDATE brands SET is_active = 1 - is_active WHERE id = ?').run(id);
    res.redirect('/admin/brands');
  } catch (err) { next(err); }
});

app.post('/admin/brands/:id/delete', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/brands');
    const b = db.prepare('SELECT logo_path FROM brands WHERE id = ?').get(id);
    if (b && b.logo_path) { const f = path.join(uploadDir, b.logo_path); if (fs.existsSync(f)) fs.unlinkSync(f); }
    db.prepare('UPDATE products SET brand_id = NULL WHERE brand_id = ?').run(id);
    db.prepare('DELETE FROM brands WHERE id = ?').run(id);
    res.redirect('/admin/brands');
  } catch (err) { next(err); }
});

// ===== إدارة العروض =====
app.get('/admin/offers', requireAdmin, (req, res, next) => {
  try {
    const offers = db.prepare(`SELECT id, title, caption, description, image_path, link_url, sort_order, is_active FROM offers ORDER BY sort_order ASC, id DESC`).all();
    const body = renderAdminView('offers', { pageTitle: 'العروض', active: 'offers', offers });
    res.render('admin/layout', { pageTitle: 'العروض', active: 'offers', body });
  } catch (err) { next(err); }
});

app.get('/admin/offers/new', requireAdmin, (req, res, next) => {
  try {
    const body = renderAdminView('offer-form', { pageTitle: 'إضافة عرض', active: 'offers', mode: 'new', offer: {}, form: { sort_order: 0, is_active: true }, error: null });
    res.render('admin/layout', { pageTitle: 'إضافة عرض', active: 'offers', body });
  } catch (err) { next(err); }
});

app.post('/admin/offers/new', requireAdmin, upload.single('image'), (req, res, next) => {
  try {
    const title = String(req.body.title || '').trim();
    const caption = String(req.body.caption || '').trim();
    const description = String(req.body.description || '').trim();
    const link_url = String(req.body.link_url || '').trim();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!title) errors.push('العنوان مطلوب.');
    if (!req.file) errors.push('الصورة مطلوبة.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('offer-form', { pageTitle: 'إضافة عرض', active: 'offers', mode: 'new', offer: {}, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: 'إضافة عرض', active: 'offers', body });
    }
    db.prepare(`INSERT INTO offers (title, caption, description, image_path, link_url, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(title, caption || null, description || null, req.file.filename, link_url || null, sort_order, is_active);
    res.redirect('/admin/offers');
  } catch (err) { next(err); }
});

app.get('/admin/offers/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/offers');
    const offer = db.prepare(`SELECT id, title, caption, description, image_path, link_url, sort_order, is_active FROM offers WHERE id = ?`).get(id);
    if (!offer) return res.redirect('/admin/offers');
    const body = renderAdminView('offer-form', { pageTitle: 'تعديل عرض', active: 'offers', mode: 'edit', offer, form: { title: offer.title, caption: offer.caption || '', description: offer.description || '', link_url: offer.link_url || '', sort_order: offer.sort_order, is_active: !!offer.is_active }, error: null });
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
    const caption = String(req.body.caption || '').trim();
    const description = String(req.body.description || '').trim();
    const link_url = String(req.body.link_url || '').trim();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!title) errors.push('العنوان مطلوب.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('offer-form', { pageTitle: 'تعديل عرض', active: 'offers', mode: 'edit', offer: existing, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: 'تعديل عرض', active: 'offers', body });
    }
    let image_path = existing.image_path;
    if (req.file) {
      if (existing.image_path) { const f = path.join(uploadDir, existing.image_path); if (fs.existsSync(f)) fs.unlinkSync(f); }
      image_path = req.file.filename;
    }
    db.prepare(`UPDATE offers SET title = ?, caption = ?, description = ?, image_path = ?, link_url = ?, sort_order = ?, is_active = ? WHERE id = ?`).run(title, caption || null, description || null, image_path, link_url || null, sort_order, is_active, id);
    res.redirect('/admin/offers');
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/delete', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/offers');
    const o = db.prepare(`SELECT image_path FROM offers WHERE id = ?`).get(id);
    if (o && o.image_path) { const f = path.join(uploadDir, o.image_path); if (fs.existsSync(f)) fs.unlinkSync(f); }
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

// ===== إدارة محتوى العرض =====
app.get('/admin/offers/:id/content', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/offers');
    const offer = db.prepare(`SELECT * FROM offers WHERE id = ?`).get(id);
    if (!offer) return res.redirect('/admin/offers');
    const groups = db.prepare(`SELECT g.id, g.name, g.slug, g.sort_order, (SELECT COUNT(*) FROM offer_group_products WHERE group_id = g.id) AS products_count FROM offer_groups g WHERE g.offer_id = ? ORDER BY g.sort_order ASC, g.id ASC`).all(id);
    const directProducts = db.prepare(`SELECT p.id, p.name, p.price FROM offer_products op JOIN products p ON p.id = op.product_id WHERE op.offer_id = ? ORDER BY p.id DESC`).all(id);
    const allProducts = db.prepare(`SELECT id, name, price FROM products WHERE is_visible = 1 ORDER BY name ASC`).all();
    const body = renderAdminView('offer-content', { pageTitle: 'محتوى العرض', active: 'offers', offer, groups, directProducts, allProducts });
    res.render('admin/layout', { pageTitle: 'محتوى العرض', active: 'offers', body });
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/groups/new', requireAdmin, (req, res, next) => {
  try {
    const offerId = parseInt(req.params.id, 10);
    if (!offerId) return res.redirect('/admin/offers');
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    if (!name || !slug || !/^[a-z0-9-]+$/.test(slug)) return res.redirect('/admin/offers/' + offerId + '/content');
    if (db.prepare('SELECT id FROM offer_groups WHERE offer_id = ? AND slug = ?').get(offerId, slug)) return res.redirect('/admin/offers/' + offerId + '/content');
    db.prepare('INSERT INTO offer_groups (offer_id, name, slug, sort_order, is_active) VALUES (?, ?, ?, ?, 1)').run(offerId, name, slug, sort_order);
    res.redirect('/admin/offers/' + offerId + '/content');
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/groups/:groupId/delete', requireAdmin, (req, res, next) => {
  try {
    const offerId = parseInt(req.params.id, 10);
    const groupId = parseInt(req.params.groupId, 10);
    if (!offerId || !groupId) return res.redirect('/admin/offers');
    db.prepare('DELETE FROM offer_groups WHERE id = ? AND offer_id = ?').run(groupId, offerId);
    res.redirect('/admin/offers/' + offerId + '/content');
  } catch (err) { next(err); }
});

app.get('/admin/offers/:id/groups/:groupId/products', requireAdmin, (req, res, next) => {
  try {
    const offerId = parseInt(req.params.id, 10);
    const groupId = parseInt(req.params.groupId, 10);
    if (!offerId || !groupId) return res.redirect('/admin/offers');
    const offer = db.prepare('SELECT * FROM offers WHERE id = ?').get(offerId);
    const group = db.prepare('SELECT * FROM offer_groups WHERE id = ? AND offer_id = ?').get(groupId, offerId);
    if (!offer || !group) return res.redirect('/admin/offers/' + offerId + '/content');
    const products = db.prepare(`SELECT p.id, p.name, p.price FROM offer_group_products ogp JOIN products p ON p.id = ogp.product_id WHERE ogp.group_id = ? ORDER BY p.id DESC`).all(groupId);
    const inGroupIds = products.map(p => p.id);
    let availableProducts;
    if (inGroupIds.length > 0) {
      const ph = inGroupIds.map(() => '?').join(',');
      availableProducts = db.prepare(`SELECT id, name, price FROM products WHERE is_visible = 1 AND id NOT IN (${ph}) ORDER BY name ASC`).all(...inGroupIds);
    } else {
      availableProducts = db.prepare(`SELECT id, name, price FROM products WHERE is_visible = 1 ORDER BY name ASC`).all();
    }
    const body = renderAdminView('offer-group-products', { pageTitle: 'أصناف مجموعة', active: 'offers', offer, group, products, availableProducts });
    res.render('admin/layout', { pageTitle: 'أصناف مجموعة', active: 'offers', body });
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/groups/:groupId/products/add', requireAdmin, (req, res, next) => {
  try {
    const offerId = parseInt(req.params.id, 10);
    const groupId = parseInt(req.params.groupId, 10);
    const productId = parseInt(req.body.product_id, 10);
    if (!offerId || !groupId || !productId) return res.redirect('/admin/offers');
    db.prepare('INSERT OR IGNORE INTO offer_group_products (group_id, product_id) VALUES (?, ?)').run(groupId, productId);
    res.redirect(`/admin/offers/${offerId}/groups/${groupId}/products`);
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/groups/:groupId/products/remove', requireAdmin, (req, res, next) => {
  try {
    const offerId = parseInt(req.params.id, 10);
    const groupId = parseInt(req.params.groupId, 10);
    const productId = parseInt(req.body.product_id, 10);
    if (!offerId || !groupId || !productId) return res.redirect('/admin/offers');
    db.prepare('DELETE FROM offer_group_products WHERE group_id = ? AND product_id = ?').run(groupId, productId);
    res.redirect(`/admin/offers/${offerId}/groups/${groupId}/products`);
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/direct-products/add', requireAdmin, (req, res, next) => {
  try {
    const offerId = parseInt(req.params.id, 10);
    const productId = parseInt(req.body.product_id, 10);
    if (!offerId || !productId) return res.redirect('/admin/offers');
    db.prepare('INSERT OR IGNORE INTO offer_products (offer_id, product_id) VALUES (?, ?)').run(offerId, productId);
    res.redirect('/admin/offers/' + offerId + '/content');
  } catch (err) { next(err); }
});

app.post('/admin/offers/:id/direct-products/remove', requireAdmin, (req, res, next) => {
  try {
    const offerId = parseInt(req.params.id, 10);
    const productId = parseInt(req.body.product_id, 10);
    if (!offerId || !productId) return res.redirect('/admin/offers');
    db.prepare('DELETE FROM offer_products WHERE offer_id = ? AND product_id = ?').run(offerId, productId);
    res.redirect('/admin/offers/' + offerId + '/content');
  } catch (err) { next(err); }
});

// ===== إدارة الطلبات =====
const statusLabels = { new: 'جديد', confirmed: 'مؤكد', delivered: 'تم التوصيل', cancelled: 'ملغي' };
const statusLabel = (s) => statusLabels[s] || s;

app.get('/admin/orders', requireAdmin, (req, res, next) => {
  try {
    const orders = db.prepare(`SELECT id, order_number, customer_name, phone, total_amount, status, created_at FROM orders ORDER BY id DESC`).all();
    const body = renderAdminView('orders', { pageTitle: 'الطلبات', active: 'orders', orders, statusLabel });
    res.render('admin/layout', { pageTitle: 'الطلبات', active: 'orders', body });
  } catch (err) { next(err); }
});

app.get('/admin/orders/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/orders');
    const order = db.prepare(`SELECT id, order_number, customer_name, address, phone, phone_alt, total_amount, status, created_at, promo_code, discount_amount FROM orders WHERE id = ?`).get(id);
    if (!order) return res.redirect('/admin/orders');
    const items = db.prepare(`SELECT product_name, unit_price, quantity, line_total FROM order_items WHERE order_id = ?`).all(id);
    const body = renderAdminView('order-detail', { pageTitle: 'طلب ' + order.order_number, active: 'orders', order, items, statusLabel });
    res.render('admin/layout', { pageTitle: 'طلب ' + order.order_number, active: 'orders', body });
  } catch (err) { next(err); }
});

app.post('/admin/orders/:id/status', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/orders');
    const status = String(req.body.status || '').trim();
    if (!['new', 'confirmed', 'delivered', 'cancelled'].includes(status)) return res.redirect('/admin/orders/' + id);
    db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
    res.redirect('/admin/orders/' + id);
  } catch (err) { next(err); }
});

// ===== أكواد الخصم (أدمن) =====
const promoStateLabels = { active: 'شغّال', disabled: 'موقوف', expired: 'منتهي', exhausted: 'خلص عدد الاستخدامات' };

function parsePromoForm(body, excludeId) {
  const errors = [];
  const code = normalizeCode(body.code);
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) errors.push('الكود لازم يكون من 3 لـ 30 حرف إنجليزي أو رقم أو - أو _ ، من غير مسافات.');
  else {
    const dup = db.prepare(`SELECT id FROM promo_codes WHERE code = ?`).get(code);
    if (dup && dup.id !== excludeId) errors.push('الكود ده موجود قبل كده.');
  }
  const type = String(body.discount_type || '');
  if (type !== 'percent' && type !== 'amount') errors.push('نوع الخصم غير صحيح.');
  const num = (v) => parseFloat(String(v || '').replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660)).replace(',', '.'));
  const value = num(body.discount_value);
  if (isNaN(value) || value <= 0) errors.push('قيمة الخصم لازم تكون أكبر من صفر.');
  else if (type === 'percent' && value >= 100) errors.push('نسبة الخصم لازم تكون أقل من 100.');
  let min_order = null;
  if (String(body.min_order || '').trim() !== '') {
    min_order = num(body.min_order);
    if (isNaN(min_order) || min_order < 0) errors.push('أقل قيمة للطلب غير صحيحة.');
  }
  let max_uses = null;
  if (String(body.max_uses || '').trim() !== '') {
    max_uses = parseInt(num(body.max_uses), 10);
    if (isNaN(max_uses) || max_uses < 1) errors.push('أقصى عدد استخدامات لازم يكون 1 أو أكتر.');
  }
  let expires_at = null;
  const ex = String(body.expires_at || '').trim();
  if (ex) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ex)) errors.push('تاريخ الانتهاء غير صحيح.');
    else expires_at = ex;
  }
  const is_active = body.is_active === '1' ? 1 : 0;
  return { errors, values: { code, discount_type: type, discount_value: value, min_order, max_uses, expires_at, is_active } };
}

function renderPromoForm(res, status, mode, promo, form, error) {
  const title = mode === 'edit' ? 'تعديل كود خصم' : 'إضافة كود خصم';
  const body = renderAdminView('promo-form', { pageTitle: title, active: 'promos', mode, promo, form, error });
  res.status(status).render('admin/layout', { pageTitle: title, active: 'promos', body });
}

app.get('/admin/promos', requireAdmin, (req, res, next) => {
  try {
    const promos = db.prepare(`SELECT * FROM promo_codes ORDER BY id DESC`).all().map(p => Object.assign({}, p, { state: promoState(p) }));
    const body = renderAdminView('promos', { pageTitle: 'أكواد الخصم', active: 'promos', promos, promoStateLabels, money, saved: req.query.saved === '1' });
    res.render('admin/layout', { pageTitle: 'أكواد الخصم', active: 'promos', body });
  } catch (err) { next(err); }
});

app.get('/admin/promos/new', requireAdmin, (req, res, next) => {
  try { renderPromoForm(res, 200, 'new', {}, { discount_type: 'percent', is_active: true }, null); }
  catch (err) { next(err); }
});

app.post('/admin/promos/new', requireAdmin, (req, res, next) => {
  try {
    const r = parsePromoForm(req.body, null);
    if (r.errors.length) return renderPromoForm(res, 400, 'new', {}, req.body, r.errors.join(' '));
    const v = r.values;
    db.prepare(`INSERT INTO promo_codes (code, discount_type, discount_value, min_order, max_uses, expires_at, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(v.code, v.discount_type, v.discount_value, v.min_order, v.max_uses, v.expires_at, v.is_active);
    res.redirect('/admin/promos?saved=1');
  } catch (err) { next(err); }
});

app.get('/admin/promos/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const promo = id ? db.prepare(`SELECT * FROM promo_codes WHERE id = ?`).get(id) : null;
    if (!promo) return res.redirect('/admin/promos');
    renderPromoForm(res, 200, 'edit', promo, {
      code: promo.code, discount_type: promo.discount_type, discount_value: promo.discount_value,
      min_order: promo.min_order == null ? '' : promo.min_order, max_uses: promo.max_uses == null ? '' : promo.max_uses,
      expires_at: promo.expires_at || '', is_active: !!promo.is_active
    }, null);
  } catch (err) { next(err); }
});

app.post('/admin/promos/:id/edit', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    const promo = id ? db.prepare(`SELECT * FROM promo_codes WHERE id = ?`).get(id) : null;
    if (!promo) return res.redirect('/admin/promos');
    const r = parsePromoForm(req.body, id);
    if (r.errors.length) return renderPromoForm(res, 400, 'edit', promo, req.body, r.errors.join(' '));
    const v = r.values;
    db.prepare(`UPDATE promo_codes SET code = ?, discount_type = ?, discount_value = ?, min_order = ?, max_uses = ?, expires_at = ?, is_active = ? WHERE id = ?`).run(v.code, v.discount_type, v.discount_value, v.min_order, v.max_uses, v.expires_at, v.is_active, id);
    res.redirect('/admin/promos?saved=1');
  } catch (err) { next(err); }
});

app.post('/admin/promos/:id/toggle', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (id) db.prepare(`UPDATE promo_codes SET is_active = CASE is_active WHEN 1 THEN 0 ELSE 1 END WHERE id = ?`).run(id);
    res.redirect('/admin/promos');
  } catch (err) { next(err); }
});

app.post('/admin/promos/:id/delete', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (id) db.prepare(`DELETE FROM promo_codes WHERE id = ?`).run(id);
    res.redirect('/admin/promos');
  } catch (err) { next(err); }
});

// ===== ربط الأصناف بالماركات (أدمن) =====
app.get('/admin/assign-brands', requireAdmin, (req, res, next) => {
  try {
    const products = db.prepare(`SELECT p.id, p.name, p.brand_id, c.name AS category_name FROM products p JOIN categories c ON c.id = p.category_id ORDER BY c.sort_order ASC, c.id ASC, p.id DESC`).all();
    const brands = db.prepare(`SELECT id, name FROM brands ORDER BY sort_order ASC, id ASC`).all();
    const saved = req.query.saved === '1';
    const body = renderAdminView('brand-assign', { pageTitle: 'ربط الأصناف بالماركات', active: 'products', products, brands, saved });
    res.render('admin/layout', { pageTitle: 'ربط الأصناف بالماركات', active: 'products', body });
  } catch (err) { next(err); }
});

app.post('/admin/assign-brands', requireAdmin, (req, res, next) => {
  try {
    const brandIds = new Set(db.prepare(`SELECT id FROM brands`).all().map(b => b.id));
    const products = db.prepare(`SELECT id, brand_id FROM products`).all();
    const update = db.prepare(`UPDATE products SET brand_id = ? WHERE id = ?`);
    db.transaction(() => {
      for (const p of products) {
        const key = 'brand_' + p.id;
        if (!(key in req.body)) continue;
        const raw = parseInt(req.body[key], 10);
        const newBrand = brandIds.has(raw) ? raw : null;
        if (newBrand !== (p.brand_id || null)) update.run(newBrand, p.id);
      }
    })();
    res.redirect('/admin/assign-brands?saved=1');
  } catch (err) { next(err); }
});

// ===== 404 =====
app.use((req, res) => {
  res.status(404).render('404', { pageTitle: 'الصفحة غير موجودة' });
});

app.use((err, req, res, next) => {
  console.error('❌ خطأ في السيرفر:', err);
  res.status(500).send('حدث خطأ في السيرفر');
});

app.listen(PORT, () => {
  console.log(`✅ السيرفر شغال على: http://localhost:${PORT}`);
});