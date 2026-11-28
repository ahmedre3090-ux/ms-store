/* public/js/main.js */

(function () {
  // ===== قائمة الموبايل =====
  var menuBtn = document.getElementById('menuBtn');
  var nav = document.getElementById('mainNav');
  if (menuBtn && nav) {
    menuBtn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    nav.querySelectorAll('a').forEach(function (a) {
      a.addEventListener('click', function () {
        if (nav.classList.contains('open')) {
          nav.classList.remove('open');
          menuBtn.setAttribute('aria-expanded', 'false');
        }
      });
    });
  }

  // ===== السلة =====
  function updateCartBadge(count) {
    var badge = document.getElementById('cartCount');
    if (!badge) return;
    badge.textContent = count;
    badge.style.display = count > 0 ? 'inline-block' : 'none';
  }

  function postJSON(url, data) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }).then(function (r) { return r.json(); });
  }

  function showToast(msg) {
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('show'); }, 10);
    setTimeout(function () {
      t.classList.remove('show');
      setTimeout(function () { t.remove(); }, 300);
    }, 1800);
  }

  // إضافة للسلة (أزرار js-add-to-cart)
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('.js-add-to-cart');
    if (!btn) return;
    e.preventDefault();
    var productId = btn.getAttribute('data-product-id');
    btn.disabled = true;
    postJSON('/cart/add', { product_id: productId, quantity: 1 })
      .then(function (res) {
        if (res.ok) {
          updateCartBadge(res.cartCount);
          showToast('تمت الإضافة إلى السلة');
        } else {
          showToast('حدث خطأ، حاول تاني');
        }
      })
      .catch(function () { showToast('تعذر الاتصال، حاول تاني'); })
      .finally(function () { btn.disabled = false; });
  });

  // صفحة السلة: تعديل الكمية
  document.addEventListener('click', function (e) {
    var dec = e.target.closest('.js-qty-dec');
    var inc = e.target.closest('.js-qty-inc');
    var rm = e.target.closest('.js-remove');
    if (!dec && !inc && !rm) return;

    var productId, input, newQty, url;
    if (dec || inc) {
      input = e.target.closest('.cart-item').querySelector('.js-qty-input');
      productId = input.getAttribute('data-product-id');
      var current = parseInt(input.value, 10) || 1;
      newQty = dec ? current - 1 : current + 1;
      if (newQty < 1) newQty = 1;
      if (newQty > 99) newQty = 99;
      input.value = newQty;
      url = '/cart/update';
      postJSON(url, { product_id: productId, quantity: newQty }).then(function (res) {
        if (res.ok) {
          updateCartBadge(res.cartCount);
          location.reload();
        }
      });
    } else if (rm) {
      productId = rm.getAttribute('data-product-id');
      postJSON('/cart/remove', { product_id: productId }).then(function (res) {
        if (res.ok) {
          updateCartBadge(res.cartCount);
          location.reload();
        }
      });
    }
  });

  // صفحة السلة: تعديل مباشر في input
  document.addEventListener('change', function (e) {
    if (!e.target.classList.contains('js-qty-input')) return;
    var input = e.target;
    var productId = input.getAttribute('data-product-id');
    var qty = parseInt(input.value, 10) || 1;
    if (qty < 1) qty = 1;
    if (qty > 99) qty = 99;
    input.value = qty;
    postJSON('/cart/update', { product_id: productId, quantity: qty }).then(function (res) {
      if (res.ok) {
        updateCartBadge(res.cartCount);
        location.reload();
      }
    });
  });

  // صفحة إتمام الطلب: تعطيل الزر عند الإرسال (حماية من التكرار)
  var checkoutForm = document.getElementById('checkoutForm');
  if (checkoutForm) {
    checkoutForm.addEventListener('submit', function () {
      var btn = document.getElementById('confirmBtn');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'جاري تأكيد الطلب...';
      }
    });
  }

  // صفحة نجاح: تحويل تلقائي لواتساب
  var waAuto = document.querySelector('[data-wa-auto]');
  if (waAuto) {
    var url = waAuto.getAttribute('data-wa-auto');
    window.location.href = url;
  }
})();// ===== Accordion المجموعات في صفحة العرض =====
(function () {
  var toggles = document.querySelectorAll('.group-toggle');
  toggles.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var expanded = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', expanded ? 'false' : 'true');
      var panel = btn.nextElementSibling;
      if (panel) panel.style.display = expanded ? 'none' : 'block';
    });
  });
})();