/* public/js/home.js
   وظيفتان فقط في هذه المرحلة:
   1) فتح وإغلاق قائمة الموبايل.
   2) عرض بطاقات مؤقتة واضحة (غير حقيقية) لتجربة التصميم.
   سيتم استبدال البطاقات المؤقتة ببيانات قاعدة البيانات في الخطوات القادمة. */

(function () {
  var menuBtn = document.getElementById('menuBtn');
  var nav = document.getElementById('mainNav');

  if (menuBtn && nav) {
    menuBtn.addEventListener('click', function () {
      var open = nav.classList.toggle('open');
      menuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  function makeCard(isOffer) {
    var card = document.createElement('article');
    card.className = 'card';

    var img = document.createElement('div');
    img.className = 'card-img';
    img.textContent = 'صورة المنتج';
    if (isOffer) {
      var tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = 'عرض';
      img.appendChild(tag);
    }

    var body = document.createElement('div');
    body.className = 'card-body';

    var brand = document.createElement('span');
    brand.className = 'card-brand';
    brand.textContent = 'العلامة التجارية';

    var name = document.createElement('span');
    name.className = 'card-name';
    name.textContent = 'اسم المنتج (مؤقت)';

    var price = document.createElement('div');
    price.className = 'card-price';
    var now = document.createElement('strong');
    now.textContent = '--- ج.م';
    price.appendChild(now);
    if (isOffer) {
      var old = document.createElement('s');
      old.textContent = '--- ج.م';
      price.appendChild(old);
    }

    body.appendChild(brand);
    body.appendChild(name);
    body.appendChild(price);
    card.appendChild(img);
    card.appendChild(body);
    return card;
  }

  var grids = document.querySelectorAll('[data-products]');
  for (var i = 0; i < grids.length; i++) {
    var count = parseInt(grids[i].getAttribute('data-products'), 10) || 4;
    var isOffer = grids[i].getAttribute('data-offer') === 'true';
    for (var j = 0; j < count; j++) {
      grids[i].appendChild(makeCard(isOffer));
    }
  }

  var catGrid = document.getElementById('catGrid');
  if (catGrid) {
    for (var k = 1; k <= 6; k++) {
      var a = document.createElement('a');
      a.className = 'cat';
      a.href = 'categories.html';
      a.textContent = 'قسم ' + k + ' (مؤقت)';
      catGrid.appendChild(a);
    }
  }
})();