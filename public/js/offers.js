// offers.js — شريط العروض في الصفحة الرئيسية
// سحب بالإصبع أو الماوس، نقاط تنقل، وتحريك تلقائي بطيء يقف عند اللمس أو مرور الماوس.
(function () {
  var root = document.querySelector('[data-offers]');
  if (!root) return;
  var track = root.querySelector('.ofr-track');
  var dotsBox = root.querySelector('.ofr-dots');
  if (!track || !dotsBox) return;
  var slides = Array.prototype.slice.call(track.querySelectorAll('.ofr-slide'));
  if (slides.length < 2) return;

  var reduceMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var dots = [];
  var active = 0;
  var timer = null;
  var ticking = false;

  function isRtl() { return window.getComputedStyle(track).direction === 'rtl'; }
  function edge(el) {
    var r = el.getBoundingClientRect();
    return isRtl() ? r.right : r.left;
  }
  function fits() { return track.scrollWidth <= track.clientWidth + 2; }
  function atEnd() { return Math.abs(track.scrollLeft) + track.clientWidth >= track.scrollWidth - 2; }

  function setActive(i) {
    active = i;
    dots.forEach(function (d, k) {
      d.classList.toggle('is-active', k === i);
      d.setAttribute('aria-current', k === i ? 'true' : 'false');
    });
  }
  function update() {
    var te = edge(track), best = 0, bestD = Infinity;
    slides.forEach(function (s, i) {
      var d = Math.abs(edge(s) - te);
      if (d < bestD) { bestD = d; best = i; }
    });
    setActive(best);
  }
  function goTo(i) {
    i = Math.max(0, Math.min(slides.length - 1, i));
    track.scrollBy({ left: edge(slides[i]) - edge(track), behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  slides.forEach(function (s, i) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'ofr-dot';
    b.setAttribute('aria-label', 'العرض رقم ' + (i + 1));
    b.addEventListener('click', function () { stop(); goTo(i); });
    dotsBox.appendChild(b);
    dots.push(b);
  });

  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  function play() {
    stop();
    if (reduceMotion || fits()) return;
    timer = setInterval(function () {
      if (atEnd()) goTo(0); else goTo(active + 1);
    }, 6000);
  }
  function layout() {
    dotsBox.hidden = fits();
    update();
    play();
  }

  track.addEventListener('scroll', function () {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(function () { ticking = false; update(); });
  }, { passive: true });

  root.addEventListener('mouseenter', stop);
  root.addEventListener('mouseleave', play);
  root.addEventListener('focusin', stop);
  root.addEventListener('touchstart', stop, { passive: true });
  window.addEventListener('resize', layout);

  // سحب بالماوس على الكمبيوتر
  var down = false, moved = false, startX = 0, startLeft = 0;
  track.addEventListener('mousedown', function (e) {
    down = true; moved = false; startX = e.pageX; startLeft = track.scrollLeft;
    track.classList.add('dragging');
  });
  window.addEventListener('mouseup', function () {
    if (!down) return;
    down = false;
    track.classList.remove('dragging');
    if (moved) window.setTimeout(update, 50);
  });
  window.addEventListener('mousemove', function (e) {
    if (!down) return;
    var dx = e.pageX - startX;
    if (Math.abs(dx) > 4) moved = true;
    track.scrollLeft = startLeft - dx;
  });
  track.addEventListener('click', function (e) {
    if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; }
  }, true);

  layout();
})();
