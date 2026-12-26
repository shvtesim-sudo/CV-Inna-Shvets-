// Новогоднее оформление: снег и гирлянда на всём сайте и Дед Мороз, который выглядывает в «Личном кабинете».
// Работает сам с 15 декабря по 15 января; на следующий год ничего менять не нужно.
// Не запускается, если в системе включено «Уменьшить движение» (prefers-reduced-motion).
(function () {
  const d = new Date(), m = d.getMonth(), day = d.getDate();
  const season = (m === 11 && day >= 15) || (m === 0 && day <= 15);
  const calm = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.Winter = { peek() {} };
  if (!season || calm) return;

  /* ── Снег: один canvas поверх страницы, клики проходят насквозь ── */
  function snow() {
    const c = document.createElement('canvas');
    c.className = 'winter-snow';
    c.setAttribute('aria-hidden', 'true');
    document.body.appendChild(c);
    const x = c.getContext('2d');
    let W, H, flakes = [];
    const N = innerWidth < 700 ? 40 : 90;
    const size = () => {
      const dpr = window.devicePixelRatio || 1;
      W = innerWidth; H = innerHeight;
      c.width = W * dpr; c.height = H * dpr; x.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const flake = (top) => ({ x: Math.random() * W, y: top ? -8 : Math.random() * H, r: 1 + Math.random() * 2.6,
      s: 0.35 + Math.random() * 0.9, w: Math.random() * 6.3, a: 0.45 + Math.random() * 0.5 });
    size(); addEventListener('resize', size);
    for (let i = 0; i < N; i++) flakes.push(flake(false));
    const tick = () => {
      if (!document.hidden) {
        x.clearRect(0, 0, W, H);
        const dark = document.documentElement.dataset.theme === 'dark';
        for (let i = 0; i < flakes.length; i++) {
          let f = flakes[i];
          f.y += f.s; f.w += 0.01; f.x += Math.sin(f.w) * 0.45;
          if (f.y > H + 4) f = flakes[i] = flake(true);
          x.beginPath(); x.arc(f.x, f.y, f.r, 0, 6.2832);
          x.fillStyle = dark ? `rgba(255,255,255,${f.a})` : `rgba(170,205,235,${f.a})`;
          x.fill();
        }
      }
      requestAnimationFrame(tick);
    };
    tick();
  }

  /* ── Гирлянда: провисающий провод с мигающими лампочками вдоль верхнего края экрана ── */
  function garland() {
    const el = document.createElement('div');
    el.className = 'winter-garland';
    el.setAttribute('aria-hidden', 'true');
    document.body.appendChild(el);
    const STEP = 46, COLORS = ['r', 'y', 'g', 'b'];
    const draw = () => {
      const n = Math.ceil(innerWidth / STEP) + 1, w = n * STEP;
      let wire = '', bulbs = '';
      for (let i = 0; i < n; i++) {
        const x = i * STEP, cx = x + STEP / 2, cy = 9, c = COLORS[i % 4];
        wire += `${i ? '' : 'M0 2'} Q${cx} 16 ${x + STEP} 2 `;
        bulbs += `<g class="winter-bulb winter-bulb--${c}" style="animation-delay:${(i % 4) * 0.45}s"><rect x="${cx - 2.5}" y="${cy - 1}" width="5" height="4" rx="1" fill="#4b5563"/><ellipse cx="${cx}" cy="${cy + 8}" rx="4" ry="5.5"/></g>`;
      }
      el.innerHTML = `<svg width="${w}" height="26" viewBox="0 0 ${w} 26"><path d="${wire}" fill="none" stroke="#2f4f3a" stroke-width="2"/>${bulbs}</svg>`;
    };
    draw();
    let t = 0;
    addEventListener('resize', () => { clearTimeout(t); t = setTimeout(draw, 150); });
  }

  /* ── Дед Мороз: выглядывает из-за правого края экрана ── */
  const SANTA = `<svg viewBox="0 0 150 170" width="150" height="170" aria-hidden="true">
    <path d="M28 70 Q30 18 82 14 Q118 12 128 44 L136 70 Z" fill="#c62828"/>
    <path d="M82 14 Q112 4 132 26 Q140 36 134 46" fill="none" stroke="#c62828" stroke-width="14" stroke-linecap="round"/>
    <circle cx="134" cy="50" r="11" fill="#fff"/>
    <rect x="22" y="62" width="118" height="20" rx="10" fill="#fff"/>
    <circle cx="80" cy="96" r="34" fill="#f6cfb4"/>
    <circle cx="64" cy="92" r="4" fill="#2b2b2b"/><circle cx="96" cy="92" r="4" fill="#2b2b2b"/>
    <path d="M56 84 q8 -6 16 0 M88 84 q8 -6 16 0" stroke="#fff" stroke-width="5" stroke-linecap="round" fill="none"/>
    <circle cx="56" cy="104" r="7" fill="#f3a7a0" opacity=".7"/><circle cx="104" cy="104" r="7" fill="#f3a7a0" opacity=".7"/>
    <circle cx="80" cy="103" r="7" fill="#e89b88"/>
    <path d="M40 104 Q42 160 80 168 Q118 160 120 104 Q108 118 80 116 Q52 118 40 104 Z" fill="#fff"/>
    <path d="M62 114 Q70 108 80 113 Q90 108 98 114 Q90 120 80 117 Q70 120 62 114 Z" fill="#f1f1f1" stroke="#ddd"/>
    <ellipse cx="80" cy="124" rx="7" ry="5" fill="#b23b3b"/>
    <g class="winter-santa__hand"><circle cx="20" cy="128" r="12" fill="#c62828"/><rect x="8" y="132" width="24" height="7" rx="3.5" fill="#fff"/><circle cx="20" cy="118" r="9" fill="#f6cfb4"/></g>
  </svg>`;
  const PHRASES = () => {
    const ny = m === 0;
    return [
      ny ? 'Хо-хо-хо! С Новым годом!' : 'Хо-хо-хо! С наступающим Новым годом!',
      'Хо-хо-хо! Подарки любят тех, кто сдаёт тесты 🎁',
      'Хо-хо-хо! Загляни в новые курсы — я проверю! ❄️',
      'Хо-хо-хо! Спасибо за работу в этом году! 🎄'
    ];
  };
  let el = null, hideT = 0, last = 0;
  function hide() {
    if (!el) return;
    el.classList.remove('is-in');
    clearTimeout(hideT);
  }
  function peek() {
    const now = Date.now();
    if (now - last < 20000) return; // не чаще раза в 20 секунд
    last = now;
    if (!el) {
      el = document.createElement('div');
      el.className = 'winter-santa';
      el.innerHTML = `<div class="winter-santa__say" role="status"></div><button class="winter-santa__pic" type="button" aria-label="Дед Мороз — нажмите, чтобы скрыть">${SANTA}</button>`;
      document.body.appendChild(el);
      el.querySelector('.winter-santa__pic').addEventListener('click', hide);
    }
    const list = PHRASES();
    el.querySelector('.winter-santa__say').textContent = list[Math.floor(Math.random() * list.length)];
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('is-in')));
    clearTimeout(hideT);
    hideT = setTimeout(hide, 6500);
  }
  window.Winter = { peek, hide };
  const start = () => { snow(); garland(); };
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
