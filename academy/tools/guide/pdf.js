// PDF-версии инструкций: титульная страница + по странице на шаг (экран сайта, заголовок, пояснение).
//   node tools/guide/pdf.js            → guide/*.pdf для всех трёх инструкций
// Нужны: playwright (Chromium), шрифт Inter (/usr/share/fonts/opentype/inter).
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
const DECKS = [
  ['slides.json', 'guide/', 'vivaacademy-instrukciya.pdf', 'Инструкция для фармацевтов и провизоров', 'Как учиться на сайте: вход, курсы и тесты, сертификаты, витрины брендов, афиша и Telegram-бот, рейтинги и личный кабинет.'],
  ['slides-head.json', 'guide/head/', 'vivaacademy-zaveduyushchim.pdf', 'Инструкция для заведующих', '«Моя аптека»: результаты обучения фармацевтов и провизоров вашей аптеки, отчёты и выгрузка в Excel.'],
  ['slides-admin.json', 'guide/admin/', 'vivaacademy-rukovoditelyu.pdf', 'Инструкция для руководства', 'Кабинет руководителя: сотрудники и аптеки, заведующие, мероприятия, материалы, Telegram-бот, рейтинги и отчёты.'],
];
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const url = (p) => 'file://' + p;
const F = '/usr/share/fonts/opentype/inter/';
const css = `
@font-face { font-family: Inter; font-weight: 400; src: url('${url(F + 'Inter-Regular.otf')}'); }
@font-face { font-family: Inter; font-weight: 600; src: url('${url(F + 'Inter-SemiBold.otf')}'); }
@font-face { font-family: Inter; font-weight: 800; src: url('${url(F + 'Inter-ExtraBold.otf')}'); }
@page { size: A4 landscape; margin: 0; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Inter, sans-serif; color: #10263a; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { width: 297mm; height: 210mm; page-break-after: always; position: relative; overflow: hidden; }
.page:last-child { page-break-after: auto; }
.cover { background: linear-gradient(160deg, #0e2436 0%, #17435a 100%); color: #fff; padding: 26mm 24mm; display: flex; flex-direction: column; }
.cover .logo { background: #fff; border-radius: 14px; padding: 10px 16px; width: max-content; }
.cover .logo img { height: 46px; display: block; }
.cover .kicker { margin-top: 18mm; color: #8fd1ab; font-weight: 600; letter-spacing: .14em; font-size: 13pt; }
.cover h1 { font-size: 36pt; font-weight: 800; line-height: 1.12; margin: 6mm 0 6mm; max-width: 210mm; }
.cover p { font-size: 15pt; line-height: 1.5; color: #d9e6ee; max-width: 200mm; margin: 0; }
.cover .toc { margin-top: auto; padding-top: 10mm; columns: 2; column-gap: 14mm; font-size: 10.5pt; color: #c6d7e2; line-height: 1.65; }
.cover .toc b { color: #8fd1ab; font-weight: 600; display: inline-block; width: 7mm; }
.step { padding: 12mm 12mm 16mm; display: grid; grid-template-columns: 1fr 70mm; gap: 9mm; align-items: center; background: #f4f7f9; }
.shot { border-radius: 10px; overflow: hidden; box-shadow: 0 4px 18px rgba(14,36,54,.18); background: #fff; }
.shot img { display: block; width: 100%; }
.side { display: flex; flex-direction: column; }
.num { color: #23874f; font-weight: 600; font-size: 11pt; letter-spacing: .08em; }
.side h2 { font-size: 20pt; font-weight: 800; line-height: 1.2; margin: 3mm 0 5mm; color: #0e2436; }
.side p { font-size: 12.5pt; line-height: 1.55; margin: 0; }
.bar { height: 4px; background: #dfe7ec; border-radius: 2px; margin-top: 4mm; }
.bar i { display: block; height: 100%; background: #23874f; border-radius: 2px; }
.foot { position: absolute; left: 12mm; right: 12mm; bottom: 7mm; font-size: 9pt; color: #6b8292; display: flex; justify-content: space-between; }
`;
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  const logo = url(path.join(ROOT, 'img/logo-vivafarm.svg'));
  for (const [js, dir, out, title, lead] of DECKS) {
    const S = JSON.parse(fs.readFileSync(path.join(__dirname, js), 'utf8'));
    const toc = S.map((s, i) => `<div><b>${i + 1}</b>${esc(s.t)}</div>`).join('');
    const pages = S.map((s, i) => `<section class="page step">
      <div class="shot"><img src="${url(path.join(ROOT, dir, `s${String(i + 1).padStart(2, '0')}.jpg`))}"></div>
      <div class="side"><div class="num">ШАГ ${i + 1} ИЗ ${S.length}</div><div class="bar"><i style="width:${((i + 1) / S.length) * 100}%"></i></div>
        <h2>${esc(s.t)}</h2><p>${esc(s.x)}</p>
        </div><div class="foot"><span>ВИВААКАДЕМИЯ · vivaacademy.md</span><span>${esc(title)} · стр. ${i + 2}</span></div></section>`).join('');
    const html = path.join(require('os').tmpdir(), 'guide-pdf.html');
    fs.writeFileSync(html, `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>
      <section class="page cover"><div class="logo"><img src="${logo}"></div><div class="kicker">ВИВААКАДЕМИЯ · VIVAACADEMY.MD</div>
        <h1>${esc(title)}</h1><p>${esc(lead)}</p><div class="toc">${toc}</div></section>${pages}</body></html>`);
    await p.goto(url(html), { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.pdf({ path: path.join(ROOT, dir, out), format: 'A4', landscape: true, printBackground: true, preferCSSPageSize: true });
    console.log(out, S.length + 1, 'стр.');
  }
  await b.close();
})();
