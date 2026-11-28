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

const uploadDir = path.join(__dirname, 'uploads');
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
    cb(new Error('┘å┘ê╪╣ ╪º┘ä┘à┘ä┘ü ╪║┘è╪▒ ┘à╪│┘à┘ê╪¡.'));
  },
});

app.use((req, res, next) => {
  res.locals.pharmacy = {
    name: process.env.PHARMACY_NAME || '╪╡┘è╪»┘ä┘è╪º╪¬ ┘à╪¡┘à╪» ╪│╪╣╪»',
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

// ===== ╪¬╪▒┘é┘è╪⌐ ┘é╪º╪╣╪»╪⌐ ╪º┘ä╪¿┘è╪º┘å╪º╪¬: ╪╣┘à┘ê╪» ╪╡┘ê╪▒╪⌐ ╪º┘ä┘é╪│┘à (╪¿┘è╪¬╪╢╪º┘ü ┘à╪▒╪⌐ ┘ê╪º╪¡╪»╪⌐ ╪¬┘ä┘é╪º╪ª┘è ┘ä┘ê ┘à╪┤ ┘à┘ê╪¼┘ê╪») =====
(function ensureCategoryImageColumn() {
  const cols = db.prepare(`PRAGMA table_info(categories)`).all();
  if (!cols.some(c => c.name === 'image_path')) {
    db.exec(`ALTER TABLE categories ADD COLUMN image_path TEXT`);
    console.log('Γ£à ╪¬┘à╪¬ ╪Ñ╪╢╪º┘ü╪⌐ ╪╣┘à┘ê╪» image_path ┘ä╪¼╪»┘ê┘ä ╪º┘ä╪ú┘é╪│╪º┘à');
  }
})();

function discardUpload(req) {
  if (req.file) {
    try { fs.unlinkSync(path.join(uploadDir, req.file.filename)); } catch (e) { /* ignore */ }
  }
}

// ===== ╪º┘ä╪«╪╡┘ê┘à╪º╪¬ =====
// discount_type: 'percent' (┘å╪│╪¿╪⌐ %) ╪ú┘ê 'amount' (┘à╪¿┘ä╪║ ╪½╪º╪¿╪¬ ╪¿╪º┘ä╪¼┘å┘è┘ç). ╪¿┘è╪▒╪¼╪╣ ┘å╪│╪«╪⌐ ╪¼╪»┘è╪»╪⌐ ┘à┘å ╪º┘ä╪╡┘å┘ü
// ┘ü┘è┘ç╪º price = ╪º┘ä╪│╪╣╪▒ ╪¿╪╣╪» ╪º┘ä╪«╪╡┘à╪î ┘ê old_price = ╪º┘ä╪│╪╣╪▒ ╪º┘ä╪ú╪╡┘ä┘è╪î ┘ê discount_badge = ┘å╪╡ ╪º┘ä╪┤╪º╪▒╪⌐.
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
  const auto = type === 'percent' ? ('╪«╪╡┘à ' + shown + '%') : ('╪«╪╡┘à ' + shown + ' ╪¼.┘à');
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
  if (type !== 'percent' && type !== 'amount') return { ok: false, error: '┘å┘ê╪╣ ╪º┘ä╪«╪╡┘à ╪║┘è╪▒ ╪╡╪¡┘è╪¡.' };
  const value = parseFloat(body.discount_value);
  if (isNaN(value) || value <= 0) return { ok: false, error: '┘é┘è┘à╪⌐ ╪º┘ä╪«╪╡┘à ┘ä╪º╪▓┘à ╪¬┘â┘ê┘å ╪ú┘â╪¿╪▒ ┘à┘å ╪╡┘ü╪▒.' };
  if (type === 'percent' && value >= 100) return { ok: false, error: '┘å╪│╪¿╪⌐ ╪º┘ä╪«╪╡┘à ┘ä╪º╪▓┘à ╪¬┘â┘ê┘å ╪ú┘é┘ä ┘à┘å 100.' };
  if (type === 'amount' && !isNaN(price) && value >= price) return { ok: false, error: '┘à╪¿┘ä╪║ ╪º┘ä╪«╪╡┘à ┘ä╪º╪▓┘à ┘è┘â┘ê┘å ╪ú┘é┘ä ┘à┘å ╪│╪╣╪▒ ╪º┘ä╪╡┘å┘ü.' };
  const label = String(body.discount_label || '').trim().slice(0, 30) || null;
  return { ok: true, type, value, label };
}

function getCartFull(req) {
  const cart = req.session.cart || [];
  if (cart.length === 0) return { items: [], total: 0 };
  const ids = cart.map(x => x.product_id);
  const placeholders = ids.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT id, name, price, image_path, discount_type, discount_value, discount_label FROM products WHERE id IN (${placeholders}) AND is_visible = 1`
  ).all(...ids);
  const byId = {};
  rows.forEach(r => { byId[r.id] = r; });
  const items = [];
  let total = 0;
  for (const line of cart) {
    const p = applyDiscount(byId[line.product_id]);
    if (!p) continue;
    total += p.price * line.quantity;
    items.push({ product_id: p.id, name: p.name, price: p.price, old_price: p.old_price || null, image_path: p.image_path, quantity: line.quantity });
  }
  return { items, total };
}

function validateEgyptPhone(phone) {
  return /^01[0125][0-9]{8}$/.test(String(phone || '').trim());
}

// ===== ╪º┘ä╪╡┘ü╪¡╪⌐ ╪º┘ä╪▒╪ª┘è╪│┘è╪⌐ =====
app.get('/', (req, res, next) => {
  try {
    const offers = db.prepare(`SELECT id, title, caption, image_path, link_url FROM offers WHERE is_active = 1 ORDER BY sort_order ASC, id DESC`).all();
    const categories = db.prepare(`SELECT c.id, c.name, c.slug, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_visible = 1) AS products_count, COALESCE(NULLIF(c.image_path, ''), (SELECT p.image_path FROM products p WHERE p.category_id = c.id AND p.is_visible = 1 AND p.image_path IS NOT NULL AND p.image_path != '' ORDER BY p.id ASC LIMIT 1)) AS cover_image, (c.image_path IS NOT NULL AND c.image_path != '') AS has_own_image FROM categories c WHERE c.is_active = 1 ORDER BY c.sort_order ASC, c.id ASC`).all();
    const brands = db.prepare(`SELECT b.id, b.name, b.slug, b.logo_path FROM brands b WHERE b.is_active = 1 AND EXISTS (SELECT 1 FROM products p WHERE p.brand_id = b.id AND p.is_visible = 1) ORDER BY b.sort_order ASC, b.id ASC`).all();
    const bestSellers = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path, SUM(oi.quantity) AS sold FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN products p ON p.id = oi.product_id JOIN categories c ON c.id = p.category_id WHERE o.status != 'cancelled' AND p.is_visible = 1 AND c.is_active = 1 GROUP BY p.id ORDER BY sold DESC, p.id DESC LIMIT 8`).all());
    const newArrivals = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM products p JOIN categories c ON c.id = p.category_id WHERE p.is_visible = 1 AND c.is_active = 1 ORDER BY p.id DESC LIMIT 8`).all());
    res.render('home', { pageTitle: '╪º┘ä╪▒╪ª┘è╪│┘è╪⌐', offers, categories, brands, bestSellers, newArrivals });
  } catch (err) { next(err); }
});

// ===== ╪º┘ä╪¿╪¡╪½ ╪╣┘å ╪╡┘å┘ü =====
app.get('/search', (req, res, next) => {
  try {
    const q = String(req.query.q || '').trim().slice(0, 60);
    let products = [];
    if (q) {
      const like = '%' + q.replace(/[\\%_]/g, m => '\\' + m) + '%';
      products = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM products p JOIN categories c ON c.id = p.category_id WHERE p.is_visible = 1 AND c.is_active = 1 AND p.name LIKE ? ESCAPE '\\' ORDER BY p.id DESC LIMIT 60`).all(like));
    }
    res.render('search', { pageTitle: q ? '╪¿╪¡╪½: ' + q : '╪¿╪¡╪½', q, products });
  } catch (err) { next(err); }
});

// ===== ╪╡┘ü╪¡╪⌐ ╪º┘ä┘à╪º╪▒┘â╪⌐ =====
app.get('/brand/:slug', (req, res, next) => {
  try {
    const brand = db.prepare(`SELECT id, name, slug, logo_path FROM brands WHERE slug = ? AND is_active = 1`).get(req.params.slug);
    if (!brand) return res.status(404).render('404', { pageTitle: '╪º┘ä┘à╪º╪▒┘â╪⌐ ╪║┘è╪▒ ┘à┘ê╪¼┘ê╪»╪⌐' });
    const products = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM products p JOIN categories c ON c.id = p.category_id WHERE p.brand_id = ? AND p.is_visible = 1 AND c.is_active = 1 ORDER BY p.id DESC`).all(brand.id));
    res.render('brand', { pageTitle: brand.name, brand, products });
  } catch (err) { next(err); }
});

// ===== ╪╡┘ü╪¡╪⌐ ╪º┘ä╪╣╪▒╪╢ =====
app.get('/offer/:slug', (req, res, next) => {
  try {
    const slug = req.params.slug;
    let offer;
    if (/^\d+$/.test(slug)) offer = db.prepare(`SELECT * FROM offers WHERE id = ? AND is_active = 1`).get(parseInt(slug, 10));
    else offer = db.prepare(`SELECT * FROM offers WHERE slug = ? AND is_active = 1`).get(slug);
    if (!offer) return res.status(404).render('404', { pageTitle: '╪º┘ä╪╣╪▒╪╢ ╪║┘è╪▒ ┘à┘ê╪¼┘ê╪»' });
    const groupRows = db.prepare(`SELECT id, name, slug, sort_order FROM offer_groups WHERE offer_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC`).all(offer.id);
    const groups = groupRows.map(g => {
      const prods = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM offer_group_products ogp JOIN products p ON p.id = ogp.product_id WHERE ogp.group_id = ? AND p.is_visible = 1 ORDER BY p.id DESC`).all(g.id));
      return { ...g, products: prods, products_count: prods.length };
    });
    const directProducts = applyDiscounts(db.prepare(`SELECT p.id, p.name, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path FROM offer_products op JOIN products p ON p.id = op.product_id WHERE op.offer_id = ? AND p.is_visible = 1 ORDER BY p.id DESC`).all(offer.id));
    res.render('offer', { pageTitle: offer.title, offer, groups, directProducts });
  } catch (err) { next(err); }
});

// ===== ╪╡┘ü╪¡╪⌐ ╪º┘ä┘é╪│┘à =====
app.get('/category/:slug', (req, res, next) => {
  try {
    const category = db.prepare(`SELECT id, name, slug FROM categories WHERE slug = ? AND is_active = 1`).get(req.params.slug);
    if (!category) return res.status(404).render('404', { pageTitle: '╪º┘ä┘é╪│┘à ╪║┘è╪▒ ┘à┘ê╪¼┘ê╪»' });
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

// ===== ╪╡┘ü╪¡╪⌐ ╪º┘ä╪╡┘å┘ü =====
app.get('/product/:id', (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(404).render('404', { pageTitle: '╪º┘ä╪╡┘å┘ü ╪║┘è╪▒ ┘à┘ê╪¼┘ê╪»' });
    const product = applyDiscount(db.prepare(`SELECT p.id, p.name, p.description, p.price, p.discount_type, p.discount_value, p.discount_label, p.image_path, c.id AS category_id, c.name AS category_name, c.slug AS category_slug FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = ? AND p.is_visible = 1 AND c.is_active = 1`).get(id));
    if (!product) return res.status(404).render('404', { pageTitle: '╪º┘ä╪╡┘å┘ü ╪║┘è╪▒ ┘à┘ê╪¼┘ê╪»' });
    res.render('product', { pageTitle: product.name, product, category: { id: product.category_id, name: product.category_name, slug: product.category_slug } });
  } catch (err) { next(err); }
});

// ===== ╪º┘ä╪│┘ä╪⌐ =====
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
  try { const { items, total } = getCartFull(req); res.render('cart', { pageTitle: '╪º┘ä╪│┘ä╪⌐', items, total }); }
  catch (err) { next(err); }
});

app.get('/checkout', (req, res, next) => {
  try {
    const { items, total } = getCartFull(req);
    if (items.length === 0) return res.redirect('/cart');
    res.render('checkout', { pageTitle: '╪Ñ╪¬┘à╪º┘à ╪º┘ä╪╖┘ä╪¿', items, total, error: null, form: null });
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
    if (!customer_name) errors.push('╪º┘ä╪º╪│┘à ┘à╪╖┘ä┘ê╪¿.');
    if (!address) errors.push('╪º┘ä╪╣┘å┘ê╪º┘å ┘à╪╖┘ä┘ê╪¿.');
    if (!validateEgyptPhone(phone)) errors.push('╪▒┘é┘à ╪º┘ä╪¬┘ä┘è┘ü┘ê┘å ╪║┘è╪▒ ╪╡╪¡┘è╪¡.');
    if (phone_alt && !validateEgyptPhone(phone_alt)) errors.push('╪▒┘é┘à ╪º┘ä╪¬┘ä┘è┘ü┘ê┘å ╪º┘ä╪½╪º┘å┘è ╪║┘è╪▒ ╪╡╪¡┘è╪¡.');
    if (errors.length) return res.status(400).render('checkout', { pageTitle: '╪Ñ╪¬┘à╪º┘à ╪º┘ä╪╖┘ä╪¿', items, total, error: errors.join(' '), form: req.body });
    const now = new Date();
    const ymd = now.getFullYear().toString() + String(now.getMonth() + 1).padStart(2, '0') + String(now.getDate()).padStart(2, '0');
    const orderNumber = `MS-${ymd}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const insertOrder = db.prepare(`INSERT INTO orders (order_number, customer_name, address, phone, phone_alt, total_amount, status) VALUES (?, ?, ?, ?, ?, ?, 'new')`);
    const insertItem = db.prepare(`INSERT INTO order_items (order_id, product_id, product_name, unit_price, quantity, line_total) VALUES (?, ?, ?, ?, ?, ?)`);
    db.transaction(() => {
      const info = insertOrder.run(orderNumber, customer_name, address, phone, phone_alt || null, total);
      const orderId = info.lastInsertRowid;
      for (const it of items) insertItem.run(orderId, it.product_id, it.name, it.price, it.quantity, it.price * it.quantity);
    })();
    const lines = [`╪╖┘ä╪¿ ╪¼╪»┘è╪» ╪▒┘é┘à: ${orderNumber}`, '', '╪º┘ä╪ú╪╡┘å╪º┘ü:'];
    for (const it of items) lines.push(`ΓÇó ${it.name} ├ù ${it.quantity} = ${(it.price * it.quantity).toFixed(2)} ╪¼.┘à`);
    lines.push('', `╪º┘ä╪Ñ╪¼┘à╪º┘ä┘è: ${total.toFixed(2)} ╪¼.┘à`, '', `╪º┘ä╪º╪│┘à: ${customer_name}`, `╪º┘ä╪¬┘ä┘è┘ü┘ê┘å: ${phone}`);
    if (phone_alt) lines.push(`╪¬┘ä┘è┘ü┘ê┘å ╪Ñ╪╢╪º┘ü┘è: ${phone_alt}`);
    lines.push(`╪º┘ä╪╣┘å┘ê╪º┘å: ${address}`);
    const whatsappUrl = `https://wa.me/${process.env.PHARMACY_WHATSAPP || ''}?text=${encodeURIComponent(lines.join('\n'))}`;
    req.session.cart = [];
    res.render('checkout-success', { pageTitle: '╪¬┘à ╪º╪│╪¬┘ä╪º┘à ╪º┘ä╪╖┘ä╪¿', order: { order_number: orderNumber, total_amount: total }, whatsappUrl });
  } catch (err) { next(err); }
});

// ===== ┘ä┘ê╪¡╪⌐ ╪º┘ä╪ú╪»┘à┘å =====
app.get('/admin/login', (req, res) => {
  if (req.session && req.session.adminUserId) return res.redirect('/admin');
  res.render('admin/login', { pageTitle: '╪¬╪│╪¼┘è┘ä ╪º┘ä╪»╪«┘ê┘ä', error: null, username: '' });
});

app.post('/admin/login', (req, res, next) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');
    if (!username || !password) return res.status(400).render('admin/login', { pageTitle: '╪¬╪│╪¼┘è┘ä ╪º┘ä╪»╪«┘ê┘ä', error: '╪º╪│┘à ╪º┘ä┘à╪│╪¬╪«╪»┘à ┘ê┘â┘ä┘à╪⌐ ╪º┘ä╪│╪▒ ┘à╪╖┘ä┘ê╪¿╪º┘å.', username });
    const user = db.prepare('SELECT id, username, password_hash FROM users WHERE username = ?').get(username);
    if (!user || !bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).render('admin/login', { pageTitle: '╪¬╪│╪¼┘è┘ä ╪º┘ä╪»╪«┘ê┘ä', error: '╪º╪│┘à ╪º┘ä┘à╪│╪¬╪«╪»┘à ╪ú┘ê ┘â┘ä┘à╪⌐ ╪º┘ä╪│╪▒ ╪║┘è╪▒ ╪╡╪¡┘è╪¡╪⌐.', username });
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
    const statusLabels = { new: '╪¼╪»┘è╪»', confirmed: '┘à╪ñ┘â╪»', delivered: '╪¬┘à ╪º┘ä╪¬┘ê╪╡┘è┘ä', cancelled: '┘à┘ä╪║┘è' };
    const statusLabel = (s) => statusLabels[s] || s;
    const body = renderAdminView('dashboard', { pageTitle: '╪º┘ä╪▒╪ª┘è╪│┘è╪⌐', active: 'dashboard', stats, recentOrders, statusLabel });
    res.render('admin/layout', { pageTitle: '╪º┘ä╪▒╪ª┘è╪│┘è╪⌐', active: 'dashboard', body });
  } catch (err) { next(err); }
});

// ===== ╪Ñ╪»╪º╪▒╪⌐ ╪º┘ä╪ú╪╡┘å╪º┘ü =====
app.get('/admin/products', requireAdmin, (req, res, next) => {
  try {
    const products = db.prepare(`SELECT p.id, p.name, p.price, p.image_path, p.is_visible, c.name AS category_name FROM products p JOIN categories c ON c.id = p.category_id ORDER BY p.id DESC`).all();
    const body = renderAdminView('products', { pageTitle: '╪º┘ä╪ú╪╡┘å╪º┘ü', active: 'products', products });
    res.render('admin/layout', { pageTitle: '╪º┘ä╪ú╪╡┘å╪º┘ü', active: 'products', body });
  } catch (err) { next(err); }
});

app.get('/admin/products/new', requireAdmin, (req, res, next) => {
  try {
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    const brands = db.prepare(`SELECT id, name, is_active FROM brands ORDER BY sort_order ASC, id ASC`).all();
    const body = renderAdminView('product-form', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╡┘å┘ü', active: 'products', mode: 'new', product: {}, categories, brands, form: { is_visible: true }, error: null });
    res.render('admin/layout', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╡┘å┘ü', active: 'products', body });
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
    if (!name) errors.push('╪º┘ä╪º╪│┘à ┘à╪╖┘ä┘ê╪¿.');
    if (!category_id) errors.push('╪º┘ä┘é╪│┘à ┘à╪╖┘ä┘ê╪¿.');
    if (isNaN(price) || price < 0) errors.push('╪º┘ä╪│╪╣╪▒ ╪║┘è╪▒ ╪╡╪¡┘è╪¡.');
    if (brand_id && !db.prepare(`SELECT id FROM brands WHERE id = ?`).get(brand_id)) errors.push('╪º┘ä┘à╪º╪▒┘â╪⌐ ╪║┘è╪▒ ╪╡╪¡┘è╪¡╪⌐.');
    const disc = parseDiscountInput(req.body, price);
    if (!disc.ok) errors.push(disc.error);
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const brands = db.prepare(`SELECT id, name, is_active FROM brands ORDER BY sort_order ASC, id ASC`).all();
      const body = renderAdminView('product-form', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╡┘å┘ü', active: 'products', mode: 'new', product: {}, categories, brands, form: { ...req.body, is_visible: req.body.is_visible === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╡┘å┘ü', active: 'products', body });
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
    const body = renderAdminView('product-form', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╡┘å┘ü', active: 'products', mode: 'edit', product, categories, brands, form: { name: product.name, category_id: product.category_id, brand_id: product.brand_id, price: product.price, discount_type: product.discount_type || '', discount_value: (product.discount_value == null ? '' : product.discount_value), discount_label: product.discount_label || '', description: product.description || '', is_visible: !!product.is_visible }, error: null });
    res.render('admin/layout', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╡┘å┘ü', active: 'products', body });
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
    if (!name) errors.push('╪º┘ä╪º╪│┘à ┘à╪╖┘ä┘ê╪¿.');
    if (!category_id) errors.push('╪º┘ä┘é╪│┘à ┘à╪╖┘ä┘ê╪¿.');
    if (isNaN(price) || price < 0) errors.push('╪º┘ä╪│╪╣╪▒ ╪║┘è╪▒ ╪╡╪¡┘è╪¡.');
    if (brand_id && !db.prepare(`SELECT id FROM brands WHERE id = ?`).get(brand_id)) errors.push('╪º┘ä┘à╪º╪▒┘â╪⌐ ╪║┘è╪▒ ╪╡╪¡┘è╪¡╪⌐.');
    const disc = parseDiscountInput(req.body, price);
    if (!disc.ok) errors.push(disc.error);
    const categories = db.prepare(`SELECT id, name FROM categories WHERE is_active = 1 ORDER BY sort_order`).all();
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const brands = db.prepare(`SELECT id, name, is_active FROM brands ORDER BY sort_order ASC, id ASC`).all();
      const body = renderAdminView('product-form', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╡┘å┘ü', active: 'products', mode: 'edit', product: existing, categories, brands, form: { ...req.body, is_visible: req.body.is_visible === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╡┘å┘ü', active: 'products', body });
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

// ===== ╪Ñ╪»╪º╪▒╪⌐ ╪º┘ä╪ú┘é╪│╪º┘à =====
app.get('/admin/categories', requireAdmin, (req, res, next) => {
  try {
    const categories = db.prepare(`SELECT c.id, c.name, c.slug, c.sort_order, c.is_active, (SELECT COUNT(*) FROM products WHERE category_id = c.id) AS products_count FROM categories c ORDER BY c.sort_order ASC, c.id ASC`).all();
    const body = renderAdminView('categories', { pageTitle: '╪º┘ä╪ú┘é╪│╪º┘à', active: 'categories', categories });
    res.render('admin/layout', { pageTitle: '╪º┘ä╪ú┘é╪│╪º┘à', active: 'categories', body });
  } catch (err) { next(err); }
});

app.get('/admin/categories/new', requireAdmin, (req, res, next) => {
  try {
    const body = renderAdminView('category-form', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ┘é╪│┘à', active: 'categories', mode: 'new', category: {}, form: { sort_order: 0, is_active: true }, error: null });
    res.render('admin/layout', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ┘é╪│┘à', active: 'categories', body });
  } catch (err) { next(err); }
});

app.post('/admin/categories/new', requireAdmin, upload.single('image'), (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('╪º┘ä╪º╪│┘à ┘à╪╖┘ä┘ê╪¿.');
    if (!slug) errors.push('╪º┘ä┘Ç slug ┘à╪╖┘ä┘ê╪¿.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('╪º┘ä┘Ç slug ╪║┘è╪▒ ╪╡╪¡┘è╪¡.');
    if (db.prepare('SELECT id FROM categories WHERE slug = ?').get(slug)) errors.push('┘ç╪░╪º ╪º┘ä┘Ç slug ┘à╪│╪¬╪«╪»┘à.');
    if (errors.length) {
      discardUpload(req);
      const body = renderAdminView('category-form', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ┘é╪│┘à', active: 'categories', mode: 'new', category: {}, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ┘é╪│┘à', active: 'categories', body });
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
    const body = renderAdminView('category-form', { pageTitle: '╪¬╪╣╪»┘è┘ä ┘é╪│┘à', active: 'categories', mode: 'edit', category, form: { name: category.name, slug: category.slug, sort_order: category.sort_order, is_active: !!category.is_active }, error: null });
    res.render('admin/layout', { pageTitle: '╪¬╪╣╪»┘è┘ä ┘é╪│┘à', active: 'categories', body });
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
    if (!name) errors.push('╪º┘ä╪º╪│┘à ┘à╪╖┘ä┘ê╪¿.');
    if (!slug) errors.push('╪º┘ä┘Ç slug ┘à╪╖┘ä┘ê╪¿.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('╪º┘ä┘Ç slug ╪║┘è╪▒ ╪╡╪¡┘è╪¡.');
    if (db.prepare('SELECT id FROM categories WHERE slug = ? AND id != ?').get(slug, id)) errors.push('┘ç╪░╪º ╪º┘ä┘Ç slug ┘à╪│╪¬╪«╪»┘à.');
    if (errors.length) {
      discardUpload(req);
      const body = renderAdminView('category-form', { pageTitle: '╪¬╪╣╪»┘è┘ä ┘é╪│┘à', active: 'categories', mode: 'edit', category: existing, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: '╪¬╪╣╪»┘è┘ä ┘é╪│┘à', active: 'categories', body });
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

// ===== ╪Ñ╪»╪º╪▒╪⌐ ╪º┘ä╪╣┘ä╪º┘à╪º╪¬ ╪º┘ä╪¬╪¼╪º╪▒┘è╪⌐ =====
app.get('/admin/brands', requireAdmin, (req, res, next) => {
  try {
    const brands = db.prepare(
      `SELECT b.id, b.name, b.slug, b.logo_path, b.sort_order, b.is_active,
              (SELECT COUNT(*) FROM products WHERE brand_id = b.id) AS products_count
       FROM brands b ORDER BY b.sort_order ASC, b.id ASC`
    ).all();
    const body = renderAdminView('brands', { pageTitle: '╪º┘ä╪╣┘ä╪º┘à╪º╪¬ ╪º┘ä╪¬╪¼╪º╪▒┘è╪⌐', active: 'brands', brands });
    res.render('admin/layout', { pageTitle: '╪º┘ä╪╣┘ä╪º┘à╪º╪¬ ╪º┘ä╪¬╪¼╪º╪▒┘è╪⌐', active: 'brands', body });
  } catch (err) { next(err); }
});

app.get('/admin/brands/new', requireAdmin, (req, res, next) => {
  try {
    const body = renderAdminView('brand-form', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╣┘ä╪º┘à╪⌐', active: 'brands', mode: 'new', brand: {}, form: { sort_order: 0, is_active: true }, error: null });
    res.render('admin/layout', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╣┘ä╪º┘à╪⌐', active: 'brands', body });
  } catch (err) { next(err); }
});

app.post('/admin/brands/new', requireAdmin, upload.single('logo'), (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    const slug = String(req.body.slug || '').trim().toLowerCase();
    const sort_order = parseInt(req.body.sort_order, 10) || 0;
    const is_active = req.body.is_active === '1' ? 1 : 0;
    const errors = [];
    if (!name) errors.push('╪º┘ä╪º╪│┘à ┘à╪╖┘ä┘ê╪¿.');
    if (!slug) errors.push('╪º┘ä┘Ç slug ┘à╪╖┘ä┘ê╪¿.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('╪º┘ä┘Ç slug ╪║┘è╪▒ ╪╡╪¡┘è╪¡.');
    if (db.prepare('SELECT id FROM brands WHERE slug = ?').get(slug)) errors.push('┘ç╪░╪º ╪º┘ä┘Ç slug ┘à╪│╪¬╪«╪»┘à.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('brand-form', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╣┘ä╪º┘à╪⌐', active: 'brands', mode: 'new', brand: {}, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╣┘ä╪º┘à╪⌐', active: 'brands', body });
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
    const body = renderAdminView('brand-form', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╣┘ä╪º┘à╪⌐', active: 'brands', mode: 'edit', brand, form: { name: brand.name, slug: brand.slug, sort_order: brand.sort_order, is_active: !!brand.is_active }, error: null });
    res.render('admin/layout', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╣┘ä╪º┘à╪⌐', active: 'brands', body });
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
    if (!name) errors.push('╪º┘ä╪º╪│┘à ┘à╪╖┘ä┘ê╪¿.');
    if (!slug) errors.push('╪º┘ä┘Ç slug ┘à╪╖┘ä┘ê╪¿.');
    else if (!/^[a-z0-9-]+$/.test(slug)) errors.push('╪º┘ä┘Ç slug ╪║┘è╪▒ ╪╡╪¡┘è╪¡.');
    if (db.prepare('SELECT id FROM brands WHERE slug = ? AND id != ?').get(slug, id)) errors.push('┘ç╪░╪º ╪º┘ä┘Ç slug ┘à╪│╪¬╪«╪»┘à.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('brand-form', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╣┘ä╪º┘à╪⌐', active: 'brands', mode: 'edit', brand: existing, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╣┘ä╪º┘à╪⌐', active: 'brands', body });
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

// ===== ╪Ñ╪»╪º╪▒╪⌐ ╪º┘ä╪╣╪▒┘ê╪╢ =====
app.get('/admin/offers', requireAdmin, (req, res, next) => {
  try {
    const offers = db.prepare(`SELECT id, title, caption, description, image_path, link_url, sort_order, is_active FROM offers ORDER BY sort_order ASC, id DESC`).all();
    const body = renderAdminView('offers', { pageTitle: '╪º┘ä╪╣╪▒┘ê╪╢', active: 'offers', offers });
    res.render('admin/layout', { pageTitle: '╪º┘ä╪╣╪▒┘ê╪╢', active: 'offers', body });
  } catch (err) { next(err); }
});

app.get('/admin/offers/new', requireAdmin, (req, res, next) => {
  try {
    const body = renderAdminView('offer-form', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╣╪▒╪╢', active: 'offers', mode: 'new', offer: {}, form: { sort_order: 0, is_active: true }, error: null });
    res.render('admin/layout', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╣╪▒╪╢', active: 'offers', body });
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
    if (!title) errors.push('╪º┘ä╪╣┘å┘ê╪º┘å ┘à╪╖┘ä┘ê╪¿.');
    if (!req.file) errors.push('╪º┘ä╪╡┘ê╪▒╪⌐ ┘à╪╖┘ä┘ê╪¿╪⌐.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('offer-form', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╣╪▒╪╢', active: 'offers', mode: 'new', offer: {}, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: '╪Ñ╪╢╪º┘ü╪⌐ ╪╣╪▒╪╢', active: 'offers', body });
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
    const body = renderAdminView('offer-form', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╣╪▒╪╢', active: 'offers', mode: 'edit', offer, form: { title: offer.title, caption: offer.caption || '', description: offer.description || '', link_url: offer.link_url || '', sort_order: offer.sort_order, is_active: !!offer.is_active }, error: null });
    res.render('admin/layout', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╣╪▒╪╢', active: 'offers', body });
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
    if (!title) errors.push('╪º┘ä╪╣┘å┘ê╪º┘å ┘à╪╖┘ä┘ê╪¿.');
    if (errors.length) {
      if (req.file) fs.unlinkSync(path.join(uploadDir, req.file.filename));
      const body = renderAdminView('offer-form', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╣╪▒╪╢', active: 'offers', mode: 'edit', offer: existing, form: { ...req.body, is_active: req.body.is_active === '1' }, error: errors.join(' ') });
      return res.status(400).render('admin/layout', { pageTitle: '╪¬╪╣╪»┘è┘ä ╪╣╪▒╪╢', active: 'offers', body });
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

// ===== ╪Ñ╪»╪º╪▒╪⌐ ┘à╪¡╪¬┘ê┘ë ╪º┘ä╪╣╪▒╪╢ =====
app.get('/admin/offers/:id/content', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/offers');
    const offer = db.prepare(`SELECT * FROM offers WHERE id = ?`).get(id);
    if (!offer) return res.redirect('/admin/offers');
    const groups = db.prepare(`SELECT g.id, g.name, g.slug, g.sort_order, (SELECT COUNT(*) FROM offer_group_products WHERE group_id = g.id) AS products_count FROM offer_groups g WHERE g.offer_id = ? ORDER BY g.sort_order ASC, g.id ASC`).all(id);
    const directProducts = db.prepare(`SELECT p.id, p.name, p.price FROM offer_products op JOIN products p ON p.id = op.product_id WHERE op.offer_id = ? ORDER BY p.id DESC`).all(id);
    const allProducts = db.prepare(`SELECT id, name, price FROM products WHERE is_visible = 1 ORDER BY name ASC`).all();
    const body = renderAdminView('offer-content', { pageTitle: '┘à╪¡╪¬┘ê┘ë ╪º┘ä╪╣╪▒╪╢', active: 'offers', offer, groups, directProducts, allProducts });
    res.render('admin/layout', { pageTitle: '┘à╪¡╪¬┘ê┘ë ╪º┘ä╪╣╪▒╪╢', active: 'offers', body });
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
    const body = renderAdminView('offer-group-products', { pageTitle: '╪ú╪╡┘å╪º┘ü ┘à╪¼┘à┘ê╪╣╪⌐', active: 'offers', offer, group, products, availableProducts });
    res.render('admin/layout', { pageTitle: '╪ú╪╡┘å╪º┘ü ┘à╪¼┘à┘ê╪╣╪⌐', active: 'offers', body });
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

// ===== ╪Ñ╪»╪º╪▒╪⌐ ╪º┘ä╪╖┘ä╪¿╪º╪¬ =====
const statusLabels = { new: '╪¼╪»┘è╪»', confirmed: '┘à╪ñ┘â╪»', delivered: '╪¬┘à ╪º┘ä╪¬┘ê╪╡┘è┘ä', cancelled: '┘à┘ä╪║┘è' };
const statusLabel = (s) => statusLabels[s] || s;

app.get('/admin/orders', requireAdmin, (req, res, next) => {
  try {
    const orders = db.prepare(`SELECT id, order_number, customer_name, phone, total_amount, status, created_at FROM orders ORDER BY id DESC`).all();
    const body = renderAdminView('orders', { pageTitle: '╪º┘ä╪╖┘ä╪¿╪º╪¬', active: 'orders', orders, statusLabel });
    res.render('admin/layout', { pageTitle: '╪º┘ä╪╖┘ä╪¿╪º╪¬', active: 'orders', body });
  } catch (err) { next(err); }
});

app.get('/admin/orders/:id', requireAdmin, (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.redirect('/admin/orders');
    const order = db.prepare(`SELECT id, order_number, customer_name, address, phone, phone_alt, total_amount, status, created_at FROM orders WHERE id = ?`).get(id);
    if (!order) return res.redirect('/admin/orders');
    const items = db.prepare(`SELECT product_name, unit_price, quantity, line_total FROM order_items WHERE order_id = ?`).all(id);
    const body = renderAdminView('order-detail', { pageTitle: '╪╖┘ä╪¿ ' + order.order_number, active: 'orders', order, items, statusLabel });
    res.render('admin/layout', { pageTitle: '╪╖┘ä╪¿ ' + order.order_number, active: 'orders', body });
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

// ===== ╪▒╪¿╪╖ ╪º┘ä╪ú╪╡┘å╪º┘ü ╪¿╪º┘ä┘à╪º╪▒┘â╪º╪¬ (╪ú╪»┘à┘å) =====
app.get('/admin/assign-brands', requireAdmin, (req, res, next) => {
  try {
    const products = db.prepare(`SELECT p.id, p.name, p.brand_id, c.name AS category_name FROM products p JOIN categories c ON c.id = p.category_id ORDER BY c.sort_order ASC, c.id ASC, p.id DESC`).all();
    const brands = db.prepare(`SELECT id, name FROM brands ORDER BY sort_order ASC, id ASC`).all();
    const saved = req.query.saved === '1';
    const body = renderAdminView('brand-assign', { pageTitle: '╪▒╪¿╪╖ ╪º┘ä╪ú╪╡┘å╪º┘ü ╪¿╪º┘ä┘à╪º╪▒┘â╪º╪¬', active: 'products', products, brands, saved });
    res.render('admin/layout', { pageTitle: '╪▒╪¿╪╖ ╪º┘ä╪ú╪╡┘å╪º┘ü ╪¿╪º┘ä┘à╪º╪▒┘â╪º╪¬', active: 'products', body });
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
  res.status(404).render('404', { pageTitle: '╪º┘ä╪╡┘ü╪¡╪⌐ ╪║┘è╪▒ ┘à┘ê╪¼┘ê╪»╪⌐' });
});

app.use((err, req, res, next) => {
  console.error('Γ¥î ╪«╪╖╪ú ┘ü┘è ╪º┘ä╪│┘è╪▒┘ü╪▒:', err);
  res.status(500).send('╪¡╪»╪½ ╪«╪╖╪ú ┘ü┘è ╪º┘ä╪│┘è╪▒┘ü╪▒');
});

app.listen(PORT, () => {
  console.log(`Γ£à ╪º┘ä╪│┘è╪▒┘ü╪▒ ╪┤╪║╪º┘ä ╪╣┘ä┘ë: http://localhost:${PORT}`);
});
