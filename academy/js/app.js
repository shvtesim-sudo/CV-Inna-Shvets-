(function () {
  'use strict';

  const COURSES = window.COURSES;
  // Курсы для заведующих живут во вкладке «Информация для заведующих» и не входят в общий каталог и прогресс
  const ALL_COURSES = COURSES.slice();
  const HEAD_COURSES = ALL_COURSES.filter((c) => c.heads);
  // Курсы для консультантов — во вкладке «Для консультантов»
  const CONS_COURSES = ALL_COURSES.filter((c) => c.cons);
  // Курсы стажировки новых фармацевтов — во вкладке «Для новых фармацевтов»
  const NEWB_COURSES = ALL_COURSES.filter((c) => c.newb);
  for (let i = COURSES.length - 1; i >= 0; i--) if (COURSES[i].heads || COURSES[i].cons || COURSES[i].newb) COURSES.splice(i, 1);
  // Консультантам — без курсов о лекарствах: дерматокосметика, ортопедия и реабилитация,
  // гигиена полости рта, сервис, этика и продажи (нормативная база открыта всем)
  const CONS_CATS = ['beauty', 'ortho', 'oral', 'corporate', 'service'];
  // + оптика (ВиваОптика): очки для чтения и линзы Essilor/Stellest — обязательно для консультантов
  const CONS_EXTRA = ['hair_length', 'retinol', 'hair_consultation', 'solution_selling_vivafarm', 'reading_glasses', 'essilor_stellest'];
  const consOk = (c) => CONS_CATS.includes(c.category) || CONS_EXTRA.includes(c.id);
  const consMatOk = (m) => !m.category || CONS_CATS.includes(m.category) || m.category === 'consult' || m.id === 's-ochki-pamyatka';
  const FULL_COURSES = COURSES.slice();
  let catalogCons = null;
  // Каталог под роль вошедшего: вызывается в начале каждой отрисовки страницы
  function applyRoleCatalog() {
    const cons = isConsultant();
    if (catalogCons === cons) return;
    catalogCons = cons;
    COURSES.splice(0, COURSES.length, ...(cons ? FULL_COURSES.filter(consOk) : FULL_COURSES));
  }
  const CATEGORIES = window.CATEGORIES;
  const STORE_KEY = 'viva-academy-v1';
  const API = 'api/index.php';
  const app = document.getElementById('app');
  const modal = document.getElementById('modal');

  /* ───────────── Данные: сервер (личные кабинеты) или демо-режим ─────────────
     Если рядом с сайтом работает api/ (PHP + MySQL), прогресс хранится на сервере.
     Иначе сайт работает в демо-режиме и хранит прогресс в браузере. */

  let mode = 'local';
  let csrf = '';
  let passScore = 0.8;
  let selfRegister = false;
  let user = null;
  let bootError = '';
  let siteStats = null;
  let state = { lessons: {}, quiz: {} };

  async function call(action, body, method) {
    const res = await fetch(`${API}?action=${action}`, {
      method: method || (body ? 'POST' : 'GET'),
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } : {},
      body: body ? JSON.stringify(body) : undefined
    });
    let data = null;
    try { data = await res.json(); } catch (e) { /* не JSON */ }
    if (!res.ok || !data) {
      const err = new Error((data && data.message) || 'Сервер недоступен. Попробуйте позже.');
      err.status = res.status;
      err.code = data && data.error;
      throw err;
    }
    return data;
  }

  function applyProgress(p) {
    if (p) state = { lessons: p.lessons || {}, quiz: p.quiz || {}, external: p.external || [] };
  }

  // Если на сервере уже новая версия, а браузер показал сохранённую старую —
  // обновляем страницу один раз, минуя кэш
  async function reloadIfOutdated(serverVersion) {
    const mine = window.APP_VERSION || '';
    if (!serverVersion || mine.indexOf('__') === 0 || serverVersion === mine) return false;
    let tried = '';
    try { tried = sessionStorage.getItem('viva-reloaded-for') || ''; } catch (e) { /* ignore */ }
    if (tried === serverVersion) return false;
    try { sessionStorage.setItem('viva-reloaded-for', serverVersion); } catch (e) { return false; }
    try { await fetch(location.pathname, { cache: 'reload' }); } catch (e) { /* всё равно перезагружаем */ }
    location.reload();
    return true;
  }

  // Сводные цифры для главной приходят только вошедшим — обновляем после входа
  async function refreshStats() {
    try { siteStats = (await call('me')).stats || null; } catch (e) { /* цифры не обязательны */ }
  }

  async function boot() {
    try {
      let me;
      try {
        me = await call('me');
      } catch (first) {
        // Разовый сбой сервера не должен включать демо-режим: пробуем ещё раз
        if (!(first.status >= 500)) throw first;
        await new Promise((r) => setTimeout(r, 800));
        me = await call('me');
      }
      if (await reloadIfOutdated(me.version)) return;
      mode = 'server';
      csrf = me.csrf;
      passScore = me.passScore;
      selfRegister = me.selfRegister;
      user = me.user;
      applyProgress(me.progress);
      siteStats = me.stats || null;
    } catch (e) {
      if (e.code) {
        // API есть, но не готов (не настроена база или не запущен установщик)
        mode = 'error';
        bootError = e.code === 'server' ? 'Сервер личных кабинетов не готов. Если вы администратор, откройте api/install.php.' : e.message;
        return;
      }
      if (e.status >= 500) {
        mode = 'error';
        bootError = 'Сервер временно не отвечает. Обновите страницу через минуту.';
        return;
      }
      mode = 'local';
      const saved = loadLocal();
      state = { lessons: saved.lessons, quiz: saved.quiz };
      user = { name: saved.name, role: 'user' };
    }
  }

  function loadLocal() {
    const empty = { name: '', lessons: {}, quiz: {} };
    try {
      const raw = localStorage.getItem(STORE_KEY);
      return raw ? Object.assign(empty, JSON.parse(raw)) : empty;
    } catch (e) {
      return empty;
    }
  }
  function saveLocal() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({ name: user.name, lessons: state.lessons, quiz: state.quiz }));
    } catch (e) { /* приватный режим */ }
  }

  async function markLesson(c, i) {
    if (mode === 'server') {
      applyProgress((await call('lesson', { course: c.id, lesson: i })).progress);
      return;
    }
    const list = doneLessons(c);
    if (!list.includes(i)) state.lessons[c.id] = list.concat(i);
    saveLocal();
  }

  async function submitQuiz(c, answers) {
    if (mode === 'server') {
      const r = await call('quiz', { course: c.id, answers });
      applyProgress(r.progress);
      return { correct: r.correct, total: r.total, passed: r.passed, demo: !!r.demo };
    }
    const correct = c.quiz.reduce((s, q, i) => s + (answers[i] === q.correct ? 1 : 0), 0);
    const score = correct / c.quiz.length;
    const passed = score >= passScore;
    const prev = state.quiz[c.id] || {};
    state.quiz[c.id] = {
      best: Math.max(prev.best || 0, score),
      attempts: (prev.attempts || 0) + 1,
      passedAt: prev.passedAt || (passed ? Date.now() : null),
      certId: prev.certId || (passed ? makeCertId(c) : null)
    };
    saveLocal();
    return { correct, total: c.quiz.length, passed };
  }

  function makeCertId(c) {
    const rnd = Math.random().toString(36).slice(2, 8).toUpperCase();
    return `VA-${c.id.slice(0, 3).toUpperCase()}-${new Date().getFullYear()}-${rnd}`;
  }

  /* ───────────── Утилиты ───────────── */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const findCourse = (id) => ALL_COURSES.find((c) => c.id === id);
  const courseMinutes = (c) => c.lessons.reduce((s, l) => s + l.minutes, 0) + 5;
  const doneLessons = (c) => state.lessons[c.id] || [];
  const isLessonDone = (c, i) => doneLessons(c).includes(i);
  const quizResult = (c) => state.quiz[c.id];
  // Курс, тест которого сотрудник сдал на прежнем сайте до запуска Академии, считается пройденным
  const legacyResult = (c, list) => c.legacy ? (list || []).find((r) => r.test === c.legacy && r.passed) : null;
  const legacyRes = (c) => legacyResult(c, state.external);
  const isQuizPassed = (c) => !!(quizResult(c) && quizResult(c).passedAt);
  const isPassed = (c) => isQuizPassed(c) || !!legacyRes(c);
  const pct = (x) => Math.round(x * 100);
  const isAdmin = () => mode === 'server' && user && user.role === 'admin';
  // Помощник администратора: сотрудники, рейтинги, материалы, афиша — без настроек сайта и удаления данных
  const isEditor = () => mode === 'server' && user && (user.role === 'admin' || user.role === 'editor');
  // Руководитель видит кабинет руководителя и выгрузку, но ничего не меняет
  const canViewAdmin = () => mode === 'server' && user && ['admin', 'editor', 'owner', 'manager', 'demo'].includes(user.role);
  const isDemo = () => mode === 'server' && user && (user.role === 'demo' || user.role === 'demo_head');
  // Заведующая аптекой: фармацевт + «Моя аптека» + обучение для заведующих
  const isHead = () => mode === 'server' && user && (user.role === 'head' || user.role === 'demo_head');
  const isConsultant = () => mode === 'server' && user && user.role === 'consultant';
  const isStaffRole = (r) => r === 'user' || r === 'head' || r === 'consultant';
  const canSeeHeads = () => isHead() || canViewAdmin();
  const canSeeCons = () => isConsultant() || isHead() || canViewAdmin();
  const canSeeNewb = () => (mode === 'server' && user && (user.role === 'user' || user.role === 'head' || user.role === 'demo_head')) || canViewAdmin();
  const coursesFor = (u) => (u.role === 'head' || u.role === 'demo_head' ? COURSES.concat(HEAD_COURSES) : u.role === 'consultant' ? CONS_COURSES : COURSES);
  // «Новинка»: курсы (поле added в исходнике курса) и материалы, появившиеся за последние NEW_DAYS дней
  const NEW_DAYS = 30;
  const courseAdded = (c) => (c.added ? Date.parse(c.added) : 0);
  const isNew = (ts) => !!ts && Date.now() - ts < NEW_DAYS * 864e5;
  const NEW_BADGE = '<span class="badge badge--new">Новинка</span>';
  // Курсы, которые этот сотрудник видит: общий каталог и программы его роли
  const visibleCourses = () => COURSES
    .concat(canSeeHeads() ? HEAD_COURSES : [])
    .concat(canSeeCons() ? CONS_COURSES : [])
    .concat(canSeeNewb() ? NEWB_COURSES : []);
  const ROLE_LABEL = { admin: ' · администратор', editor: ' · помощник администратора', owner: ' · собственник', manager: ' · руководитель (просмотр)', demo: ' · демо-доступ', demo_head: ' · демо: заведующая', head: ' · заведующая', consultant: ' · консультант' };

  function courseProgress(c) {
    if (!isQuizPassed(c) && legacyRes(c)) return 100;
    const done = doneLessons(c).length + (isPassed(c) ? 1 : 0);
    return Math.round((done / (c.lessons.length + 1)) * 100);
  }
  function plural(n, one, few, many) {
    const m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return few;
    return many;
  }
  function formatDate(ts) {
    return new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  }
  function formatDateTime(sqlUtc) {
    if (!sqlUtc) return '—';
    const d = new Date(sqlUtc.replace(' ', 'T') + 'Z');
    return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => t.classList.remove('show'), 3000);
  }
  const progressBar = (p) => `<div class="progress" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p}%"></i></div>`;
  const formError = (msg) => `<p class="form-error" role="alert">${esc(msg)}</p>`;

  function downloadCsv(filename, rows) {
    // Числа — с запятой, чтобы Excel с русскими настройками распознал их как числа
    const cell = (v) => (typeof v === 'number' ? String(Math.round(v * 1000) / 1000).replace('.', ',') : String(v ?? ''));
    const csv = '﻿' + rows.map((r) => r.map((v) => `"${cell(v).replace(/"/g, '""')}"`).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // Настоящий .xlsx с рамками, шириной колонок и настройкой печати (CSV при печати выходит без сетки)
  function loadJsZip() {
    if (window.JSZip) return Promise.resolve();
    return loadJsZip.p || (loadJsZip.p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
      s.onload = resolve;
      s.onerror = () => { loadJsZip.p = null; reject(new Error('no-zip')); };
      document.head.appendChild(s);
    }));
  }
  // sheet: { title, subtitle, head: [...], rows: [[...]], widths: [...], rowHeight, mark: [true/false по строкам — подсветить] }
  async function downloadXlsx(filename, sheet) {
    await loadJsZip();
    const x = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
    const col = (i) => String.fromCharCode(65 + i);
    const last = col(sheet.head.length - 1);
    const cell = (ref, v, st) => (typeof v === 'number'
      ? `<c r="${ref}" s="${st === 3 ? 4 : st === 6 ? 7 : st}"><v>${v}</v></c>`
      : `<c r="${ref}" t="inlineStr" s="${st}"><is><t xml:space="preserve">${x(v)}</t></is></c>`);
    const rowsXml = [
      `<row r="1" ht="24" customHeight="1">${cell('A1', sheet.title, 1)}</row>`,
      `<row r="2">${cell('A2', sheet.subtitle || '', 5)}</row>`,
      `<row r="4" ht="22" customHeight="1">${sheet.head.map((h, i) => cell(col(i) + 4, h, 2)).join('')}</row>`,
      ...sheet.rows.map((r, k) => `<row r="${k + 5}" ht="${sheet.rowHeight || 30}" customHeight="1">${r.map((v, i) => cell(col(i) + (k + 5), v, sheet.mark && sheet.mark[k] ? 6 : 3)).join('')}</row>`),
    ].join('');
    const ws = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<cols>${sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rowsXml}</sheetData>
<mergeCells count="2"><mergeCell ref="A1:${last}1"/><mergeCell ref="A2:${last}2"/></mergeCells>
<printOptions horizontalCentered="1"/>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="${sheet.landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF555555"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFE2CC"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF666666"/></left><right style="thin"><color rgb="FF666666"/></right><top style="thin"><color rgb="FF666666"/></top><bottom style="thin"><color rgb="FF666666"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="8">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
    const zip = new window.JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
    zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Список" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'Список'!$4:$4</definedName></definedNames></workbook>`);
    zip.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
    zip.file('xl/worksheets/sheet1.xml', ws);
    zip.file('xl/styles.xml', styles);
    const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // Кому писать, если сотрудник не сможет прийти на мероприятие
  const EVENT_CANCEL_NOTE = 'В случае отмены обязательно сообщите Анне Гольше.';

  /* ───────────── Шаблоны ───────────── */
  function courseCard(c) {
    const p = courseProgress(c);
    const status = isPassed(c)
      ? '<span class="badge badge--done">Сертификат ✓</span>'
      : p > 0 ? `<span class="badge">${p}%</span>` : `<span class="badge">${esc(c.level)}</span>`;
    return `
      <a class="card" href="#/course/${c.id}">
        <div class="card__top"><div class="card__icon" aria-hidden="true">${c.icon}</div><span class="card__badges">${isNew(courseAdded(c)) ? NEW_BADGE : ''}${status}</span></div>
        <h3>${esc(c.title)}</h3>
        <p>${esc(c.short)}</p>
        <div class="meta"><span>${esc(CATEGORIES[c.category])}</span><span>${c.lessons.length} ${plural(c.lessons.length, 'урок', 'урока', 'уроков')} + тест</span><span>≈ ${courseMinutes(c)} мин</span></div>
        ${p > 0 ? progressBar(p) : ''}
      </a>`;
  }

  function nextStepFor(c) {
    const i = c.lessons.findIndex((_, idx) => !isLessonDone(c, idx));
    if (i !== -1) return { href: `#/lesson/${c.id}/${i + 1}`, label: !doneLessons(c).length ? 'Начать курс' : 'Продолжить' };
    if (!isPassed(c)) return { href: `#/quiz/${c.id}`, label: 'Пройти тест' };
    return { href: `#/certificate/${c.id}`, label: 'Открыть сертификат' };
  }

  const demoBanner = () => mode === 'local'
    ? '<div class="wrap"><p class="demo-banner">Демо-режим: личные кабинеты не подключены, прогресс сохраняется только в этом браузере.</p></div>'
    : '';

  /* ───────────── Вход и регистрация ───────────── */
  function viewLogin() {
    return `
      <div class="wrap auth">
        <div class="panel auth__panel">
          <h1>Вход в личный кабинет</h1>
          <p class="muted">Логин и пароль выдаёт Анна Гольша. Сохраните их: новый пароль без необходимости не выдаётся.</p>
          <form id="login-form" novalidate>
            <div class="field"><label for="login">Логин</label><input id="login" name="login" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></div>
            <div class="field"><label for="password">Пароль</label><input id="password" name="password" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" required></div>
            <div class="form-msg"></div>
            <button class="btn btn--primary btn--block">Войти</button>
          </form>
          ${selfRegister ? '<p class="auth__alt">Есть код приглашения? <a href="#/register">Зарегистрироваться</a></p>' : ''}
        </div>
      </div>`;
  }

  function viewRegister() {
    return `
      <div class="wrap auth">
        <div class="panel auth__panel">
          <h1>Регистрация</h1>
          <p class="muted">Код приглашения выдаёт руководитель.</p>
          <form id="register-form" novalidate>
            <div class="field"><label for="r-code">Код приглашения</label><input id="r-code" name="code" required></div>
            <div class="field"><label for="r-name">Имя и фамилия</label><input id="r-name" name="name" autocomplete="name" required></div>
            <div class="field"><label for="r-branch">Аптека / филиал</label><input id="r-branch" name="branch"></div>
            <div class="field"><label for="r-position">Должность</label><input id="r-position" name="position" placeholder="Фармацевт, провизор…"></div>
            <div class="field"><label for="r-login">Логин</label><input id="r-login" name="login" autocomplete="username" required></div>
            <div class="field"><label for="r-password">Пароль (от 8 символов)</label><input id="r-password" name="password" type="password" autocomplete="new-password" required minlength="8"></div>
            <div class="form-msg"></div>
            <button class="btn btn--primary btn--block">Создать кабинет</button>
          </form>
          <p class="auth__alt">Уже есть кабинет? <a href="#/login">Войти</a></p>
        </div>
      </div>`;
  }

  /* ───────────── Страницы обучения ───────────── */
  function overallProgress() {
    return Math.round(COURSES.reduce((s, c) => s + courseProgress(c), 0) / COURSES.length);
  }

  // Главная для вошедшего сотрудника: что сделать сегодня
  // Карточка раздела «Ортопедия» на главной — пока не сданы все четыре блока
  function ORTHO_HOME() {
    const blocks = (window.ORTHO ? window.ORTHO.blocks : []).map(findCourse).filter(Boolean);
    if (!blocks.length || blocks.every(isPassed)) return '';
    const passed = blocks.filter(isPassed).length;
    return `<a class="today-card today-full ortho-promo" href="#/ortho">
      <span class="ortho-promo__icon" aria-hidden="true">🦴</span>
      <span><b>${passed ? 'Ортопедия: продолжите обучение' : 'Новый раздел: Ортопедия'}</b>
      <small>Корсеты, бандажи, изделия после мастэктомии, стельки, магнитотерапия и компрессионный трикотаж Крейт · ${blocks.length} ${plural(blocks.length, 'блок', 'блока', 'блоков')} по 20 вопросов · сдано ${passed} из ${blocks.length}</small></span>
      <span class="ortho-promo__go" aria-hidden="true">→</span></a>`;
  }

  function viewToday() {
    const hour = Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: 'Europe/Chisinau' }));
    const greet = hour < 5 ? 'Доброй ночи' : hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер';
    // «Фамилия Имя Отчество» → Имя; два слова — неизвестен порядок, обращаемся полностью
    const parts = (user.name || '').split(/\s+/).filter(Boolean);
    // Собственника — по имени и отчеству
    const first = esc(parts.length === 3 ? (user.role === 'owner' ? parts[1] + ' ' + parts[2] : parts[1]) : parts.join(' '));
    const date = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Chisinau' });
    // Курс, который стоит продолжить: начатый с наибольшим прогрессом, иначе первый несданный
    const started = COURSES.filter((c) => courseProgress(c) > 0 && !isPassed(c)).sort((a, b) => courseProgress(b) - courseProgress(a));
    const next = started[0] || COURSES.find((c) => !isPassed(c));
    const passed = COURSES.filter(isPassed).length;
    const overall = overallProgress();
    const law = '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M6 20h12M5 7h14"/><path d="M5 7l-3 6a3 3 0 0 0 6 0zM19 7l-3 6a3 3 0 0 0 6 0z"/></svg>';
    const cont = next ? `
        <div class="today-card today-card--accent">
          <h2>${started.length ? 'Продолжить обучение' : 'Следующий курс'}</h2>
          <h3>${next.icon} ${esc(next.title)}</h3>
          <p class="muted small" style="margin:0">${esc(CATEGORIES[next.category] || '')} · ≈ ${courseMinutes(next)} мин</p>
          ${progressBar(courseProgress(next))}
          <div class="btn-row"><a class="btn btn--primary" href="${nextStepFor(next).href}">${nextStepFor(next).label}</a><a class="btn btn--ghost btn--sm" style="color:#fff;border-color:rgba(255,255,255,.4)" href="#/courses">Все курсы</a></div>
        </div>` : `
        <div class="today-card today-card--accent"><h2>Обучение</h2><h3>🎉 Все курсы пройдены!</h3>
          <p class="muted" style="margin:0">Новые курсы появятся здесь — бот сообщит о них в Telegram.</p></div>`;
    return `
      <div class="wrap today">
        <h1 class="today__hello">${greet}${first ? ', ' + first : ''}!</h1>
        <p class="today__date">${esc(date)}</p>
        <div class="today-grid">
          ${canViewAdmin() ? `<div class="today-card today-full owner-home"><h2>Для руководства</h2><h3>Обзор сети: итоги квартала по всем аптекам</h3>
            <p class="muted small">Обучение по кварталам и динамика, аптеки-лидеры и отстающие, сильные и слабые темы, продажи и мероприятия.</p>
            <div class="btn-row"><a class="btn btn--primary btn--sm" href="#/owner">Открыть обзор</a><a class="btn btn--ghost btn--sm" href="#/admin">Кабинет руководителя</a></div></div>` : ''}
          ${cont}
          <div class="today-card">
            <h2>Мой прогресс</h2>
            <div class="me-stats">
              <div><b>${overall}%</b><span>пройдено</span></div>
              <div><b>${passed}</b><span>из ${COURSES.length} серт.</span></div>
              <div><b id="me-place">—</b><span>место</span></div>
            </div>
            <div class="btn-row"><a class="btn btn--ghost btn--sm" href="#/profile">Мои сертификаты</a></div>
          </div>
          ${ORTHO_HOME()}
          ${RV_HOME()}
          ${caseHome()}
          <section class="today-full" id="home-event" hidden></section>
          <div class="today-card today-full" id="home-mats" hidden></div>
          <div class="today-card today-full" id="install-card" hidden></div>
          <div class="today-links today-full">
            ${isConsultant() ? '' : `<a href="#/drugs">💊 Справочник по МНН</a>
            <a href="#/drugs/check">⚠️ Проверка взаимодействий</a>`}
            <a href="#/law">${law} Нормативная база</a>
            <a href="#/law/buh">${law} Бухгалтерия: касса и налоги</a>
            ${teamReady() ? '<a href="#/team">👥 К кому обращаться</a>' : ''}
          </div>
        </div>
      </div>
      <div class="wrap">
        <section class="section" id="top10" aria-live="polite"></section>
        ${pillarsHtml()}
      </div>`;
  }

  async function loadTodayExtras() {
    loadHomeEvent();
    call('top').then((r) => {
      const b = document.getElementById('me-place');
      if (b) b.textContent = r.me ? r.me.place : '—';
      const box = document.getElementById('top10');
      if (box) box.innerHTML = topHtml(r, false);
    }).catch(() => {});
    call('materials').then((r) => { mats.list = withStatic(r.materials); return mats.list; })
      .catch(() => withStatic([]))
      .then(renderHomeNews);
    renderInstallCard();
  }

  // Главная: «Новинки» — свежие курсы и материалы за NEW_DAYS дней, самые новые сверху.
  // Если новинок нет — три последних материала, как раньше.
  function renderHomeNews(list) {
    const box = document.getElementById('home-mats');
    if (!box) return;
    if (isConsultant()) list = list.filter(consMatOk);
    const items = visibleCourses().filter((c) => isNew(courseAdded(c))).map((c) => ({
      at: courseAdded(c), href: `#/course/${c.id}`, attrs: '', kind: 'КУРС', title: c.title,
      sub: `${CATEGORIES[c.category] || ''} · ${c.lessons.length} ${plural(c.lessons.length, 'урок', 'урока', 'уроков')} + тест`
    })).concat(list.filter((m) => isNew(m.added)).map((m) => ({
      at: m.added, attrs: matOpen(m), kind: matType(m), title: m.title, sub: m.brand || CATEGORIES[m.category] || ''
    }))).sort((a, b) => b.at - a.at).slice(0, 6);
    const row = (it, badge) => `<a ${it.href ? `href="${it.href}"` : it.attrs}><span class="pdf${it.kind === 'КУРС' ? ' pdf--course' : ''}">${it.kind}</span><span><b>${esc(it.title)}</b><small>${esc(it.sub)}${it.sub ? ' · ' : ''}${formatDate(it.at)}</small></span>${badge ? NEW_BADGE : ''}</a>`;
    if (items.length) {
      box.hidden = false;
      box.classList.add('home-news');
      box.innerHTML = `<h2>Новинки</h2><div class="mat-mini">${items.map((it) => row(it, true)).join('')}</div>
        <div class="btn-row"><a class="btn btn--ghost btn--sm" href="#/courses">Все курсы</a><a class="btn btn--ghost btn--sm" href="#/materials">Все материалы</a></div>`;
      return;
    }
    const fresh = list.slice(0, 3);
    if (!fresh.length) return;
    box.hidden = false;
    box.innerHTML = `<h2>Новое в материалах</h2><div class="mat-mini">${fresh.map((m) => row({ at: m.added, attrs: matOpen(m), kind: matType(m), title: m.title, sub: m.brand || CATEGORIES[m.category] || '' }, false)).join('')}</div>
      <div class="btn-row"><a class="btn btn--ghost btn--sm" href="#/materials">Все материалы</a></div>`;
  }

  /* ───────────── Установка на телефон (PWA) ───────────── */
  let installPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; renderInstallCard(); });
  const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function renderInstallCard() {
    const box = document.getElementById('install-card');
    if (!box) return;
    let dismissed = false;
    try { dismissed = localStorage.getItem('viva-install-dismissed') === '1'; } catch (e) { /* без хранилища */ }
    const mobile = window.matchMedia('(max-width: 1100px)').matches;
    if (isStandalone() || dismissed || (!installPrompt && !(isIOS() && mobile))) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `<div class="install-card"><img src="img/icon-192.png" alt="">
      <div class="grow"><b>Установите ВИВААКАДЕМИЮ на телефон</b>
        <p class="muted small">${installPrompt ? 'Откроется как приложение — без адресной строки, в одно касание.' : 'В Safari нажмите «Поделиться» <span aria-hidden="true">⬆️</span> и выберите «На экран „Домой“».'}</p></div></div>
      <div class="btn-row">${installPrompt ? '<button class="btn btn--primary btn--sm" data-install>Установить</button>' : ''}<button class="btn btn--ghost btn--sm" data-install-dismiss>Скрыть</button></div>`;
  }

  function viewHome() {
    if (mode === 'server' && user) return viewToday();
    const totalLessons = COURSES.reduce((s, c) => s + c.lessons.length, 0);
    const totalQ = COURSES.reduce((s, c) => s + c.quiz.length, 0);
    const inProgress = COURSES.filter((c) => courseProgress(c) > 0 && !isPassed(c));
    const featured = (inProgress.length ? inProgress : COURSES).slice(0, 3);
    const hello = mode === 'server' && user ? `Здравствуйте, ${esc(user.name.split(' ')[0])}!` : 'ВИВААКАДЕМИЯ · Вивафарм';
    return `
      ${demoBanner()}
      <section class="hero">
        <div class="wrap hero__grid">
          <div>
            <span class="eyebrow">${hello}</span>
            <h1>Знания, которые помогают у первого стола</h1>
            <p class="lead">Обучающие материалы, тесты и сертификаты для сотрудников аптек и салонов оптики Вивафарм. Ваш прогресс всегда под рукой.</p>
            <div class="btn-row">
              <a class="btn btn--primary" href="#/courses">Выбрать курс</a>
              <a class="btn btn--ghost" href="#/course/consult">Начать с основ</a>
            </div>
          </div>
          <div class="hero__card">
            <h3>Что внутри</h3>
            <ul class="mini-list">
              <li><span class="ico" aria-hidden="true">🩺</span><div><b>Алгоритм консультирования</b><small>Опрос, «красные флаги», направление к врачу</small></div></li>
              <li><span class="ico" aria-hidden="true">⚗️</span><div><b>Взаимодействия лекарств</b><small>Сочетания, которые нельзя пропустить</small></div></li>
              <li><span class="ico" aria-hidden="true">🎓</span><div><b>Сертификат</b><small>После теста с результатом от ${pct(passScore)}%</small></div></li>
            </ul>
          </div>
        </div>
      </section>
      <div class="wrap">
        <div class="stats">
          <div class="stat"><b>${COURSES.length}</b><span>курсов</span></div>
          <div class="stat"><b>${totalLessons}</b><span>уроков</span></div>
          ${siteStats ? `<div class="stat"><b>${siteStats.staff}</b><span>сотрудников в Академии</span></div>
          <div class="stat"><b>${siteStats.certs}</b><span>выданных сертификатов</span></div>`
            : `<div class="stat"><b>${totalQ}</b><span>вопросов в тестах</span></div>
          <div class="stat"><b>${Object.keys(CATEGORIES).length}</b><span>направлений</span></div>`}
        </div>
        <div class="quick-links">
          ${mode === 'server' ? '<a class="quick-link" href="#/events"><span aria-hidden="true">📅</span><b>Афиша</b><small>Лекции и вебинары — запись и напоминания</small></a>' : ''}
          ${mode === 'server' ? '<a class="quick-link" href="#/materials"><span aria-hidden="true">📚</span><b>Учебные материалы</b><small>Презентации брендов и тренингов</small></a>' : ''}
          <a class="quick-link" href="#/law"><span aria-hidden="true">⚖️</span><b>Нормативная база</b><small>Законы и приказы ПМР для аптеки и бухгалтерии</small></a>
          ${teamReady() ? '<a class="quick-link" href="#/team"><span aria-hidden="true">👥</span><b>К кому обращаться</b><small>Кто в Вивафарм отвечает за ваш вопрос</small></a>' : ''}
          <a class="quick-link" href="#/profile"><span aria-hidden="true">🎓</span><b>Мои сертификаты</b><small>Прогресс и документы в личном кабинете</small></a>
        </div>
        <section class="section">
          <div class="section__head">
            <div><h2>${inProgress.length ? 'Продолжить обучение' : 'Популярные курсы'}</h2></div>
            <a href="#/courses">Все курсы →</a>
          </div>
          <div class="grid">${featured.map(courseCard).join('')}</div>
        </section>
        <section class="section">
          <h2>Как проходит обучение</h2>
          <div class="how">
            <div><b>Выберите курс</b><p>От базового консультирования до взаимодействий и дермокосметики.</p></div>
            <div><b>Изучите уроки</b><p>7–10 минут на урок, ключевые выводы в конце каждого.</p></div>
            <div><b>Пройдите тест</b><p>Вопросы-кейсы из практики с объяснением каждого ответа.</p></div>
            <div><b>Получите сертификат</b><p>Распечатайте или сохраните в PDF для портфолио.</p></div>
          </div>
        </section>
        ${pillarsHtml()}
      </div>`;
  }

  // Таблицы в уроках: подписи столбцов в каждой ячейке — на телефоне строка показывается карточкой
  function labelLessonTables() {
    app.querySelectorAll('.lesson table').forEach((t) => {
      const rows = Array.from(t.rows);
      if (!rows.length || !rows[0].querySelector('th')) return;
      const heads = Array.from(rows[0].cells).map((c) => c.textContent.trim());
      t.classList.add('stack');
      rows.slice(1).forEach((r) => Array.from(r.cells).forEach((c, i) => { if (heads[i]) c.setAttribute('data-label', heads[i]); }));
    });
  }

  /* ───────────── Топ-10 по результатам тестов ───────────── */
  // Руководству: при наведении на ФИО (на телефоне — по нажатию) — сданные и несданные тесты с баллом и попытками
  function testsBrief(u) {
    const rows = [];
    COURSES.forEach((c) => {
      const qr = u.quiz[c.id];
      const old = !(qr && qr.passed) && legacyResult(c, u.external);
      if (old) rows.push([1, c.title, Math.round(old.score), old.attempts || 1, 'до Академии']);
      else if (qr) rows.push([qr.passed ? 1 : 0, c.title, pct(qr.best), qr.attempts, '']);
    });
    const legacy = new Set(COURSES.map((c) => c.legacy).filter(Boolean));
    (u.external || []).filter((r) => !legacy.has(r.test)).forEach((r) => rows.push([r.passed ? 1 : 0, r.test, Math.round(r.score), r.attempts || 1, 'до Академии']));
    rows.sort((a, b) => b[0] - a[0] || b[2] - a[2]);
    const ok = rows.filter((r) => r[0]).length;
    if (!rows.length) return '<p class="muted small">Тестов пока нет</p>';
    return `<p class="small"><b>Сдано: ${ok}</b>${rows.length - ok ? ` · не сдано: ${rows.length - ok}` : ''}</p>
      <ul>${rows.map(([p, t, sc, at, note]) => `<li class="${p ? 'ok' : 'no'}"><span>${p ? '✓' : '✗'} ${esc(t)}${note ? ` <small>(${note})</small>` : ''}</span><b>${sc}%</b><small>${at} ${plural(at, 'попытка', 'попытки', 'попыток')}</small></li>`).join('')}</ul>`;
  }
  function topTip(x, compact) {
    const u = !compact && x.uid && admin.users ? admin.users.find((y) => y.id === x.uid) : null;
    if (!u) return `<b>${esc(x.name)}</b>`;
    return `<span class="top-tip"><button type="button" class="link-btn top-tip__name"><b>${esc(x.name)}</b> <span class="muted small" aria-hidden="true">ⓘ</span></button><span class="top-tip__box" role="tooltip">${testsBrief(u)}</span></span>`;
  }
  // Топ по обучению; консультанты видят на главной свой топ-10 (у них свои курсы и свои места)
  function topHtml(r, compact, who) {
    if (!who && compact && r.cons && isConsultant()) return topHtml(r.cons, compact, 'консультантов');
    who = who || 'фармацевтов';
    if (!r.top.length) return compact ? '<p class="muted small">Рейтинг появится, когда сотрудники сдадут первые тесты.</p>' : '';
    const medal = ['🥇', '🥈', '🥉'];
    const mine = r.me && !r.top.some((x) => x.isMe)
      ? `<p class="top-me">Ваше место: <b>${r.me.place}</b> из ${r.total} · ${r.me.points} ${plural(r.me.points, 'балл', 'балла', 'баллов')}</p>` : '';
    return `
      ${compact ? `<h3>Топ-10 ${who}</h3><p class="muted small">Сумма результатов сданных тестов; при равенстве — меньше попыток</p>` : `<div class="section__head"><div><h2>Топ-10 ${who}</h2>
        <p>За каждый сданный тест — его результат в процентах, баллы суммируются. При равенстве выше тот, кто сдал с меньшего числа попыток</p></div></div>`}
      <ol class="top-list${compact ? ' top-list--compact' : ''}">${r.top.map((x, i) => `
        <li class="${x.isMe ? 'is-me' : ''}">
          <span class="top-place" aria-label="${x.place} место">${medal[x.place - 1] || x.place}</span>
          <span class="grow">${topTip(x, compact)}${x.isMe ? ' <span class="badge badge--done">это вы</span>' : ''}<small>${esc(x.branch || '')}${x.branch ? ' · ' : ''}${x.passed} ${plural(x.passed, 'тест', 'теста', 'тестов')} · средний результат ${x.avg}% · попыток: ${x.attempts}</small></span>
          <span class="top-points"><b>${x.points}</b><small>${plural(x.points, 'балл', 'балла', 'баллов')}</small></span>
        </li>`).join('')}
      </ol>${mine}`;
  }

  async function loadTop(id, compact) {
    const box = document.getElementById(id);
    if (!box) return;
    try {
      const r = await call('top');
      if (document.getElementById(id) === box) box.innerHTML = topHtml(r, compact);
    } catch (e) { box.innerHTML = ''; }
  }

  /* ───────────── Четыре опоры фармацевта ───────────── */
  const PILLARS = [
    { name: 'Знания', q: 'Что я знаю?', text: 'Фармакология, составы, показания, взаимодействия и ассортимент своей аптеки.', where: 'В Академии: курсы, тесты и нормативная база.' },
    { name: 'Опыт', q: 'Что я видел на практике?', text: 'Реальные случаи у первого стола, разборы ошибок и советы наставника.', where: 'В Академии: разборы ситуаций в уроках.' },
    { name: 'Консультация', q: 'Как я объясняю?', text: 'Выявить потребность, предложить решение и понятно объяснить, как его применять.', where: 'В Академии: алгоритм первого стола, сервис и этичные рекомендации.' },
    { name: 'Забота', q: 'Ради кого я это делаю?', text: 'Видеть человека, вовремя заметить красный флаг и направить к врачу, когда это нужно.', where: 'В Академии: красные флаги и безопасная рекомендация.' }
  ];
  let pillarsTimer = null;

  function pillarsHtml() {
    const ring = (i, cx, cy, lx, ly, qy) => `
      <g class="pl-g pl-g${i}" data-pillar="${i}">
        <g class="pl-orbit pl-o${i}">
          <circle class="pl-ring" cx="${cx}" cy="${cy}" r="128" stroke="var(--pl${i})"/>
          <text class="pl-label" x="${lx}" y="${ly}" text-anchor="middle" fill="var(--pl${i})">${PILLARS[i - 1].name}</text>
          <text class="pl-q" x="${lx}" y="${qy}" text-anchor="middle" fill="var(--pl${i})">${PILLARS[i - 1].q}</text>
        </g>
      </g>`;
    return `
      <section class="section pillars" aria-labelledby="pillars-title">
        <div>
          <h2 id="pillars-title">Четыре опоры фармацевта, которому доверяют</h2>
          <p class="muted">Покупатель возвращается не за таблеткой, а к человеку. Доверие появляется там, где сходятся четыре вещи, и каждую из них Академия помогает развивать.</p>
          <ul class="pl-list">${PILLARS.map((p, k) => `
            <li class="pl-item" data-pillar="${k + 1}" style="--dot: var(--pl${k + 1})">
              <button type="button" aria-expanded="false" data-pillar-btn="${k + 1}">
                <span class="pl-dot"></span>
                <span><b class="pl-name">${p.name}</b><small>${p.q}</small>
                  <span class="pl-body"><span class="pl-inner"><span>${p.text}</span><span class="muted">${p.where}</span></span></span>
                </span>
              </button>
            </li>`).join('')}
          </ul>
        </div>
        <div class="pl-diagram" id="pl-diagram" role="img" aria-label="Четыре пересекающихся круга: знания, опыт, консультация и забота. В центре — доверие.">
          <svg viewBox="0 0 520 520" aria-hidden="true">
            <defs><linearGradient id="plCore" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3fa36b"/><stop offset="100%" stop-color="#17324d"/></linearGradient></defs>
            ${ring(1, 260, 170, 260, 92, 112)}${ring(2, 170, 260, 108, 256, 276)}${ring(3, 350, 260, 412, 256, 276)}${ring(4, 260, 350, 260, 424, 444)}
            <circle class="pl-halo" cx="260" cy="260" r="48" fill="#3fa36b" opacity=".3"/>
            <g class="pl-core"><circle cx="260" cy="260" r="42" fill="url(#plCore)"/><text x="260" y="265" text-anchor="middle" fill="#fff" font-size="14" font-weight="700">Доверие</text></g>
          </svg>
        </div>
      </section>`;
  }

  function activatePillar(i) {
    const d = document.getElementById('pl-diagram');
    if (!d) return;
    d.dataset.active = i;
    document.querySelectorAll('.pl-item').forEach((li) => {
      const on = Number(li.dataset.pillar) === i;
      li.classList.toggle('is-active', on);
      li.querySelector('button').setAttribute('aria-expanded', on ? 'true' : 'false');
    });
  }

  function startPillars() {
    if (!document.getElementById('pl-diagram')) return;
    activatePillar(1);
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      let cur = 1;
      pillarsTimer = setInterval(() => { cur = (cur % 4) + 1; activatePillar(cur); }, 4500);
    }
  }
  function stopPillars() { if (pillarsTimer) { clearInterval(pillarsTimer); pillarsTimer = null; } }

  /* ───────────── Нормативная база ───────────── */
  const law = { sec: 'pharm', cat: null, q: '' };

  function viewLaw(sec) {
    const L = window.LAW;
    if (sec) { law.sec = sec; law.cat = null; }
    const tabs = L.SECTIONS.map((x) => `<button type="button" class="law-tab" role="tab" data-law-sec="${x.key}" aria-selected="${law.sec === x.key}">${esc(x.label)}</button>`).join('');
    const n = L.CHECK_NOTICE;
    return `
      <div class="wrap narrow law">
        <div class="crumbs"><a href="#/">Главная</a> / Нормативная база</div>
        <h1>Нормативная база</h1>
        <p class="muted law__lead">Законы и приказы ПМР, по которым работает Вивафарм. Напишите вопрос своими словами — покажем документы, где искать ответ.</p>
        <div class="law-tabs" role="tablist" aria-label="Подраздел">${tabs}</div>
        <div class="law-alert" role="status" ${law.sec === 'acc' ? '' : 'hidden'}>
          <span class="law-alert__icon" aria-hidden="true">!</span>
          <div><p class="law-alert__title">${esc(n.title)}</p><p>${esc(n.text)}</p><p class="small muted">${esc(n.src)}</p></div>
        </div>
        <div class="law-search">
          <input id="law-q" class="search" type="search" autocomplete="off" aria-label="Поиск по нормативной базе"
            placeholder="${{ acc: 'Например: лимит остатка наличных в кассе', local: 'Например: подарки от поставщиков' }[law.sec] || 'Например: можно ли вернуть лекарство'}" value="${esc(law.q)}">
        </div>
        <div class="law-hints"><span class="muted small">Частые вопросы:</span>
          ${(L.HINTS[law.sec] || []).map((h) => `<button type="button" class="law-hint" data-law-hint="${esc(h)}">${esc(h)}</button>`).join('')}
        </div>
        <div class="filters" role="group" aria-label="Раздел" id="law-cats"></div>
        <p class="muted small" id="law-count" aria-live="polite"></p>
        <div class="law-docs" id="law-docs"></div>
        <p class="law__disclaimer muted small">Раздел носит справочный характер. Ссылки ведут на официальные и открытые источники ПМР; перед применением проверяйте, что документ действует в текущей редакции. Вопросы по толкованию норм — к ответственному провизору или главному бухгалтеру.</p>
      </div>`;
  }

  function renderLaw() {
    const L = window.LAW;
    const box = document.getElementById('law-docs');
    if (!box) return;
    const inSecDocs = L.DOCS.filter((d) => L.inSec(d, law.sec));
    document.getElementById('law-cats').innerHTML = [['', 'Все', inSecDocs.length]]
      .concat(L.CATEGORIES.filter((c) => c.sec === law.sec).map((c) => [c.key, c.label, L.DOCS.filter((d) => d.cat.indexOf(c.key) > -1).length]))
      .map(([k, label, cnt]) => `<button type="button" class="chip" data-law-cat="${k}" aria-pressed="${(k || null) === law.cat}">${esc(label)} <span class="muted">${cnt}</span></button>`).join('');
    const raw = law.q.trim();
    const qt = raw ? L.expand(L.tokens(raw)) : [];
    const list = L.search(law.sec, law.cat, qt);
    document.getElementById('law-count').textContent = raw ? (list.length ? `Найдено документов: ${list.length}` : '') : `Документов: ${list.length}`;
    if (!list.length) {
      // Предлагаем подраздел с самым точным совпадением, а не первый попавшийся
      const others = L.SECTIONS.filter((x) => x.key !== law.sec).map((x) => {
        const found = raw ? L.search(x.key, null, qt) : [];
        return { x, n: found.length, top: found.length ? found[0].s : 0 };
      });
      const best = others.sort((a, b) => b.top - a.top || b.n - a.n)[0];
      const other = best.x, inOther = best.n;
      box.innerHTML = `<div class="empty">По запросу «${esc(raw)}» здесь документов не нашлось. ${inOther
        ? `Но в подразделе «${esc(other.label)}» найдено: ${inOther}. <button type="button" class="link-btn law-other" data-law-sec="${other.key}" data-keep-q="1">Показать</button>`
        : 'Попробуйте другое слово или задайте вопрос ответственному сотруднику.'}</div>`;
      return;
    }
    const hl = L.tokens(raw);
    box.innerHTML = list.map(({ d }) => {
      const meta = [d.kind, d.num, d.date ? (/^\d/.test(d.date) && d.date.length === 10 ? 'от ' + d.date : d.date) : ''].filter(Boolean).join(' ');
      const cats = d.cat.filter((c) => L.catOf(c).sec === law.sec).map((c) => L.catOf(c).label).join(', ');
      const url = /^(https:\/\/|#\/)/.test(d.url || '') ? d.url : '';
      const internal = url.indexOf('#/') === 0;
      return `<article class="law-doc">
        <p class="law-doc__meta"><b>${esc(cats)}</b> · ${esc(meta)}</p>
        <h3>${L.highlight(d.title, hl)}</h3>
        <p class="small muted">${law.sec === 'pharm' ? 'Что это значит для фармацевта' : 'Что это значит на практике'}</p>
        <p>${L.highlight(d.means, hl)}</p>
        ${d.warn ? `<p class="law-doc__warn">${esc(d.warn)}</p>` : ''}
        <div class="law-doc__foot">
          ${/^law\/[\w.-]+\.pdf$/.test(d.file || '') ? `<a class="btn btn--primary btn--sm" href="${esc(d.file)}?v=${window.APP_VERSION || ''}" target="_blank" rel="noopener">Открыть текст (PDF)</a>` : ''}
          ${url ? (internal ? `<a class="btn btn--primary btn--sm" href="${esc(url)}">Изучить и пройти тест</a>`
            : `<a class="btn ${d.file ? 'btn--ghost' : 'btn--primary'} btn--sm" href="${esc(url)}" target="_blank" rel="noopener">${d.file ? 'На официальном сайте' : 'Открыть документ'}</a>`) : ''}
          ${!internal && d.checked ? `<span class="small muted">Редакция сверена: ${esc(d.checked)}</span>` : ''}
        </div>
      </article>`;
    }).join('');
  }

  /* ───────────── К кому обращаться ───────────── */
  let teamTopic = null;
  const teamPeople = () => ((window.TEAM && window.TEAM.PEOPLE) || []).filter((p) => p.name && p.name !== 'Имя Фамилия');
  // Раздел появляется, когда заполнено хотя бы два человека
  const teamReady = () => teamPeople().length >= 2;

  function viewTeam() {
    const people = teamPeople();
    const topics = window.TEAM.TOPICS.filter((t) => people.some((p) => p.topics.indexOf(t.key) > -1));
    const initials = (n) => n.split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join('').toUpperCase();
    const safeLink = (u) => (/^(https:\/\/|tel:|mailto:)/.test(u || '') ? u : '');
    return `
      <div class="wrap team">
        <div class="crumbs"><a href="#/">Главная</a> / К кому обращаться</div>
        <h1>К кому обращаться</h1>
        <p class="muted">Выберите тему вопроса — подсветим, кто в Вивафарм за неё отвечает.</p>
        <div class="filters" role="group" aria-label="Тема вопроса"><span class="muted small team__label">Мой вопрос о…</span>
          ${topics.map((t) => `<button type="button" class="chip" data-team-topic="${t.key}" aria-pressed="${teamTopic === t.key}">${esc(t.label)}</button>`).join('')}
        </div>
        <div class="team-grid">${people.map((p) => {
          const match = teamTopic && p.topics.indexOf(teamTopic) > -1;
          const link = safeLink(p.contact);
          return `<article class="team-card ${teamTopic ? (match ? 'is-match' : 'is-dim') : ''}">
            <div class="team-photo">${p.photo ? `<img src="${esc(p.photo)}" alt="${esc(p.name)}" loading="lazy">` : `<span aria-hidden="true">${esc(initials(p.name))}</span>`}</div>
            <h3>${esc(p.name)}</h3>
            <p class="muted small">${esc(p.role)}</p>
            <span class="badge">${esc(p.dept)}</span>
            <p class="team-card__text">${esc(p.text)}</p>
            ${link ? `<a class="btn btn--ghost btn--sm" href="${esc(link)}" target="_blank" rel="noopener">Написать</a>` : ''}
          </article>`;
        }).join('')}</div>
      </div>`;
  }

  let filter = { cat: 'all', q: '' };

  /* ───────────── Справочник по МНН ───────────── */
  // Внешние справочники открываются в браузере сотрудника (поиск по ссылке), содержимое мы не копируем.
  const DRUG_SOURCES = [
    { name: 'Видаль', note: 'инструкции и описания препаратов', url: (q) => 'https://www.vidal.ru/search?t=all&q=' + encodeURIComponent(q) },
    { name: 'РЛС', note: 'регистр лекарственных средств', url: (q) => 'https://www.rlsnet.ru/search_result.htm?word=' + encodeURIComponent(q) }
  ];
  let drugs = { q: '', timer: null, form: '' };
  const norm = (t) => String(t || '').toLowerCase().replace(/ё/g, 'е');

  function drugTabs(tab) {
    return `<div class="law-tabs drug-tabs" role="tablist">
      <a class="law-tab" role="tab" href="#/drugs" aria-selected="${tab === 'search'}">Поиск по МНН</a>
      <a class="law-tab" role="tab" href="#/drugs/check" aria-selected="${tab === 'check'}">Проверка взаимодействий</a></div>`;
  }

  function viewDrugs(tab) {
    if (tab === 'check') return viewCheck();
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Справочник по МНН</div>
        <h1>Справочник по МНН</h1>
        ${drugTabs('search')}
        <p class="muted">Введите действующее вещество или название препарата — покажем, что о нём сказано в курсах Академии, какие препараты с ним есть в каталоге Вивафарм, и откроем инструкцию в справочниках.</p>
        <input class="search" id="drug-q" type="search" list="drug-list" placeholder="Например: ибупрофен, омепразол, левоцетиризин…" value="${esc(drugs.q)}" aria-label="Поиск по МНН" autocomplete="off">
        <datalist id="drug-list"></datalist>
        <div id="drug-body" aria-live="polite"></div>
      </div>`;
  }

  function loadAssortment() {
    if (window.ASSORTMENT || loadAssortment.p) return loadAssortment.p || Promise.resolve();
    loadAssortment.p = new Promise((resolve) => {
      const sc = document.createElement('script');
      sc.src = 'js/assortment.js?v=' + encodeURIComponent(window.APP_VERSION || '');
      sc.onload = resolve; sc.onerror = resolve;
      document.head.appendChild(sc);
    });
    return loadAssortment.p;
  }

  async function initDrugs() {
    renderDrugs();
    await loadAssortment();
    const dl = document.getElementById('drug-list');
    if (dl && window.ASSORTMENT) {
      const mnn = Array.from(new Set(window.ASSORTMENT.rows.map((r) => r[3]).filter((m) => m && m.length < 60))).sort((a, b) => a.localeCompare(b, 'ru'));
      dl.innerHTML = mnn.map((m) => `<option value="${esc(m)}">`).join('');
    }
    renderDrugs();
  }

  function snippet(text, i, len) {
    const from = Math.max(0, i - 90), to = Math.min(text.length, i + len + 110);
    return (from ? '…' : '') + esc(text.slice(from, i)) + '<mark>' + esc(text.slice(i, i + len)) + '</mark>' + esc(text.slice(i + len, to)) + (to < text.length ? '…' : '');
  }

  function renderDrugs() {
    const box = document.getElementById('drug-body');
    if (!box) return;
    const raw = drugs.q.trim();
    const q = norm(raw);
    if (q.length < 3) {
      box.innerHTML = '<p class="muted small" style="margin-top:16px">Введите не меньше 3 букв. Ищем по русскому названию МНН или торговому названию.</p>';
      return;
    }
    // Курсы Академии
    const hits = [];
    COURSES.forEach((c) => c.lessons.forEach((l, li) => {
      const text = l.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const i = norm(text).indexOf(q);
      if (i >= 0) hits.push({ c, l, li, snip: snippet(text, i, raw.length) });
    }));
    // Каталог Вивафарм (снимок)
    const A = window.ASSORTMENT;
    const items = A ? A.rows.filter((r) => norm(r[0]).includes(q) || norm(r[3]).includes(q))
      .map((r) => ({ n: r[0], u: A.base + r[1], c: A.cats[r[2]], m: r[3], f: r[4] || '', g: r[5], rx: r[6] })) : [];
    const formsHere = Array.from(new Set(items.map((it) => it.f).filter(Boolean)));
    if (drugs.form && !formsHere.includes(drugs.form)) drugs.form = '';
    const shown = drugs.form ? items.filter((it) => it.f === drugs.form) : items;
    const FN = (A && A.forms) || {};
    const src = DRUG_SOURCES.map((s) => `<a class="btn btn--ghost btn--sm" href="${esc(s.url(raw))}" target="_blank" rel="noopener">${esc(s.name)} ↗<small>${esc(s.note)}</small></a>`).join('');
    box.innerHTML = `
      <section class="drug-sec">
        <h2>Инструкция и описание</h2>
        <div class="drug-src">${src}</div>
        <p class="muted small">Откроется сайт справочника. Инструкции в российских справочниках могут отличаться от инструкции препарата, зарегистрированного в ПМР: при отпуске сверяйтесь с инструкцией в упаковке.</p>
      </section>
      <section class="drug-sec">
        <h2>В курсах Академии <span class="muted">${hits.length}</span></h2>
        ${hits.length ? `<ul class="drug-hits">${hits.slice(0, 20).map((h) => `
          <li><a href="#/lesson/${h.c.id}/${h.li + 1}"><b>${h.c.icon} ${esc(h.c.title)}</b><small>Урок ${h.li + 1}. ${esc(h.l.title)}</small></a><p>${h.snip}</p></li>`).join('')}</ul>`
          : '<p class="muted small">В уроках пока не упоминается. Если тема важна — напишите в учебный отдел, добавим.</p>'}
      </section>
      <section class="drug-sec">
        <h2>В каталоге Вивафарм <span class="muted">${A ? items.length : '…'}</span></h2>
        ${!A ? '<p class="muted small">Загружаем каталог…</p>' : items.length ? `
          ${formsHere.length > 1 ? `<div class="filters drug-forms">${[['', 'Все формы']].concat(formsHere.map((f) => [f, FN[f] || f]))
            .map(([f, l]) => `<button type="button" class="chip" data-drug-form="${f}" aria-pressed="${drugs.form === f}">${esc(l)} <small>${f ? items.filter((it) => it.f === f).length : items.length}</small></button>`).join('')}</div>` : ''}
          <ul class="drug-items">${shown.slice(0, 60).map((it) => `
          <li><a href="${esc(it.u)}" target="_blank" rel="noopener">${esc(it.n)}</a>${it.rx ? ' <span class="rx-badge" title="На vivafarm.md отмечен как рецептурный (препараты особого учёта)">Рецепт</span>' : ''}<small>${it.f ? esc(FN[it.f] || '') + ' · ' : ''}${esc(it.c)}${it.m ? (/биоакт|добавк|,/i.test(it.m) || it.m.length > 60 ? ' · Состав: ' + esc(it.m.length > 140 ? it.m.slice(0, 140) + '…' : it.m) : ' · МНН: ' + esc(it.m)) + (it.g ? ' <span title="МНН определено по названию или бренду">(по названию)</span>' : '') : ''}</small></li>`).join('')}</ul>
          ${shown.length > 60 ? `<p class="muted small">Показаны первые 60 из ${shown.length}. Уточните запрос или выберите форму.</p>` : ''}`
          : '<p class="muted small">В каталоге не найдено. Проверьте написание или поищите по торговому названию.</p>'}
        ${A ? `<p class="muted small">Снимок каталога vivafarm.md от ${esc(A.date)}. МНН и форма выпуска — из карточек товаров на сайте. Отметка «Рецепт» стоит там у препаратов особого учёта; рецептурный статус остальных проверяйте по инструкции. Это не остатки: наличие и цену уточняйте в программе аптеки.</p>` : ''}
      </section>`;
  }

  /* ───────────── Проверка взаимодействий ───────────── */
  let ix = { items: [] };
  const SEV = {
    contra: { label: 'Противопоказано', cls: 'contra', order: 0 },
    high: { label: 'Опасно — нужен врач', cls: 'high', order: 1 },
    mod: { label: 'Значимо — осторожность и контроль', cls: 'mod', order: 2 },
    time: { label: 'Разнести по времени', cls: 'time', order: 3 },
    low: { label: 'Низкий риск — местная форма', cls: 'low', order: 4 }
  };
  const ixFormOf = (text) => { const n = norm(text); const f = (IX.formRe || []).find(([, re]) => re.test(n)); return f ? f[0] : ''; };
  const ixSystemic = (it) => !it.form || (IX.systemic || 'oir').includes(it.form);

  function viewCheck() {
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / <a href="#/drugs">Справочник по МНН</a> / Взаимодействия</div>
        <h1>Проверка взаимодействий</h1>
        ${drugTabs('check')}
        <p class="muted">Добавьте 2–5 препаратов, которые человек принимает или покупает: МНН или торговое название. Лучше выбрать точное название из подсказки — тогда учтётся форма выпуска (таблетки, гель, глазные капли…). Можно добавить алкоголь, грейпфрут, зверобой, молочные продукты.</p>
        <form id="ix-form" class="ix-form" autocomplete="off">
          <input class="search" id="ix-q" list="drug-list" placeholder="Например: варфарин, Нурофен, кларитромицин…" aria-label="Препарат">
          <button class="btn btn--primary">Добавить</button>
        </form>
        <datalist id="drug-list"></datalist>
        <div class="ix-extras">${IX.extras.map((x) => `<button type="button" class="chip" data-ix-add="${esc(x)}">+ ${esc(x)}</button>`).join('')}</div>
        <div id="ix-body" aria-live="polite"></div>
      </div>`;
  }

  function ixGroups(text) {
    const t = ' ' + norm(text) + ' ';
    return Object.keys(IX.groups).filter((g) => IX.groups[g].s.some((stem) => t.includes(norm(stem))));
  }
  const asList = (x) => (Array.isArray(x) ? x : [x]);

  function ixCheck(items) {
    const found = [];
    const seen = new Set();
    const add = (f) => { const k = f.key; if (!seen.has(k)) { seen.add(k); found.push(f); } };
    const triples = [];
    IX.triples.forEach((tr, ti) => {
      const who = tr.g.map((g) => items.findIndex((it) => it.groups.includes(g) && ixSystemic(it)));
      if (who.every((i) => i >= 0) && new Set(who).size >= 2) {
        triples.push(tr);
        add({ key: 'tr' + ti, sev: tr.sev, names: Array.from(new Set(who)).map((i) => items[i].name), t: tr.t, d: tr.d, ref: tr.ref });
      }
    });
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const A = items[i], B = items[j];
        IX.rules.forEach((r, ri) => {
          const ra = asList(r.a), rb = asList(r.b);
          const hit = (ra.some((g) => A.groups.includes(g)) && rb.some((g) => B.groups.includes(g)))
                   || (ra.some((g) => B.groups.includes(g)) && rb.some((g) => A.groups.includes(g)));
          if (!hit) return;
          if (triples.length && r.a === 'raas' && r.b === 'nsaid') return; // уже учтено в «тройном ударе»
          // Форма выпуска: правило по умолчанию касается системных форм; «разнести по времени» — только приёма внутрь
          const ok = (it) => (r.sev === 'time' ? (!it.form || it.form === 'o') : (r.forms ? (!it.form || r.forms.includes(it.form)) : ixSystemic(it)));
          if (ok(A) && ok(B)) {
            add({ key: ri + ':' + i + ':' + j, sev: r.sev, names: [A.name, B.name], t: r.t, d: r.d, ref: r.ref });
          } else if (r.localNote) {
            add({ key: ri + ':' + i + ':' + j, sev: 'low', names: [A.name, B.name], t: r.localNote, d: r.d, ref: r.ref });
          }
        });
        Object.keys(IX.duplicates).forEach((g) => {
          if (A.groups.includes(g) && B.groups.includes(g) && ixSystemic(A) && ixSystemic(B)) {
            const dup = IX.duplicates[g];
            add({ key: 'dup' + g + i + j, sev: dup.sev, names: [A.name, B.name], t: dup.t, d: dup.d, ref: dup.ref });
          }
        });
        // Одно и то же действующее вещество в двух препаратах (по МНН из карточек каталога)
        const same = ixSameMnn(A, B);
        if (same && ixSystemic(A) && ixSystemic(B) && !found.some((f) => f.key.startsWith('dup') && f.names.includes(A.name) && f.names.includes(B.name))) {
          add({ key: 'mnn' + i + j, sev: 'high', names: [A.name, B.name], t: `В обоих препаратах ${same} — двойная доза одного вещества, риск передозировки.`, d: 'Оставить один препарат; если оба назначены врачом — уточнить у врача.', ref: 'consult/4' });
        }
        const sa = A.groups.includes('sorbent'), sb = B.groups.includes('sorbent');
        const other = sa ? B : A;
        if (sa !== sb && (!other.form || other.form === 'o')) add({ key: 'sorb' + i + j, sev: 'time', names: [A.name, B.name], t: 'Сорбент снижает всасывание других лекарств.', d: 'Интервал не менее 1,5–2 часов.', ref: 'interactions/4' });
      }
    }
    return found.sort((x, y) => SEV[x.sev].order - SEV[y.sev].order);
  }

  // Составные МНН: «Парацетамол + Кофеин», синонимы через «/» («Метамизол натрия/Анальгин»)
  const MNN_SKIP = /аскорбин|витамин|ментол|глицер|натрия хлорид|вода|глюкоз|декстроз|сахар|экстракт|масло|кальци|магни|цинк/;
  const mnnParts = (m) => (m && m.length <= 100 && !/биоакт|добавк/i.test(m) ? m.split(/\s*\+\s*/) : [])
    .map((p) => p.split('/').map((x) => norm(x).replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim()).filter((x) => x.length > 3 && !MNN_SKIP.test(x)))
    .filter((p) => p.length);
  function ixSameMnn(A, B) {
    const pa = mnnParts(A.mnn), pb = mnnParts(B.mnn);
    for (const a of pa) for (const b of pb) if (a.some((x) => b.includes(x))) return a[0].charAt(0).toUpperCase() + a[0].slice(1);
    return '';
  }

  function renderCheck() {
    const box = document.getElementById('ix-body');
    if (!box) return;
    const items = ix.items;
    const chips = items.map((it, k) => `<span class="ix-chip ${it.groups.length || it.low ? '' : 'ix-chip--unknown'}">${esc(it.name)}
      <small>${it.groups.length ? esc(it.groups.map((g) => IX.groups[g].name).join(', ')) : it.low ? 'значимых взаимодействий обычно нет' : 'нет в базе — проверьте инструкцию'}</small>
      <select class="ix-form-sel" data-ix-form="${k}" aria-label="Форма выпуска ${esc(it.name)}">${Object.entries(IX.formNames).map(([c, l]) => `<option value="${c}" ${it.form === c ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      ${it.groups.length && !ixSystemic(it) ? '<small class="ix-local">Местная форма: системные взаимодействия маловероятны</small>' : ''}
      <button type="button" class="link-btn" data-ix-del="${k}" aria-label="Убрать ${esc(it.name)}">×</button></span>`).join('');
    let res = '';
    if (items.length < 2) {
      res = '<p class="muted small">Добавьте ещё хотя бы один препарат.</p>';
    } else {
      const f = ixCheck(items);
      res = f.length ? `<ul class="ix-list">${f.map((x) => `
        <li class="ix-item ix-item--${SEV[x.sev].cls}">
          <span class="ix-sev">${SEV[x.sev].label}</span>
          <b>${x.names.map(esc).join(' + ')}</b>
          <p>${esc(x.t)}</p>
          <p class="ix-do"><b>Что делать:</b> ${esc(x.d)}</p>
          ${x.ref ? `<a class="small" href="#/lesson/${x.ref}">Подробнее в уроке Академии →</a>` : ''}
        </li>`).join('')}</ul>`
        : (() => {
          const unknown = items.filter((it) => !it.groups.length && !it.low);
          const list = (unknown.length ? unknown : items).map((it) => `<a href="${esc(DRUG_SOURCES[0].url(it.name))}" target="_blank" rel="noopener">${esc(it.name)} в Видале ↗</a>`).join(', ');
          return `<div class="ix-none"><b>В базе Академии значимых взаимодействий между этими препаратами не найдено.</b>
           <p class="muted small">${unknown.length ? `Не распознаны: ${unknown.map((it) => esc(it.name)).join(', ')} — для них проверьте раздел «Взаимодействие» в инструкции или справочник: ${list}.`
             : `База охватывает важные для первого стола сочетания, но не все. При сомнении сверьтесь с инструкцией: ${list}.`}</p></div>`;
        })();
    }
    box.innerHTML = `${items.length ? `<div class="ix-chips">${chips}</div>
      <button type="button" class="link-btn small" data-ix-clear>Очистить список</button>` : ''}
      <section class="drug-sec">${res}</section>
      <p class="muted small">Проверка опирается на ${IX.rules.length + IX.triples.length + Object.keys(IX.duplicates).length} правил из курсов Академии и не заменяет инструкцию и решение врача. Если препарат назначен врачом — не отменяйте его, а посоветуйте обсудить сочетание с врачом.</p>`;
  }

  async function initCheck() {
    renderCheck();
    await loadAssortment();
    const dl = document.getElementById('drug-list');
    if (dl && window.ASSORTMENT) {
      // МНН и точные названия из каталога (по названию определяется форма выпуска)
      const mnn = Array.from(new Set(window.ASSORTMENT.rows.map((r) => r[3]).filter((m) => m && m.length < 60))).sort((a, b) => a.localeCompare(b, 'ru'));
      const names = window.ASSORTMENT.rows.filter((r) => r[3] || r[4]).map((r) => r[0]);
      dl.innerHTML = mnn.concat(names).map((m) => `<option value="${esc(m)}">`).join('');
    }
  }

  function ixAdd(name) {
    name = String(name || '').trim().slice(0, 120);
    if (!name || ix.items.length >= 8 || ix.items.some((it) => norm(it.name) === norm(name))) return;
    // Торговое название из каталога → добавляем МНН для распознавания
    let text = name;
    let form = ixFormOf(name);
    let mnn = '';
    const A = window.ASSORTMENT;
    if (A) {
      const nn = norm(name);
      const row = A.rows.find((r) => norm(r[0]) === nn) || A.rows.find((r) => norm(r[0]).startsWith(nn));
      if (row) {
        if (row[3]) { text += ' ' + row[3]; mnn = row[3]; }
        if (!form && row[4] && norm(row[0]) === nn) form = row[4];
      }
    }
    const groups = ixGroups(text);
    const t = ' ' + norm(text) + ' ';
    const low = !groups.length && (IX.low || []).some((stem) => t.includes(norm(stem)));
    ix.items.push({ name, groups, low, form, mnn });
    renderCheck();
  }

  /* ───────────── Афиша мероприятий ───────────── */
  let evs = { data: null };
  const TZ = 'Europe/Chisinau';
  const evDay = (ts) => new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', timeZone: TZ });
  const evMonth = (ts) => new Date(ts).toLocaleDateString('ru-RU', { month: 'short', timeZone: TZ }).replace('.', '');
  const evTime = (ts) => new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
  const evWeekday = (ts) => new Date(ts).toLocaleDateString('ru-RU', { weekday: 'long', timeZone: TZ });
  const evFull = (ts) => new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: TZ }) + ', ' + evTime(ts);

  function viewEvents() {
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Афиша</div>
        <div class="section__head"><div><h1 style="margin:0">Афиша</h1>
          <p>Лекции, вебинары и встречи для сотрудников Вивафарм. Записывайтесь — бот напомнит в Telegram накануне и за час до начала.</p></div>
          ${isEditor() ? '<button class="btn btn--primary btn--sm" data-ev-new>+ Мероприятие</button>' : ''}</div>
        <div id="ev-body"><p class="muted">Загружаем афишу…</p></div>
      </div>`;
  }

  async function loadEvents() {
    try {
      evs.data = await call('events');
    } catch (e) {
      const b = document.getElementById('ev-body');
      if (b) b.innerHTML = formError(e.message);
      return;
    }
    renderEvents();
  }

  // Ближайшее мероприятие на главной
  async function loadHomeEvent() {
    const box = document.getElementById('home-event');
    if (!box) return;
    try {
      evs.data = await call('events');
    } catch (e) { return; }
    const next = evs.data.upcoming.filter((e) => e.startsAt > Date.now())[0];
    if (!next || !document.getElementById('home-event')) return;
    box.hidden = false;
    box.innerHTML = `<div class="section__head"><div><h2>Ближайшее мероприятие</h2></div><a href="#/events">Вся афиша →</a></div>
      ${eventCard(next, false)}${tgBanner(evs.data.telegram, 'home')}`;
  }

  function tgBanner(tg, where) {
    if (!tg || !tg.bot || tg.linked) return '';
    return `<div class="tg-banner"><span aria-hidden="true">✈️</span><div class="grow"><b>Получайте напоминания в Telegram</b>
      <small>${where === 'events' ? 'Подключите бота — он напомнит о мероприятиях, на которые вы записались, и сообщит о новых тестах.' : 'Бот сообщит о новых тестах и мероприятиях и напомнит о записи.'}</small></div>
      <button class="btn btn--primary btn--sm" data-tg-link>Подключить</button></div>`;
  }

  function eventCard(e, past) {
    const full = e.capacity > 0 && e.registered >= e.capacity && !e.mine;
    const started = e.startsAt <= Date.now();
    let action = '';
    if (!past && !started) {
      action = e.mine
        ? `<span class="badge badge--done">Вы записаны ✓</span><button class="link-btn" data-ev-reg="${e.id}" data-on="0">Отменить запись</button><span class="ev-cancel-note small">${EVENT_CANCEL_NOTE}</span>`
        : full ? '<span class="badge badge--warn">Мест нет</span>'
        : `<button class="btn btn--primary btn--sm" data-ev-reg="${e.id}" data-on="1">Записаться</button>`;
    }
    return `
      <article class="ev-card${past ? ' ev-card--past' : ''}">
        <div class="ev-date" aria-hidden="true"><b>${evDay(e.startsAt)}</b><span>${evMonth(e.startsAt)}</span><small>${evTime(e.startsAt)}</small></div>
        <div class="ev-body">
          <div class="meta"><span>${esc(evWeekday(e.startsAt))}, ${evFull(e.startsAt)}</span>${e.duration ? `<span>${e.duration} мин</span>` : ''}${e.place ? `<span>📍 ${esc(e.place)}</span>` : ''}</div>
          <h3>${esc(e.title)}</h3>
          ${e.speaker ? `<p class="ev-speaker">${esc(e.speaker)}</p>` : ''}
          ${e.description ? `<p class="muted small">${esc(e.description)}</p>` : ''}
          ${e.mine && e.link && e.link !== 'after' ? `<p class="small">🔗 Ссылка для подключения: <a href="${esc(e.link)}" target="_blank" rel="noopener">${esc(e.link)}</a></p>`
            : e.link === 'after' && !past ? '<p class="muted small">🔗 Ссылка для подключения появится после записи.</p>' : ''}
          <div class="ev-actions">
            ${action}
            <span class="muted small">Записались: ${e.registered}${e.capacity ? ` из ${e.capacity}` : ''}</span>
            ${canViewAdmin() ? `<button class="link-btn" data-ev-list="${e.id}">Список</button>` : ''}
            ${isEditor() ? `<button class="link-btn" data-ev-edit="${e.id}">Изменить</button><button class="link-btn" data-ev-delete="${e.id}">Удалить</button>` : ''}
          </div>
        </div>
      </article>`;
  }

  function renderEvents() {
    const box = document.getElementById('ev-body');
    if (!box || !evs.data) return;
    const d = evs.data;
    box.innerHTML = `
      ${tgBanner(d.telegram, 'events')}
      ${d.upcoming.length ? `<div class="ev-list">${d.upcoming.map((e) => eventCard(e, false)).join('')}</div>`
        : `<div class="empty">Ближайших мероприятий пока нет.${isEditor() ? ' Нажмите «+ Мероприятие».' : ' Мы сообщим, когда появятся новые.'}</div>`}
      ${d.past.length ? `<details class="ev-past"><summary>Прошедшие мероприятия (${d.past.length})</summary><div class="ev-list">${d.past.map((e) => eventCard(e, true)).join('')}</div></details>` : ''}`;
  }

  function openEventForm(e) {
    const isNew = !e;
    e = e || { id: 0, title: '', speaker: '', description: '', place: '', link: '', local: '', duration: 60, capacity: 0 };
    modal.innerHTML = `
      <form id="event-form" class="modal__body">
        <h2>${isNew ? 'Новое мероприятие' : 'Мероприятие'}</h2>
        <input type="hidden" name="id" value="${e.id}">
        <div class="field"><label for="ev-title">Тема</label><input id="ev-title" name="title" required maxlength="200" value="${esc(e.title)}"></div>
        <div class="field"><label for="ev-speaker">Спикер</label><input id="ev-speaker" name="speaker" maxlength="200" value="${esc(e.speaker)}" placeholder="например, врач Иванова Анна Сергеевна"></div>
        <div class="field-row">
          <div class="field"><label for="ev-local">Дата и время (Тирасполь)</label><input id="ev-local" name="local" type="datetime-local" required value="${esc(e.local)}"></div>
          <div class="field"><label for="ev-duration">Длительность, мин</label><input id="ev-duration" name="duration" type="number" min="0" max="600" value="${e.duration}"></div>
        </div>
        <div class="field-row">
          <div class="field"><label for="ev-place">Место</label><input id="ev-place" name="place" maxlength="200" value="${esc(e.place)}" placeholder="адрес или «Онлайн, Zoom»"></div>
          <div class="field"><label for="ev-capacity">Мест (0 — без ограничений)</label><input id="ev-capacity" name="capacity" type="number" min="0" value="${e.capacity}"></div>
        </div>
        <div class="field"><label for="ev-link">Ссылка для подключения (видна только записавшимся)</label><input id="ev-link" name="link" maxlength="300" value="${esc(e.adminLink != null ? e.adminLink : e.link === 'after' ? '' : e.link)}" placeholder="https://…"></div>
        <div class="field"><label for="ev-desc">Описание</label><textarea id="ev-desc" name="description" rows="3" maxlength="3000">${esc(e.description)}</textarea></div>
        <label class="check"><input type="checkbox" name="announce" data-ev-announce ${isNew ? 'checked' : ''}> ${isNew ? 'Сообщить в Telegram' : 'Разослать в Telegram ещё раз (например, добавили ссылку или перенесли)'}</label>
        <fieldset class="ev-send" ${isNew ? '' : 'hidden'}>
          <div class="field"><label for="ev-note">Комментарий к сообщению</label><textarea id="ev-note" name="note" rows="2" maxlength="1000" placeholder="${isNew ? 'необязательно' : 'например: «Добавили ссылку для подключения — ждём вас!»'}"></textarea></div>
          <label class="check"><input type="checkbox" name="withLink" ${isNew ? '' : 'checked'}> Вставить в сообщение ссылку для подключения</label>
          <div class="field"><label for="ev-aud">Кому</label><select id="ev-aud" name="audience">
            <option value="all">Всем, кто подключил Telegram-бота</option>
            <option value="regs">Только записавшимся на это мероприятие</option></select></div>
        </fieldset>
        <div class="form-msg"></div>
        <div class="btn-row"><button class="btn btn--primary">Сохранить</button><button type="button" class="btn btn--ghost" data-close>Отмена</button></div>
      </form>`;
    modal.showModal();
  }

  async function openEventList(id) {
    const e = evs.data.upcoming.concat(evs.data.past).find((x) => x.id === id);
    modal.innerHTML = `<div class="modal__body"><h2>Записались</h2><p class="muted">${esc(e.title)} · ${evFull(e.startsAt)}</p><div id="ev-people"><p class="muted">Загружаем…</p></div>
      <div class="btn-row"><button type="button" class="btn btn--ghost" data-ev-csv="${id}" hidden>Скачать в Excel для подписей</button><button type="button" class="btn btn--ghost" data-close>Закрыть</button></div></div>`;
    modal.showModal();
    try {
      const r = await call('event_regs&id=' + id);
      modal.peopleList = r.people;
      modal.eventTitle = `${e.title} (${evFull(e.startsAt)})`;
      modal.eventName = e.title;
      modal.eventWhen = evFull(e.startsAt) + (e.place ? ' · ' + e.place : '');
      document.getElementById('ev-people').innerHTML = r.people.length
        ? `<ol class="ev-people">${r.people.map((p) => `<li><b>${esc(p.name)}</b> <small class="muted">${esc(p.branch || '')}${p.tg ? ' · Telegram ✓' : ''}</small></li>`).join('')}</ol>`
        : '<p class="muted">Пока никто не записался.</p>';
      if (r.people.length) modal.querySelector('[data-ev-csv]').hidden = false;
    } catch (err) { document.getElementById('ev-people').innerHTML = formError(err.message); }
  }

  async function connectTelegram() {
    try {
      const r = await call('tg_status');
      if (r.linked) { toast('Telegram уже подключён'); return; }
      if (!r.link) { toast('Бот пока не настроен администратором'); return; }
      window.open(r.link, '_blank', 'noopener');
      toast('Нажмите «Старт» в Telegram — и уведомления подключатся');
    } catch (e) { toast(e.message); }
  }

  async function renderTgPanel() {
    const box = document.getElementById('tg-panel');
    if (!box) return;
    try {
      const r = await call('tg_status');
      if (!r.bot) { box.remove(); return; }
      box.innerHTML = r.linked
        ? `<p class="small"><b>Telegram подключён ✓</b><br><span class="muted">Сюда приходят новые тесты, анонсы и напоминания о мероприятиях.</span></p>
           <button class="btn btn--ghost btn--sm btn--block" data-tg-unlink>Отключить</button>`
        : `<p class="small"><b>Уведомления в Telegram</b><br><span class="muted">Новые тесты, анонсы мероприятий и напоминания о записи.</span></p>
           <a class="btn btn--primary btn--sm btn--block" href="${esc(r.link)}" target="_blank" rel="noopener">Подключить Telegram</a>
           <p class="muted small">Откроется бот @${esc(r.bot)} — нажмите «Старт». Затем обновите эту страницу.</p>`;
    } catch (e) { box.remove(); }
  }

  /* ───────────── Иллюстрированные кейсы: карточка на главной ───────────── */
  // Новые кейсы добавляются в начало списка; на главной показывается самый свежий
  const CASES = [
    { course: 'revyline_sales', lesson: 7, title: 'Пять вопросов вместо «Я подумаю»', img: 'comics/rv-dumayu-1.webp', text: 'Покупатель уходит «подумать» после цены и килопаскалей. Как пять вопросов о человеке превращают цифры в точный подбор, а возражения — в доверие.' },
    { course: 'revyline_irrigators', lesson: 9, title: '«Ирригатор не работает!» — не включайте', img: 'comics/rv-polomka-1.webp', text: 'Течёт сбоку, струя пропала. Красный стоп, сухой чек-лист и тест чистой водой: как отличить ошибку запуска от поломки.' },
    { course: 'revyline_irrigators', lesson: 8, title: 'Как выбрать ирригатор и не навредить', img: 'comics/rv-irrigator-1.webp', text: 'Мама подростка с брекетами просит ирригатор. Пять вопросов, противопоказания, совместимые насадки и первый запуск на минимуме.' },
    { course: 'revyline_electric', lesson: 6, title: 'Почему одна электрощётка дороже другой', img: 'comics/rv-shchetka-1.webp', text: 'Две почти одинаковые коробки — за что доплачивать? Ход головки, датчик нажима, питание и насадки.' },
    { course: 'ortho_spine', lesson: 5, title: 'Как подобрать изделия «Крейт» без ошибок', img: 'comics/kreit-1.webp', text: 'Наставник и стажёр разбирают колено, голеностоп, спину, бандажи, компрессию и стельки: пять проверок перед продажей и четыре теста с ответами.' },
    { course: 'brand_818', lesson: 7, title: 'Стажёр Артём учится подбирать линию 8.1.8', img: 'comics/818-1.webp', text: 'Наставник показывает два фильтра подбора — возраст и тип кожи — и три правила, которые делают консультацию профессиональной, а не рекламной.' },
    { course: 'melatonin', lesson: 1, title: 'Почему мелатонин переводит часы, а не усыпляет', img: 'comics/melatonin-1.webp', text: 'Покупатель просит «мелатонин посильнее». Как провизор за 5 страниц разбирается в причине и что советует.' }
  ];
  function caseHome() {
    const k = CASES[0];
    const c = k && findCourse(k.course);
    if (!c) return '';
    const url = `#/lesson/${k.course}/${k.lesson}`;
    return `<div class="today-card today-full case-card">
      <a class="case-card__img" href="${url}" aria-hidden="true" tabindex="-1"><img src="${k.img}" alt="" width="1600" height="900" loading="lazy"></a>
      <div class="case-card__body"><h2>Иллюстрированный кейс</h2><h3>${esc(k.title)}</h3><p class="muted small">${esc(k.text)}</p>
        <div class="btn-row"><a class="btn btn--primary btn--sm" href="${url}">Смотреть кейс</a><a class="btn btn--ghost btn--sm" href="#/course/${c.id}">${isPassed(c) ? 'Курс пройден ✓' : 'Тест по теме'}</a></div></div>
    </div>`;
  }

  /* ───────────── Учебные материалы (презентации PDF) ───────────── */
  let mats = { list: null, cat: 'all', q: '' };
  // Встроенные материалы: файлы лежат в репозитории (academy/catalogs/) и видны всем сотрудникам вместе с загруженными
  const STATIC_MATS = [
    { id: 's-mixit-makeup', file: 'catalogs/mixit-make-up.pdf', type: 'pdf', title: 'MIXIT Make Up — каталог декоративной косметики', brand: 'MIXIT', category: 'beauty', size: 6272012, added: Date.UTC(2026, 11, 11),
      description: 'Глаза: тушь для ресниц — 38 Degrees, Foxy Eyes, Volumizing Touch, Glam Doll Lash, LashLust Volume Max; подводка; каджал; жидкие тени Sparkle и Matte; палетки теней (тени для век). Брови: карандаши Perfect Slim Line и Brow Sculpting, гели для бровей. Лицо: праймер Radiant Primer 10 in 1; тональные основы (тональный крем) Only Matte и Blazy Look; консилер All-Day Flawless Fix; пудры; румяна, скульптор, хайлайтеры, стики, палетка Beauty Contour; матирующие салфетки; фиксирующие спреи; хайлайтер для тела. Губы: помада Lipstick Balm и Powder Lipstick; блеск для губ, тинт Jelly Lasting, карандаши для губ, бальзамы Soft Kiss Therapy. Аксессуары: кисти Multi Brush Set 4 in 1, спонж.' },
    { id: 's-818-vse-linii', file: 'catalogs/818-beauty-formula-vse-linii.pdf', type: 'pdf', title: '8.1.8 Beauty Formula — презентация «Все линии»', brand: '8.1.8 Beauty Formula', category: 'beauty', size: 9391417, added: Date.UTC(2026, 11, 15),
      description: 'Косметика для чувствительной кожи с защитой от стресса (Stress Block Complex), «Протек». Линии: B. Vitamin 25+, B. Hyaluronic 35+ (гиалуроновая кислота), B. Collagen 45+ (коллаген), B. Pure (жирная проблемная кожа, акне), B. Moisture (сухая кожа, церамиды), B. Sun (солнцезащитный крем SPF 50, детский), B. Panthenol (пантенол, ожоги), B. Thermal (термальная вода), B. Strong Hair (шампунь, выпадение волос, перхоть), B. Fresh (дезодорант), B. Health (витамины, биотин), B. Anti Pigment (пигментация), B. Enzyme (энзимная пудра), B. AHA-Acids (кислоты, пилинг). Курс «8.1.8 Beauty Formula: все линии бренда».' },
    { id: 's-818-kratko', file: 'catalogs/818-beauty-formula-kratko.pdf', type: 'pdf', title: '8.1.8 Beauty Formula — все линии кратко (таблица)', brand: '8.1.8 Beauty Formula', category: 'beauty', size: 428804, added: Date.UTC(2026, 11, 15),
      description: 'Шпаргалка на 2 страницы: ассортимент, тип кожи, возраст, действие, основной и трендовые компоненты, срок годности и цвет упаковки линий Hyaluronic, Collagen, Vitamin, Pure, Moisture, Thermal, Sun, пантенол, Fresh, Strong Hair.' },
    { id: 's-818-rukovodstvo', file: 'catalogs/818-rukovodstvo-po-prodazham.pdf', type: 'pdf', title: '8.1.8 Beauty Formula — практическое руководство по аптечным продажам', brand: '8.1.8 Beauty Formula', category: 'beauty', size: 3841895, added: Date.UTC(2026, 11, 15, 12),
      description: '30 слайдов: концепция 8.1.8, алгоритм консультации из 5 шагов, скрипты и работа с возражениями по линиям Hyaluronic, Collagen, Vitamin, Pure, Moisture, Anti Pigment, Sun, Panthenol; допродажа к лекарствам (ретиноиды, антигистаминные, капли для глаз), сводная матрица подбора, 5 практических кейсов, памятка первостольника. Поправки к слайдам — в 6-м уроке курса «8.1.8 Beauty Formula».' },
    { id: 's-ochki-pamyatka', file: 'catalogs/ochki-dlya-chteniya-pamyatka.pdf', type: 'pdf', title: 'Готовые очки для чтения — памятка у витрины', brand: '', category: 'practice', size: 53306, added: Date.UTC(2026, 11, 21, 12),
      description: 'Одна страница для печати: пять вопросов покупателю, с каких диоптрий начинать примерку, как выбрать силу очков, «красные флаги» и кого направлять в салоны ВиваОптика, что сказать при продаже. К курсу «Готовые очки для чтения».' },
    { id: 's-bioderma-prezentaciya', file: 'catalogs/bioderma-prezentaciya.pdf', type: 'pdf', title: 'Bioderma — итоговая презентация для фармацевтов', brand: 'Bioderma', category: 'beauty', size: 6193284, added: Date.UTC(2026, 11, 18, 12),
      description: '83 слайда: Atoderm, Sensibio, Sébium, Hydrabio, Cicabio, Pigmentbio, Photoderm, ABCDerm и Nodé — вопросы покупателю, карты гамм, алгоритмы «за 30 секунд», шпаргалки и красные флаги. Разобрана в пяти курсах раздела Bioderma.' },
    { id: 's-revyline-posobie', file: 'catalogs/revyline-posobie-irrigatory-i-shchetki.pdf', type: 'pdf', title: 'Revyline — практическое пособие: ирригаторы и электрические щётки', brand: 'Revyline', category: 'oral', size: 227706, added: Date.UTC(2026, 11, 15, 14),
      description: '34 страницы: консультация и границы рекомендаций, первый запуск ирригатора, указатель и карточки 24 ирригаторов и 23 щёток (особенности, первый запуск, что уточнить), техника чистки, насадки и частые вопросы, практикум у первого стола, самопроверка с ответами. Модели в указателе кликабельны.' },
    { id: 's-revyline-irrigatory', file: 'catalogs/revyline-irrigatory-prezentaciya.pdf', type: 'pdf', title: 'Ирригаторы Revyline — презентация для первого стола', brand: 'Revyline', category: 'oral', size: 4942951, added: Date.UTC(2026, 11, 15, 14),
      description: '30 слайдов: зачем ирригатор, давление и пульсация, стационарные и портативные, разбор RL 450 Neo, RL 640 Neo, RL 630 Neo, SWIT RL 460, D.Fresh DF3000, алгоритм для клиента, насадки, жидкости, 3 вопроса для подбора, практикум и тест. Поправки к слайдам — в последнем уроке курса «Revyline: ирригаторы».' },
    { id: 's-revyline-shchetki', file: 'catalogs/revyline-elektricheskie-shchetki-prezentaciya.pdf', type: 'pdf', title: 'Электрические звуковые щётки Revyline — презентация', brand: 'Revyline', category: 'oral', size: 4918174, added: Date.UTC(2026, 11, 15, 14),
      description: '30 слайдов: как работает звуковая щётка, режимы и умные функции, RL 060 и RL 075 (в т. ч. Dr. Baburov), детская линейка от RL 025 до RL 095 Voice, техника, брекеты, насадки и совместимость, практикум и тест. Поправки к слайдам — в 5-м уроке курса «Revyline: электрические зубные щётки».' }
  ];
  const withStatic = (list) => list.concat(STATIC_MATS.filter((s) => !list.some((m) => m.id === s.id))).sort((a, b) => b.added - a.added);
  const matUrl = (m, dl, orig) => (m.file ? `${m.file}?v=${encodeURIComponent(window.APP_VERSION || '')}` : `${API}?action=material_file&id=${m.id}${dl ? '&dl=1' : ''}${orig ? '&orig=1' : ''}`);
  const isPpt = (m) => m.type === 'pptx' || m.type === 'ppt';
  const isVideo = (m) => m.type === 'video';
  // PowerPoint без готовой PDF-копии можно только скачать; с копией — открыть в браузере, как PDF
  const pptOnly = (m) => isPpt(m) && !m.pdf;
  const matType = (m) => (isVideo(m) ? 'ВИДЕО' : isPpt(m) ? 'PPT' : 'PDF');
  const matOpen = (m) => (isVideo(m) ? `href="${matUrl(m)}" data-play="${m.id}"`
    : pptOnly(m) ? `href="${matUrl(m, true)}"` : `href="${matUrl(m)}" target="_blank" rel="noopener"`);

  // Ссылка на видео → адрес встроенного плеера (Google Диск, YouTube, Vimeo); '' — плеер не встраивается
  function videoEmbed(link) {
    let u;
    try { u = new URL(link); } catch (err) { return ''; }
    const h = u.hostname.replace(/^www\./, '');
    let m;
    if (h === 'drive.google.com' && (m = u.pathname.match(/\/file\/d\/([\w-]+)/))) return `https://drive.google.com/file/d/${m[1]}/preview`;
    if (h === 'drive.google.com' && u.searchParams.get('id')) return `https://drive.google.com/file/d/${encodeURIComponent(u.searchParams.get('id'))}/preview`;
    if ((h === 'youtube.com' || h === 'm.youtube.com') && u.searchParams.get('v')) return `https://www.youtube.com/embed/${encodeURIComponent(u.searchParams.get('v'))}`;
    if ((h === 'youtube.com' || h === 'm.youtube.com') && (m = u.pathname.match(/^\/(shorts|embed|live)\/([\w-]+)/))) return `https://www.youtube.com/embed/${m[2]}`;
    if (h === 'youtu.be' && (m = u.pathname.match(/^\/([\w-]+)/))) return `https://www.youtube.com/embed/${m[1]}`;
    if (h === 'vimeo.com' && (m = u.pathname.match(/^\/(\d+)/))) return `https://player.vimeo.com/video/${m[1]}`;
    return '';
  }
  const linkHost = (link) => { try { const h = new URL(link).hostname.replace(/^www\./, ''); return /drive\.google/.test(h) ? 'Google Диск' : /youtu/.test(h) ? 'YouTube' : h; } catch (err) { return 'ссылка'; } };
  const videoMeta = (m) => (m.link ? `Видео · ${linkHost(m.link)}` : `Видео · ${fileSize(m.size)}`);

  // Видео смотрим прямо на сайте, в окне поверх страницы
  function openVideo(id) {
    const m = (mats.list || []).find((x) => x.id === id);
    if (!m) return;
    const embed = m.link ? videoEmbed(m.link) : '';
    if (m.link && !embed) { window.open(m.link, '_blank', 'noopener'); return; }
    modal.innerHTML = `
      <div class="modal__body modal__body--video">
        <h2>${esc(m.title)}</h2>
        ${m.link ? `<div class="mat-frame"><iframe src="${esc(embed)}" title="${esc(m.title)}" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`
          : `<video class="mat-video" src="${matUrl(m)}" controls autoplay playsinline preload="metadata"></video>`}
        <div class="btn-row">${m.link ? `<a class="btn btn--ghost btn--sm" href="${esc(m.link)}" target="_blank" rel="noopener">Открыть на ${esc(linkHost(m.link))} ↗</a>` : `<a class="btn btn--ghost btn--sm" href="${matUrl(m, true)}">Скачать видео (${fileSize(m.size)})</a>`}<button type="button" class="btn btn--ghost btn--sm" data-close>Закрыть</button></div>
        ${m.link && /drive\.google/.test(m.link) ? '<p class="muted small">Если видео не открывается, на Google Диске должен быть включён доступ «Все, у кого есть ссылка». Большой ролик Google Диск может обрабатывать до часа после загрузки.</p>' : ''}
      </div>`;
    modal.addEventListener('close', () => { modal.innerHTML = ''; }, { once: true });
    modal.showModal();
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-play]');
    if (!a) return;
    e.preventDefault();
    openVideo(Number(a.dataset.play));
  });
  // Ссылка «в Материалах» с готовым поиском: <a href="#/materials" data-mat-q="…">
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-mat-q]');
    if (a) { mats.q = a.dataset.matQ; mats.cat = 'all'; }
  });
  const fileSize = (b) => b >= 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} МБ` : `${Math.max(1, Math.round(b / 1024))} КБ`;

  function viewMaterials() {
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Учебные материалы</div>
        <div class="section__head"><div><h1 style="margin:0">Учебные материалы</h1>
          <p>Презентации и обучающие видео брендов и тренингов в исходном виде. Откройте для просмотра на сайте или скачайте; у презентаций PowerPoint можно скачать и оригинал.</p></div>
          ${isEditor() ? '<button class="btn btn--primary btn--sm" data-mat-new>+ Загрузить презентацию</button>' : ''}</div>
        <input class="search" id="mat-q" type="search" placeholder="Поиск: бренд, тема, продукт…" value="${esc(mats.q)}" aria-label="Поиск материалов">
        <div class="filters" id="mat-cats" role="group" aria-label="Направления"></div>
        <div class="mat-grid" id="mat-grid"><p class="muted">Загружаем материалы…</p></div>
      </div>`;
  }

  async function loadMaterials() {
    try {
      mats.list = withStatic((await call('materials')).materials);
    } catch (e) {
      const g = document.getElementById('mat-grid');
      if (g) g.innerHTML = formError(e.message);
      return;
    }
    renderMaterials();
    fillOrtho();
  }

  function renderMaterials() {
    const grid = document.getElementById('mat-grid');
    if (!grid || !mats.list) return;
    const all = isConsultant() ? mats.list.filter(consMatOk) : mats.list;
    const used = Array.from(new Set(all.map((m) => m.category).filter((k) => CATEGORIES[k])));
    if (mats.cat !== 'all' && !used.includes(mats.cat)) mats.cat = 'all';
    document.getElementById('mat-cats').innerHTML = used.length > 1 ? [['all', 'Все']].concat(used.map((k) => [k, CATEGORIES[k]]))
      .map(([k, v]) => `<button class="chip" data-mat-cat="${k}" aria-pressed="${mats.cat === k}">${esc(v)}</button>`).join('') : '';
    // Каждое слово запроса ищется по основе (без окончания): «выпадение» найдёт «выпадения»
    const words = mats.q.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
      .map((w) => (w.length > 5 ? w.slice(0, w.length - 2) : w));
    const list = all.filter((m) => {
      if (mats.cat !== 'all' && m.category !== mats.cat) return false;
      const hay = (m.title + ' ' + m.brand + ' ' + m.description + ' ' + (CATEGORIES[m.category] || '')).toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    if (!mats.list.length) {
      grid.innerHTML = `<div class="empty">Материалов пока нет.${isEditor() ? ' Нажмите «+ Загрузить презентацию».' : ''}</div>`;
      return;
    }
    grid.innerHTML = list.length ? list.map(matCard).join('') : '<div class="empty">Ничего не найдено. Попробуйте другой запрос.</div>';
  }

  // Карточка материала: страница «Материалы» и раздел «Ортопедия»
  function matCard(m) {
    const c = m.course && findCourse(m.course);
      return `
        <article class="mat-card">
          <a class="mat-cover${isPpt(m) ? ' mat-cover--ppt' : ''}${isVideo(m) ? ' mat-cover--video' : ''}" ${matOpen(m)} aria-label="Открыть «${esc(m.title)}»">
            ${isVideo(m) ? '<span class="mat-cover__play" aria-hidden="true">▶</span>' : ''}
            <span class="mat-cover__type">${matType(m)}</span><span class="mat-cover__brand">${esc(m.brand || CATEGORIES[m.category] || 'Вивафарм')}</span>
          </a>
          <div class="mat-body">
            <div class="meta">${m.category && CATEGORIES[m.category] ? `<span>${esc(CATEGORIES[m.category])}</span>` : ''}<span>${m.link ? esc(linkHost(m.link)) : fileSize(m.pdf ? m.pdfSize : m.size)}</span><span>${formatDate(m.added)}</span>${isNew(m.added) ? NEW_BADGE : ''}</div>
            <h3>${esc(m.title)}</h3>
            ${m.description ? `<p class="muted small">${esc(m.description)}</p>` : ''}
            <div class="btn-row">
              ${isVideo(m) ? `<button type="button" class="btn btn--primary btn--sm" data-play="${m.id}">▶ Смотреть</button>
              ${m.link ? `<a class="btn btn--ghost btn--sm" href="${esc(m.link)}" target="_blank" rel="noopener">${esc(linkHost(m.link))} ↗</a>` : `<a class="btn btn--ghost btn--sm" href="${matUrl(m, true)}">Скачать</a>`}` : pptOnly(m) ? `<a class="btn btn--primary btn--sm" href="${matUrl(m, true)}" title="Откроется в PowerPoint; на телефоне — в приложении PowerPoint или Google Презентации">Скачать PowerPoint</a>`
                : `<a class="btn btn--primary btn--sm" href="${matUrl(m)}" target="_blank" rel="noopener">Открыть</a>
              <a class="btn btn--ghost btn--sm" href="${matUrl(m, true)}"${m.file ? ` download="${esc(m.title)}.pdf"` : ''}>Скачать</a>`}
              ${c ? `<a class="btn btn--ghost btn--sm" href="#/course/${c.id}">${isPassed(c) ? 'Курс пройден ✓' : 'Тест по теме'}</a>` : ''}
            </div>
            ${isPpt(m) && m.pdf ? `<p class="mat-orig small"><a href="${matUrl(m, true, true)}">Оригинал PowerPoint (${fileSize(m.size)})</a></p>` : ''}
            ${pptOnly(m) && m.converting ? `<p class="muted small">Готовим версию для просмотра на сайте — обычно несколько минут.${isEditor() ? ` <button type="button" class="link-btn" data-conv-kick>Подготовить PDF сейчас</button>` : ''}</p>` : ''}
            ${isEditor() && !m.file ? `<div class="mat-admin"><button class="link-btn" data-mat-edit="${m.id}">Изменить</button><button class="link-btn" data-mat-delete="${m.id}">Удалить</button></div>` : ''}
          </div>
        </article>`;
  }

  function openMaterialForm(m, preset) {
    const isNew = !m;
    m = m || Object.assign({ id: 0, title: '', brand: '', category: '', description: '', course: '' }, preset);
    modal.innerHTML = `
      <form id="material-form" class="modal__body">
        <h2>${isNew ? 'Новая презентация' : 'Материал'}</h2>
        <input type="hidden" name="id" value="${m.id}">
        ${isNew ? `<div class="field"><label for="mat-file">Файл: PDF, PowerPoint или видео</label><input id="mat-file" name="file" type="file" accept="application/pdf,.pdf,.pptx,.ppsx,.ppt,.pps,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.ms-powerpoint,video/mp4,video/webm,video/quicktime,.mp4,.m4v,.mov,.webm">
          <p class="muted small">Файл загружается без изменений. Из презентации PowerPoint (.pptx, .ppt) сайт сам сделает PDF для просмотра — обычно за несколько минут. Видео (.mp4, до 1 ГБ) смотрят прямо на сайте. Большое видео загружается несколько минут — не закрывайте окно.</p></div>` : ''}
        ${isNew || m.link ? `<div class="field"><label for="mat-link">${isNew ? '…или ссылка на видео' : 'Ссылка на видео'}</label><input id="mat-link" name="link" type="url" maxlength="500" value="${esc(m.link || '')}" placeholder="https://drive.google.com/file/d/… или https://youtu.be/…">
          <p class="muted small">Для больших роликов: загрузите видео на Google Диск или YouTube и вставьте ссылку — смотреть будут прямо на сайте, а база не растёт. На Google Диске откройте доступ «Все, у кого есть ссылка».</p></div>` : ''}
        ${isNew ? '<p class="muted small">Чтобы видео появилось в разделе «Ортопедия», выберите ниже направление «Ортопедия» и нужный блок в поле «Курс с тестом».</p>' : ''}
        <div class="field"><label for="mat-title">Название</label><input id="mat-title" name="title" required maxlength="200" value="${esc(m.title)}"></div>
        <div class="field-row">
          <div class="field"><label for="mat-brand">Бренд или автор</label><input id="mat-brand" name="brand" maxlength="120" value="${esc(m.brand)}" placeholder="например, Гельтек"></div>
          <div class="field"><label for="mat-cat">Направление</label><select id="mat-cat" name="category">
            <option value="">—</option>${Object.entries(CATEGORIES).map(([k, v]) => `<option value="${k}" ${m.category === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}
          </select></div>
        </div>
        <div class="field"><label for="mat-desc">Коротко о чём (1–2 предложения)</label><textarea id="mat-desc" name="description" rows="3" maxlength="2000">${esc(m.description)}</textarea></div>
        <div class="field"><label for="mat-course">Курс с тестом по этой теме (необязательно)</label><select id="mat-course" name="course">
          <option value="">—</option>${COURSES.map((c) => `<option value="${c.id}" ${m.course === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}
        </select></div>
        ${isNew ? '<label class="check"><input type="checkbox" name="announce" checked> Сообщить всем в Telegram</label>' : ''}
        <div class="form-msg"></div>
        <p class="muted small" id="mat-progress" aria-live="polite"></p>
        <div class="btn-row"><button class="btn btn--primary">${isNew ? 'Загрузить' : 'Сохранить'}</button><button type="button" class="btn btn--ghost" data-close>Отмена</button></div>
      </form>`;
    modal.showModal();
    const file = modal.querySelector('#mat-file');
    if (file) {
      file.addEventListener('change', () => {
        const t = modal.querySelector('#mat-title');
        if (file.files[0] && !t.value) t.value = file.files[0].name.replace(/\.(pdf|pptx|ppsx|ppt|pps|mp4|m4v|mov|webm)$/i, '').replace(/\s*\(\d+\)$/, '').replace(/[_]+/g, ' ').trim();
      });
    }
  }

  // Файл уходит на сервер частями по 512 КБ: так не мешают ограничения хостинга на размер запроса
  async function uploadPdf(file, onProgress) {
    const head = String.fromCharCode(...new Uint8Array(await file.slice(0, 8).arrayBuffer()));
    const ext = (file.name.match(/\.([a-z0-9]+)$/i) || ['', ''])[1].toLowerCase();
    const kind = head.startsWith('%PDF-') ? 'pdf' : head.startsWith('PK\x03\x04') ? 'pptx' : head === '\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1' ? 'ppt'
      : (['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(head.slice(4, 8)) || head.startsWith('\x1A\x45\xDF\xA3')) ? 'video' : '';
    const want = { pdf: 'pdf', pptx: 'pptx', ppsx: 'pptx', potx: 'pptx', ppt: 'ppt', pps: 'ppt', mp4: 'video', m4v: 'video', mov: 'video', webm: 'video' }[ext];
    if (!kind || kind !== want) throw new Error('Можно загрузить PDF, презентацию PowerPoint (.pptx, .ppt) или видео (.mp4). Этот файл не подходит.');
    if (file.size > 1000 * 1048576) throw new Error(`Файл слишком большой (${fileSize(file.size)}). Максимум — 1 ГБ: сожмите видео или разделите его на части.`);
    const token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    const size = 512 * 1024;
    for (let i = 0, off = 0; off < file.size; i++, off += size) {
      const buf = new Uint8Array(await file.slice(off, off + size).arrayBuffer());
      let bin = '';
      for (let k = 0; k < buf.length; k += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(k, k + 0x8000));
      await call('admin_material_chunk', { upload: token, index: i, offset: off, data: btoa(bin) });
      onProgress(Math.min(100, Math.round(((off + buf.length) / file.size) * 100)));
    }
    return token;
  }

  /* ───────────── Рейтинг продаж по акциям ───────────── */
  let sales = { data: null, id: 0 };
  const fmtNum = (n) => Number(n || 0).toLocaleString('ru-RU', { maximumFractionDigits: 2 });
  const salesVal = (x, metric) => (metric === 'amount' ? `${fmtNum(x.amount)} руб.` : `${fmtNum(x.qty)} шт.`);
  const salesSub = (x, metric) => (metric === 'amount' ? (x.qty ? `${fmtNum(x.qty)} шт.` : '') : (x.amount ? `${fmtNum(x.amount)} руб.` : ''));

  function viewSales() {
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Рейтинги</div>
        <div class="section__head"><div><h1 style="margin:0">Рейтинги</h1>
          <p>Обучение — по результатам тестов. «Рейтинг выполнения плана» и «Аптеки» — по выполнению плана акций, который выставляет руководство; данные обновляются два раза в месяц.</p></div>
          ${isEditor() ? '<button class="btn btn--primary btn--sm" data-admin="sales">+ Загрузить продажи</button>' : ''}</div>
        <div id="sales-body"><p class="muted">Загружаем рейтинг…</p></div>
      </div>`;
  }

  async function loadSales(id) {
    const box = document.getElementById('sales-body');
    try {
      sales.data = await call('sales' + (id ? '&id=' + id : ''));
      sales.id = sales.data.period ? sales.data.period.id : 0;
      renderSales();
    } catch (e) { if (box) box.innerHTML = formError(e.message); }
  }

  function salesTopHtml(r, compact) {
    const medal = ['🥇', '🥈', '🥉'];
    const metric = r.period.metric;
    return `<ol class="top-list${compact ? ' top-list--compact' : ''}">${r.top.map((x) => `
        <li class="${x.isMe ? 'is-me' : ''}">
          <span class="top-place" aria-label="${x.place} место">${medal[x.place - 1] || x.place}</span>
          <span class="grow"><b>${esc(x.name)}</b>${x.isMe ? ' <span class="badge badge--done">это вы</span>' : ''}<small>${esc(x.branch || '')}${x.branch ? ' · ' : ''}${x.promoCount} ${plural(x.promoCount, 'акция', 'акции', 'акций')}${salesSub(x, metric) ? ' · ' + salesSub(x, metric) : ''}</small></span>
          <span class="top-points"><b>${fmtNum(metric === 'amount' ? x.amount : x.qty)}</b><small>${metric === 'amount' ? 'руб.' : 'шт.'}</small></span>
        </li>`).join('')}</ol>`;
  }

  // ── Бланк руководства «аптеки × товарные группы» ──
  // Строка «Бренд» (дальше — аптеки по колонкам), под ней «Номенклатура» (число фармацевтов),
  // колонка B — план на 1 фармацевта у первой позиции группы; строка без названия — итог группы «все формы».
  const sheetRows = (wb, name) => window.XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: true, defval: '' });
  const cellTxt = (v) => String(v ?? '').trim();
  const isEmpty = (v) => v === null || v === undefined || String(v).trim() === '';
  const PHARM_RE = /(аптек\S*|ф\.?\s*п\.?|фармпункт\S*)\s*№?\s*\d+/i;
  // Колонки бланка — аптеки («Аптека №7, г. …», «Фп №55») или сотрудники (ФИО, можно с аптекой: «Иванова Анна Петровна, Аптека №7»)
  function parseBlank(wb) {
    for (const sn of wb.SheetNames) {
      const rows = sheetRows(wb, sn);
      // Строка заголовков: «Бренд | План на 1 фарм | аптеки или ФИО…» (в бланке с процентами колонка A пустая)
      const hi = rows.findIndex((r) => /^бренд$/i.test(cellTxt(r[0]))
        || (!cellTxt(r[0]) && /план|на\s*1\s*фарм/i.test(cellTxt(r[1])) && r.slice(2).filter((v) => !isEmpty(v)).length >= 2));
      if (hi < 0) continue;
      if (!/план|на\s*1\s*фарм/i.test(cellTxt(rows[hi][1]))) return { noPlan: true }; // выгрузка продаж из 1С без плана
      const cols = [];
      rows[hi].forEach((v, j) => { if (j >= 2 && !isEmpty(v) && !/%|^процент|выполнен|^итог|^всего/i.test(cellTxt(v))) cols.push(j); });
      if (!cols.length) continue;
      // Служебные строки под заголовком: «Номенклатура» (число фармацевтов), «Аптека» (аптека сотрудника)
      let start = hi + 1;
      let counts = null;
      let branchRow = null;
      const textCells = (r) => cols.some((j) => !isEmpty(r[j])) && cols.every((j) => isEmpty(r[j]) || typeof r[j] !== 'number');
      const isTextRow = (r) => !cellTxt(r[0]) && textCells(r);
      while (rows[start] && (/^(номенклатура|аптека|аптеки|подразделение|филиал|точка)/i.test(cellTxt(rows[start][0])) || isTextRow(rows[start]))) {
        // «Номенклатура» с числами — число фармацевтов; с текстом (в бланке по сотрудникам) — аптека сотрудника
        if (/^номенклатура/i.test(cellTxt(rows[start][0])) && !textCells(rows[start])) counts = rows[start]; else branchRow = rows[start];
        start += 1;
      }
      const heads = cols.map((j) => cellTxt(rows[hi][j]));
      // Колонки «Процент» бланка с процентами: заполнены у строки бренда, пусты у второй и следующих форм группы
      const pcols = [];
      rows[hi].forEach((v, j) => { if (j >= 2 && /%|^процент|выполнен/i.test(cellTxt(v))) pcols.push(j); });
      const isPeople = heads.filter((h) => PHARM_RE.test(h) && !/[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+\s+[А-ЯЁ][а-яё]+(вна|вич|чна|ична|кызы|оглы)\b/.test(h)).length < heads.length / 2;
      // Аптека над ФИО (объединённые ячейки) — переносим вправо
      let above = null;
      if (isPeople && hi > 0) {
        let last = '';
        above = cols.map((j) => { const v = cellTxt(rows[hi - 1][j]); if (v) last = v; return last; });
        if (!above.some((v) => PHARM_RE.test(v))) above = null;
      }
      const groups = [];
      let brand = '';
      let cur = null;
      const close = () => { if (cur) groups.push(cur); cur = null; };
      for (const r of rows.slice(start)) {
        const name = cellTxt(r[0]);
        const vals = cols.map((j) => toNum(r[j]));
        if (!name) { // итог группы «все формы»
          if (cur) { if (cur.members > 1) cur.name += ' — все формы'; cur.fact = vals; close(); }
          continue;
        }
        if (/^(итог|всего)/i.test(name)) { // «Итого: Канефрон» — итог группы «все формы»
          if (cur) { if (cur.members > 1) cur.name += ' — все формы'; cur.fact = vals; }
          close();
          continue;
        }
        const plan = cellTxt(r[1]);
        if (plan) {
          close();
          const m = plan.match(/\d+(?:[.,]\d+)?/);
          cur = { brand, name, members: 1, plan1: m ? parseFloat(m[0].replace(',', '.')) : 0, fact: vals };
          continue;
        }
        const nz = cols.some((j) => !isEmpty(r[j]));
        if (!nz && !/\d/.test(name)) { close(); brand = name; continue; }
        if (pcols.some((j) => !isEmpty(r[j]))) { close(); brand = name; continue; } // строка бренда с итогами и процентом
        if (cur) { cur.members += 1; cur.fact = cur.fact.map((v, k) => v + vals[k]); }
      }
      close();
      if (!groups.length) continue;
      const out = { sheet: sn, groups: groups.filter((g) => g.plan1 > 0) };
      // «Продажи на 25.11.26» → период «1–25 ноября 2026»
      const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
      for (const r of rows.slice(0, hi)) {
        const m = cellTxt(r[0]).match(/продаж\S*\s+(?:на|по)\s+(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i);
        if (m && +m[2] >= 1 && +m[2] <= 12) { out.title = `1–${+m[1]} ${MONTHS[+m[2] - 1]} ${m[3].length === 2 ? '20' + m[3] : m[3]}`; break; }
        // «Продажи за 01–30.11.2026» → «1–30 ноября 2026»
        const z = cellTxt(r[0]).match(/продаж\S*\s+за\s+(\d{1,2})(?:\.\d{1,2}(?:\.\d{2,4})?)?\s*[–—-]\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i);
        if (z && +z[3] >= 1 && +z[3] <= 12) { out.title = `${+z[1]}–${+z[2]} ${MONTHS[+z[3] - 1]} ${z[4].length === 2 ? '20' + z[4] : z[4]}`; break; }
      }
      if (!isPeople) {
        out.pharmacies = cols.map((j, k) => ({ name: heads[k], pharmacists: counts ? toNum(counts[j]) : 1 }));
        return out;
      }
      out.people = cols.map((j, k) => {
        let name = heads[k];
        let branch = '';
        const m = name.match(PHARM_RE);
        if (m) { branch = name.slice(m.index).replace(/[)\]]\s*$/, '').trim(); name = name.slice(0, m.index).replace(/[\s,;:(\[–—-]+$/, '').trim(); }
        if (!branch && branchRow) branch = cellTxt(branchRow[j]);
        if (!branch && above) branch = above[k];
        return { name, branch };
      });
      return out;
    }
    return null;
  }
  // Готовые проценты от маркетинга: таблица «Аптека | % выполнения» и таблица «ФИО | Аптека | % выполнения»
  function parsePct(wb) {
    const out = { pct: true, pharmacies: [], people: [], sheets: [] };
    for (const sn of wb.SheetNames) {
      const rows = sheetRows(wb, sn);
      // Строка шапки: есть колонка с процентом И отдельная колонка с ФИО или аптекой
      const isHead = (r) => { const h = r.map((c) => cellTxt(c).toLowerCase()); const pc = h.findIndex((c) => /%|процент|выполн/.test(c));
        return pc >= 0 && h.some((c, j) => j !== pc && /фио|сотрудник|фармацевт|провизор|аптек|подраздел|филиал|точк/.test(c)); };
      const hi = rows.slice(0, 15).findIndex(isHead);
      if (hi < 0) continue;
      // «… за 01–15.12.2026» над таблицей → период «1–15 декабря 2026»
      const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
      for (const r of rows.slice(0, hi)) {
        const z = cellTxt(r[0]).match(/за\s+(\d{1,2})(?:\.\d{1,2}(?:\.\d{2,4})?)?\s*[–—-]\s*(\d{1,2})\.(\d{1,2})\.(\d{2,4})/i);
        if (z && +z[3] >= 1 && +z[3] <= 12 && !out.title) out.title = `${+z[1]}–${+z[2]} ${MON[+z[3] - 1]} ${z[4].length === 2 ? '20' + z[4] : z[4]}`;
      }
      const h = rows[hi].map((c) => cellTxt(c).toLowerCase());
      const pc = h.findIndex((c) => /%|процент|выполн/.test(c));
      const nc = h.findIndex((c) => /фио|сотрудник|фармацевт|провизор|ф\.и\.о/.test(c));
      const bc = h.findIndex((c) => /аптек|подраздел|филиал|точк|фп/.test(c) && !/%|процент|выполн/.test(c));
      if (nc < 0 && bc < 0) continue;
      const data = rows.slice(hi + 1).filter((r) => cellTxt(r[nc >= 0 ? nc : bc]) && !/^(итог|всего)/i.test(cellTxt(r[nc >= 0 ? nc : bc])) && cellTxt(r[pc]) !== '');
      if (!data.length) continue;
      // 0,55 или 55 или «55%»: если в колонке есть числа больше 3 или знак % в тексте — это проценты
      const raw = data.map((r) => r[pc]);
      const asPct = raw.some((v) => /%/.test(String(v))) || raw.some((v) => toNum(v) > 3);
      const val = (v) => Math.round((asPct || /%/.test(String(v)) ? toNum(v) / 100 : toNum(v)) * 10000) / 10000;
      if (nc >= 0) data.forEach((r) => out.people.push({ name: cellTxt(r[nc]).replace(/\s+/g, ' '), branch: bc >= 0 ? cellTxt(r[bc]) : '', pct: val(r[pc]) }));
      else data.forEach((r) => out.pharmacies.push({ name: cellTxt(r[bc]).replace(/\s+/g, ' '), pct: val(r[pc]) }));
      out.sheets.push(sn);
    }
    return out.people.length || out.pharmacies.length ? out : null;
  }
  // Итоговый файл маркетинга: лист «Итог по аптекам на дату…» с готовым % каждой аптеки — берём проценты как есть, без пересчёта
  function parseFinal(wb) {
    const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    const names = wb.SheetNames.filter((n) => /итог\s+по\s+(аптекам|подразделениям)/i.test(n));
    names.sort((a, b) => (/на\s+дату/i.test(b) ? 1 : 0) - (/на\s+дату/i.test(a) ? 1 : 0)); // «на дату» — главный
    for (const sn of names) {
      const rows = sheetRows(wb, sn);
      const hi = rows.slice(0, 15).findIndex((r) => r.some((c) => /подраздел|аптек/i.test(cellTxt(c))) && r.some((c) => /процент|%|зач[её]т/i.test(cellTxt(c))));
      if (hi < 0) continue;
      const h = rows[hi].map((c) => cellTxt(c).toLowerCase());
      const nc = h.findIndex((c) => /подраздел|аптек/.test(c));
      let pc = h.findIndex((c) => /зач[её]т.*процент/.test(c));
      if (pc < 0) pc = h.findIndex((c) => /по процентам|% по|процент/.test(c));
      if (nc < 0 || pc < 0) continue;
      const fc = h.findIndex((c) => /фармацевт/.test(c));
      const pharmacies = rows.slice(hi + 1).filter((r) => cellTxt(r[nc]) && !/^(итог|всего)/i.test(cellTxt(r[nc])) && cellTxt(r[pc]) !== '')
        .map((r) => { const v = toNum(r[pc]); return { name: cellTxt(r[nc]).replace(/\s+/g, ' '), pct: Math.round((v > 3 || /%/.test(String(r[pc])) ? v / 100 : v) * 1e6) / 1e6, n: fc >= 0 ? toNum(r[fc]) : 0 }; });
      if (!pharmacies.length) continue;
      let title = '';
      for (const s2 of wb.SheetNames) {
        for (const r of sheetRows(wb, s2).slice(0, 3)) {
          const z = cellTxt(r[0]).match(/за\s+(\d{1,2})\s*[–—-]\s*(\d{1,2})\s+([а-я]+)\s+(\d{4})/i);
          if (z && MON.includes(z[3].toLowerCase())) { title = `${+z[1]}–${+z[2]} ${z[3].toLowerCase()} ${z[4]}`; break; }
        }
        if (title) break;
      }
      return { pct: true, final: true, pharmacies, people: [], sheets: [sn], title };
    }
    return null;
  }
  // Итоговый отчёт (листы «Зачёт по позициям» и «Итог по аптекам») — те же данные в готовом виде
  function parseReport(wb) {
    if (!wb.SheetNames.includes('Зачёт по позициям') || !wb.SheetNames.includes('Итог по аптекам')) return null;
    const z = sheetRows(wb, 'Зачёт по позициям');
    const it = sheetRows(wb, 'Итог по аптекам');
    const cnt = {};
    it.slice(1).forEach((r) => { if (cellTxt(r[0])) cnt[cellTxt(r[0])] = toNum(r[1]); });
    const brandOf = {};
    if (wb.SheetNames.includes('По позициям')) sheetRows(wb, 'По позициям').forEach((r) => { if (cellTxt(r[1])) brandOf[cellTxt(r[1])] = cellTxt(r[0]); });
    const cols = [];
    z[0].forEach((v, j) => { if (j >= 2 && cellTxt(v)) cols.push(j); });
    const pharmacies = cols.map((j) => ({ name: cellTxt(z[0][j]), pharmacists: cnt[cellTxt(z[0][j])] || 0 }));
    const groups = [];
    for (const r of z.slice(1)) {
      const name = cellTxt(r[0]);
      if (!name) break;
      groups.push({ brand: brandOf[name] || '', name, members: /все формы/.test(name) ? 2 : 1, plan1: toNum(r[1]), fact: cols.map((j) => toNum(r[j])) });
    }
    const t = sheetRows(wb, wb.SheetNames[0]).map((r) => cellTxt(r[0])).find((x) => /за\s+\d/.test(x));
    const m = t && t.match(/за\s+(.+?)\s+года?/);
    return groups.length ? { sheet: 'Итоговый отчёт', pharmacies, groups: groups.filter((g) => g.plan1 > 0), title: m ? m[1] : '' } : null;
  }

  const pct1 = (x) => `${Math.round((x || 0) * 1000) / 10}`.replace('.', ',') + '%';
  const pctCls = (x) => (x >= 1 ? 'ok' : x >= 0.5 ? 'mid' : 'low');

  function renderPharmSales(box, r) {
    const medal = ['🥇', '🥈', '🥉'];
    const mine = r.mine;
    const ph = r.pharmacies;
    const top = ph.slice(0, 10);
    const zoneName = { top: 'Верхняя зона (от 50%)', mid: 'Средняя зона (30–50%)', low: 'Нижняя зона (до 30%)' };
    const myGroups = mine ? mine.groups.slice().sort((a, b) => (a.pct ?? 9) - (b.pct ?? 9)) : [];
    const done = myGroups.filter((g) => g.pct >= 1).length;
    box.innerHTML = `
      <p class="muted small">Период: <b>${esc(r.period.title)}</b> · аптек: ${r.total} · фармацевтов: ${fmtNum(r.pharmacists)} · товарных групп: ${r.groupsCount}.
        Рейтинг — по итоговому проценту: среднее выполнение плана по товарным группам (каждая группа засчитывается не больше чем на 100%). План — на месяц, факт — за период.</p>
      <div class="sales-grid">
        <section class="panel">
          <h2>Топ-10 аптек</h2>
          <ol class="top-list">${top.map((x) => `
            <li class="${x.isMine ? 'is-me' : ''}">
              <span class="top-place" aria-label="${x.place} место">${medal[x.place - 1] || x.place}</span>
              <span class="grow"><b>${esc(x.short)}</b>${x.isMine ? ' <span class="badge badge--done">ваша аптека</span>' : ''}<small>${esc(x.address)}${x.address ? ' · ' : ''}по количеству ${pct1(x.pctQty)} · ${fmtNum(x.fact)} из ${fmtNum(x.plan)} уп.</small></span>
              <span class="top-points"><b>${pct1(x.pctAvg)}</b><small>выполнение</small></span>
            </li>`).join('')}</ol>
          ${mine && mine.place > 10 ? `<p class="top-me">Ваша аптека: <b>${mine.place}</b> место из ${r.total} · ${pct1(mine.pctAvg)}</p>` : ''}
        </section>
        <section class="panel">
          <h2>Моя аптека</h2>
          ${mine ? `<p class="sales-me"><span class="sales-me__place">${mine.place}</span><span><b>${esc(mine.short)}</b> — место из ${r.total}<small>${esc(mine.address)}</small></span></p>
            <div class="sales-kpi">
              <div><b>${pct1(mine.pctAvg)}</b><span>итоговый процент</span></div>
              <div><b>${pct1(mine.pctQty)}</b><span>по количеству</span></div>
              <div><b>${fmtNum(mine.fact)}</b><span>из ${fmtNum(mine.plan)} уп.</span></div>
            </div>
            <p class="small">Выполнено групп: <b>${done}</b> из ${myGroups.length}. Фармацевтов в плане: ${fmtNum(mine.pharmacists)}.</p>
            <details class="sales-groups"${myGroups.length <= 12 ? ' open' : ''}><summary>Товарные группы — сначала те, где план выполнен меньше всего</summary>
              <ul class="sales-promos">${myGroups.map((g) => `<li><span>${esc(g.name)}<small>${esc(g.brand)} · ${fmtNum(g.fact)} из ${fmtNum(g.plan)} уп.</small>${progressBar(Math.min(100, Math.round((g.pct || 0) * 100)))}</span><b class="pct-${pctCls(g.pct)}">${pct1(g.pct)}</b></li>`).join('')}</ul>
            </details>`
          : `<p class="muted">${r.myBranch ? `Аптека «${esc(r.myBranch)}» не найдена в отчёте.` : 'В вашем профиле не указана аптека.'} Попросите руководителя указать в вашей карточке аптеку так, как она называется в отчёте, например «Аптека №7» или «ФП №55».</p>`}
        </section>
      </div>
      <section class="panel" style="margin-top:18px">
        <h2>Бренды</h2>
        <div class="table-scroll"><table class="sales-table"><tr><th>Бренд</th><th>План сети, уп.</th><th>Факт, уп.</th><th>По количеству</th><th>По ассортименту</th><th>Итог</th></tr>
          ${r.brands.map((b) => `<tr><td>${esc(b.brand)}</td><td>${fmtNum(b.plan)}</td><td>${fmtNum(b.fact)}</td><td>${pct1(b.pctQty)}</td><td>${pct1(b.pctAssort)}</td><td><b class="pct-${pctCls(b.score)}">${pct1(b.score)}</b></td></tr>`).join('')}</table></div>
        <p class="muted small">Итог бренда — меньший из двух показателей.</p>
      </section>
      <section class="panel" style="margin-top:18px">
        <h2>Позиции по сети</h2>
        ${['top', 'mid', 'low'].map((z) => { const list = r.positions.filter((p) => p.zone === z); return list.length ? `<h3 class="sales-zone sales-zone--${z}">${zoneName[z]}</h3>
          <ul class="sales-promos">${list.map((p) => `<li><span>${esc(p.name)}<small>${esc(p.brand)} · план ${fmtNum(p.plan1)} уп. на фармацевта · ${fmtNum(p.fact)} из ${fmtNum(p.plan)} уп.</small></span><b class="pct-${pctCls(p.pct)}">${pct1(p.pct)}</b></li>`).join('')}</ul>` : ''; }).join('')}
      </section>
      <section class="panel" style="margin-top:18px">
        <div class="section__head"><h2 style="margin:0">Все аптеки</h2>
          <div class="btn-row">${r.viewer ? '<button class="btn btn--ghost btn--sm" data-sales-csv="pharm">Скачать в Excel</button>' : ''}${isEditor() ? `<button class="btn btn--ghost btn--sm" data-sales-delete="${r.period.id}">Удалить период</button>` : ''}</div></div>
        <div class="table-scroll"><table class="sales-table"><tr><th>Место</th><th>Аптека</th><th>${r.period.kind === 'plan' ? 'Сотрудников' : 'Фарм.'}</th><th>План, уп.</th><th>Факт, уп.</th><th>По количеству</th><th>Итог</th></tr>
          ${ph.map((x) => `<tr class="${x.isMine ? 'is-me' : ''}"><td>${x.place}</td><td>${esc(x.short)}<small class="muted"> ${esc(x.address)}</small></td><td>${fmtNum(x.pharmacists)}</td><td>${fmtNum(x.plan)}</td><td>${fmtNum(x.fact)}</td><td>${pct1(x.pctQty)}</td><td><b>${pct1(x.pctAvg)}</b></td></tr>`).join('')}</table></div>
      </section>`;
  }

  // Продавцы по бланку с планом: личный план = план на 1 фармацевта по каждой товарной группе
  function renderPlanSellers(box, r) {
    const medal = ['🥇', '🥈', '🥉'];
    const S = r.sellers;
    const me = S.me;
    const myGroups = me ? me.groups.slice().sort((a, b) => (a.pct ?? 9) - (b.pct ?? 9)) : [];
    if (r.period.kind === 'pct') { renderPctSellers(box, r); return; }
    box.innerHTML = `
      <p class="muted small">Период: <b>${esc(r.period.title)}</b> · сотрудников: ${S.total} · товарных групп: ${r.groupsCount}.
        Рейтинг — по итоговому проценту выполнения личного плана: среднее по товарным группам (каждая засчитывается не больше чем на 100%).</p>
      <div class="sales-grid">
        <section class="panel">
          <h2>Топ-10 сотрудников</h2>
          <ol class="top-list">${S.top.map((x) => `
            <li class="${x.isMe ? 'is-me' : ''}">
              <span class="top-place" aria-label="${x.place} место">${medal[x.place - 1] || x.place}</span>
              <span class="grow"><b>${esc(x.name)}</b>${x.isMe ? ' <span class="badge badge--done">это вы</span>' : ''}<small>${esc((x.branch || '').split(',')[0])}${x.branch ? ' · ' : ''}по количеству ${pct1(x.pctQty)} · ${fmtNum(x.fact)} из ${fmtNum(x.plan)} уп.</small></span>
              <span class="top-points"><b>${pct1(x.pctAvg)}</b><small>выполнение</small></span>
            </li>`).join('')}</ol>
          ${me && me.place > 10 ? `<p class="top-me">Ваше место: <b>${me.place}</b> из ${S.total} · ${pct1(me.pctAvg)}</p>` : ''}
        </section>
        <section class="panel">
          <h2>Мои продажи</h2>
          ${me ? `<p class="sales-me"><span class="sales-me__place">${me.place}</span><span>место из ${S.total}<small>${esc(me.branch || '')}</small></span></p>
            <div class="sales-kpi">
              <div><b>${pct1(me.pctAvg)}</b><span>итоговый процент</span></div>
              <div><b>${pct1(me.pctQty)}</b><span>по количеству</span></div>
              <div><b>${fmtNum(me.fact)}</b><span>из ${fmtNum(me.plan)} уп.</span></div>
            </div>
            <p class="small">Выполнено групп: <b>${me.done}</b> из ${myGroups.length}.</p>
            <details class="sales-groups"${myGroups.length <= 12 ? ' open' : ''}><summary>Мои товарные группы — сначала те, где план выполнен меньше всего</summary>
              <ul class="sales-promos">${myGroups.map((g) => `<li><span>${esc(g.name)}<small>${esc(g.brand)} · ${fmtNum(g.fact)} из ${fmtNum(g.plan)} уп.</small>${progressBar(Math.min(100, Math.round((g.pct || 0) * 100)))}</span><b class="pct-${pctCls(g.pct)}">${pct1(g.pct)}</b></li>`).join('')}</ul>
            </details>`
          : '<p class="muted">В этом периоде вас нет в файле. Если это ошибка — проверьте, что в <a href="#/profile">личном кабинете</a> ФИО записаны так же, как в отчёте руководства.</p>'}
        </section>
      </div>
      ${S.all ? `<section class="panel" style="margin-top:18px">
        <div class="section__head"><h2 style="margin:0">Все сотрудники</h2>
          <div class="btn-row"><button class="btn btn--ghost btn--sm" data-sales-csv="sellers">Скачать в Excel</button>${isEditor() ? `<button class="btn btn--ghost btn--sm" data-sales-delete="${r.period.id}">Удалить период</button>` : ''}</div></div>
        <div class="table-scroll"><table class="sales-table"><tr><th>Место</th><th>Сотрудник</th><th>Аптека</th><th>План, уп.</th><th>Факт, уп.</th><th>По количеству</th><th>Итог</th></tr>
        ${S.all.map((x) => `<tr class="${x.isMe ? 'is-me' : ''}"><td>${x.place}</td><td>${esc(x.name)}${x.linked === false ? ' <span class="badge badge--warn" title="Не найден среди сотрудников Академии — не увидит свои продажи в кабинете">не найден</span>' : ''}</td><td>${esc(x.branch)}</td><td>${fmtNum(x.plan)}</td><td>${fmtNum(x.fact)}</td><td>${pct1(x.pctQty)}</td><td><b>${pct1(x.pctAvg)}</b></td></tr>`).join('')}</table></div>
      </section>` : ''}`;
  }

  // Готовые проценты от маркетинга: только место и процент выполнения
  function renderPctSellers(box, r) {
    const medal = ['🥇', '🥈', '🥉'];
    const S = r.sellers;
    const me = S.me;
    box.innerHTML = `
      <p class="muted small">Период: <b>${esc(r.period.title)}</b> · сотрудников: ${S.total}. Рейтинг — по проценту выполнения личного плана, который подсчитал отдел маркетинга.</p>
      <div class="sales-grid">
        <section class="panel">
          <h2>Топ-10 сотрудников</h2>
          <ol class="top-list">${S.top.map((x) => `
            <li class="${x.isMe ? 'is-me' : ''}">
              <span class="top-place" aria-label="${x.place} место">${medal[x.place - 1] || x.place}</span>
              <span class="grow"><b>${esc(x.name)}</b>${x.isMe ? ' <span class="badge badge--done">это вы</span>' : ''}<small>${esc((x.branch || '').split(',')[0])}</small></span>
              <span class="top-points"><b>${pct1(x.pctAvg)}</b><small>выполнение</small></span>
            </li>`).join('')}</ol>
          ${me && me.place > 10 ? `<p class="top-me">Ваше место: <b>${me.place}</b> из ${S.total} · ${pct1(me.pctAvg)}</p>` : ''}
        </section>
        <section class="panel">
          <h2>Моё выполнение плана</h2>
          ${me ? `<p class="sales-me"><span class="sales-me__place">${me.place}</span><span>место из ${S.total}<small>${esc(me.branch || '')}</small></span></p>
            <div class="sales-kpi"><div><b class="pct-${pctCls(me.pctAvg)}">${pct1(me.pctAvg)}</b><span>выполнение плана</span></div></div>
            ${progressBar(Math.min(100, Math.round((me.pctAvg || 0) * 100)))}`
          : '<p class="muted">В этом периоде вас нет в рейтинге. Если это ошибка — проверьте, что в <a href="#/profile">личном кабинете</a> ФИО записаны так же, как в отчёте руководства.</p>'}
        </section>
      </div>
      ${S.all ? `<section class="panel" style="margin-top:18px">
        <div class="section__head"><h2 style="margin:0">Все сотрудники</h2>
          <div class="btn-row"><button class="btn btn--ghost btn--sm" data-sales-csv="sellers">Скачать в Excel</button>${isEditor() ? `<button class="btn btn--ghost btn--sm" data-sales-delete="${r.period.id}">Удалить период</button>` : ''}</div></div>
        <div class="table-scroll"><table class="sales-table"><tr><th>Место</th><th>Сотрудник</th><th>Аптека</th><th>Выполнение</th></tr>
        ${S.all.map((x) => `<tr class="${x.isMe ? 'is-me' : ''}"><td>${x.place}</td><td>${esc(x.name)}${x.linked === false ? ' <span class="badge badge--warn" title="Не найден среди сотрудников Академии — не увидит своё место в кабинете">не найден</span>' : ''}</td><td>${esc(x.branch)}</td><td><b class="pct-${pctCls(x.pctAvg)}">${pct1(x.pctAvg)}</b></td></tr>`).join('')}</table></div>
      </section>` : ''}`;
  }

  function renderPctPharm(box, r) {
    const medal = ['🥇', '🥈', '🥉'];
    const ph = r.pharmacies;
    const mine = r.mine;
    if (!ph.length) { box.innerHTML = '<div class="empty">В этом периоде нет процентов выполнения по аптекам.</div>'; return; }
    box.innerHTML = `
      <p class="muted small">Период: <b>${esc(r.period.title)}</b> · аптек: ${r.total}. Рейтинг — по проценту выполнения плана аптеки, который подсчитал отдел маркетинга.</p>
      <div class="sales-grid">
        <section class="panel">
          <h2>Топ-10 аптек</h2>
          <ol class="top-list">${ph.slice(0, 10).map((x) => `
            <li class="${x.isMine ? 'is-me' : ''}">
              <span class="top-place" aria-label="${x.place} место">${medal[x.place - 1] || x.place}</span>
              <span class="grow"><b>${esc(x.short)}</b>${x.isMine ? ' <span class="badge badge--done">ваша аптека</span>' : ''}<small>${esc(x.address)}</small></span>
              <span class="top-points"><b>${pct1(x.pctAvg)}</b><small>выполнение</small></span>
            </li>`).join('')}</ol>
          ${mine && mine.place > 10 ? `<p class="top-me">Ваша аптека: <b>${mine.place}</b> место из ${r.total} · ${pct1(mine.pctAvg)}</p>` : ''}
        </section>
        <section class="panel">
          <h2>Моя аптека</h2>
          ${mine ? `<p class="sales-me"><span class="sales-me__place">${mine.place}</span><span><b>${esc(mine.short)}</b> — место из ${r.total}<small>${esc(mine.address)}</small></span></p>
            <div class="sales-kpi"><div><b class="pct-${pctCls(mine.pctAvg)}">${pct1(mine.pctAvg)}</b><span>выполнение плана</span></div></div>
            ${progressBar(Math.min(100, Math.round((mine.pctAvg || 0) * 100)))}`
          : `<p class="muted">${r.myBranch ? `Аптека «${esc(r.myBranch)}» не найдена в отчёте.` : 'В вашем профиле не указана аптека.'}</p>`}
        </section>
      </div>
      <section class="panel" style="margin-top:18px">
        <div class="section__head"><h2 style="margin:0">Все аптеки</h2>
          <div class="btn-row">${r.viewer ? '<button class="btn btn--ghost btn--sm" data-sales-csv="pharm">Скачать в Excel</button>' : ''}${isEditor() ? `<button class="btn btn--ghost btn--sm" data-sales-delete="${r.period.id}">Удалить период</button>` : ''}</div></div>
        <div class="table-scroll"><table class="sales-table"><tr><th>Место</th><th>Аптека</th><th>Выполнение</th></tr>
          ${ph.map((x) => `<tr class="${x.isMine ? 'is-me' : ''}"><td>${x.place}</td><td>${esc(x.short)}<small class="muted"> ${esc(x.address)}</small></td><td><b class="pct-${pctCls(x.pctAvg)}">${pct1(x.pctAvg)}</b></td></tr>`).join('')}</table></div>
      </section>`;
  }

  // Аптеки по таблице продаж без плана — сумма продаж сотрудников аптеки
  function renderPharmSums(box, r) {
    const medal = ['🥇', '🥈', '🥉'];
    const metric = r.period.metric;
    const list = r.pharmBoard || [];
    const mine = list.find((x) => x.isMine);
    const val = (x) => (metric === 'amount' ? `${fmtNum(x.amount)} руб.` : `${fmtNum(x.qty)} шт.`);
    if (!list.length) { box.innerHTML = '<div class="empty">В этом периоде у сотрудников не указаны аптеки — рейтинг аптек собрать не из чего.</div>'; return; }
    box.innerHTML = `
      <p class="muted small">Период: <b>${esc(r.period.title)}</b> · аптек: ${list.length} · рейтинг по ${metric === 'amount' ? 'сумме продаж' : 'количеству упаковок'} всех сотрудников аптеки.</p>
      <div class="sales-grid">
        <section class="panel">
          <h2>Топ-10 аптек</h2>
          <ol class="top-list">${list.slice(0, 10).map((x) => `
            <li class="${x.isMine ? 'is-me' : ''}">
              <span class="top-place" aria-label="${x.place} место">${medal[x.place - 1] || x.place}</span>
              <span class="grow"><b>${esc(x.name)}</b>${x.isMine ? ' <span class="badge badge--done">ваша аптека</span>' : ''}<small>${x.people} ${plural(x.people, 'сотрудник', 'сотрудника', 'сотрудников')}</small></span>
              <span class="top-points"><b>${fmtNum(metric === 'amount' ? x.amount : x.qty)}</b><small>${metric === 'amount' ? 'руб.' : 'шт.'}</small></span>
            </li>`).join('')}</ol>
        </section>
        <section class="panel">
          <h2>Моя аптека</h2>
          ${mine ? `<p class="sales-me"><span class="sales-me__place">${mine.place}</span><span><b>${esc(mine.name)}</b> — место из ${list.length}<small>${val(mine)} · ${mine.people} ${plural(mine.people, 'сотрудник', 'сотрудника', 'сотрудников')}</small></span></p>`
            : `<p class="muted">${r.myBranch ? `Аптеки «${esc(r.myBranch)}» нет в этом периоде.` : 'В вашем профиле не указана аптека.'}</p>`}
        </section>
      </div>
      <section class="panel" style="margin-top:18px">
        <div class="section__head"><h2 style="margin:0">Все аптеки</h2>${r.viewer ? '<button class="btn btn--ghost btn--sm" data-sales-csv="pharmsum">Скачать в Excel</button>' : ''}</div>
        <div class="table-scroll"><table class="sales-table"><tr><th>Место</th><th>Аптека</th><th>Сотрудников</th><th>Шт.</th><th>Сумма, руб.</th></tr>
          ${list.map((x) => `<tr class="${x.isMine ? 'is-me' : ''}"><td>${x.place}</td><td>${esc(x.name)}</td><td>${x.people}</td><td>${fmtNum(x.qty)}</td><td>${fmtNum(x.amount)}</td></tr>`).join('')}</table></div>
      </section>`;
  }

  // Продавцы по таблице продаж без плана (сумма или количество)
  function renderPeopleSales(box, r) {
    const metric = r.period.metric;
    const me = r.me;
    box.innerHTML = `
      <p class="muted small">Период: <b>${esc(r.period.title)}</b> · участников: ${r.total} · рейтинг по ${metric === 'amount' ? 'сумме продаж' : 'количеству проданных упаковок'}</p>
      <div class="sales-grid">
        <section class="panel">
          <h2>Топ-10 сотрудников</h2>
          ${r.top.length ? salesTopHtml(r) : '<p class="muted">Нет данных.</p>'}
          ${me && !r.top.some((x) => x.isMe) ? `<p class="top-me">Ваше место: <b>${me.place}</b> из ${r.total} · ${salesVal(me, metric)}</p>` : ''}
        </section>
        <section class="panel">
          <h2>Мои продажи</h2>
          ${me ? `<p class="sales-me"><span class="sales-me__place">${me.place}</span><span>место из ${r.total}<small>${salesVal(me, metric)}${salesSub(me, metric) ? ' · ' + salesSub(me, metric) : ''}</small></span></p>
            <ul class="sales-promos">${me.promos.map((p) => `<li><span>${esc(p.promo)}</span><b>${salesVal(p, metric)}</b></li>`).join('')}</ul>`
          : '<p class="muted">В этом периоде ваших продаж в файле нет. Если это ошибка — сообщите руководителю: ФИО и аптека в Академии должны совпадать с отчётом.</p>'}
        </section>
      </div>
      ${r.promos.length ? `<section class="panel" style="margin-top:18px">
        <h2>Акции периода</h2>
        <ul class="sales-promos sales-promos--all">${r.promos.map((p) => `<li><span>${esc(p.promo)}<small>${p.participants} ${plural(p.participants, 'участник', 'участника', 'участников')}${p.leader ? ' · лидер: ' + esc(p.leader) : ''}</small></span><b>${salesVal(p, metric)}</b></li>`).join('')}</ul>
      </section>` : ''}
      ${r.all ? `<section class="panel" style="margin-top:18px">
        <div class="section__head"><h2 style="margin:0">Все участники</h2>
          <div class="btn-row"><button class="btn btn--ghost btn--sm" data-sales-csv="people">Скачать в Excel</button>${isEditor() ? `<button class="btn btn--ghost btn--sm" data-sales-delete="${r.period.id}">Удалить период</button>` : ''}</div></div>
        <div class="table-scroll"><table class="sales-table"><tr><th>Место</th><th>Сотрудник</th><th>Аптека</th><th>Акций</th><th>Шт.</th><th>Сумма, руб.</th></tr>
        ${r.all.map((x) => `<tr class="${x.isMe ? 'is-me' : ''}"><td>${x.place}</td><td>${esc(x.name)}${x.linked === false ? ' <span class="badge badge--warn" title="Не найден среди сотрудников Академии — не увидит свои продажи в кабинете">не найден</span>' : ''}</td><td>${esc(x.branch)}</td><td>${x.promoCount}</td><td>${fmtNum(x.qty)}</td><td>${fmtNum(x.amount)}</td></tr>`).join('')}</table></div>
      </section>` : ''}`;
  }

  const SALES_TABS = [['study', 'Обучение'], ['sellers', 'Рейтинг выполнения плана'], ['pharm', 'Аптеки']];
  function renderSales() {
    const box = document.getElementById('sales-body');
    const r = sales.data;
    if (!box || !r) return;
    const kind = r.period ? r.period.kind : null;
    if (!sales.tab) sales.tab = kind === 'pharmacy' ? 'pharm' : 'sellers';
    const tab = sales.tab;
    box.innerHTML = `
      <div class="filters sales-tabs" role="group" aria-label="Рейтинг">${SALES_TABS.map(([k, l]) => `<button class="chip" data-sales-tab="${k}" aria-pressed="${k === tab}">${l}</button>`).join('')}</div>
      ${tab !== 'study' && r.periods && r.periods.length > 1 ? `<div class="filters" role="group" aria-label="Период">${r.periods.map((p) => `<button class="chip" data-sales-period="${p.id}" aria-pressed="${p.id === r.period.id}">${esc(p.title)}</button>`).join('')}</div>` : ''}
      <div id="sales-tab"></div>`;
    const sub = box.querySelector('#sales-tab');
    if (tab === 'study') {
      sub.innerHTML = '<p class="muted">Загружаем рейтинг…</p>';
      Promise.all([call('top'), canViewAdmin() && !admin.users.length ? call('admin_users').then((r) => { admin.users = r.users; }).catch(() => {}) : null]).then(([t]) => {
        if (!sub.isConnected) return;
        const main = topHtml(t, false);
        const cons = t.cons && t.cons.top.length ? topHtml(t.cons, false, 'консультантов') : '';
        sub.innerHTML = (isConsultant() ? cons + main : main + cons) || '<div class="empty">Рейтинг появится, когда сотрудники сдадут первые тесты.</div>';
      }).catch((e) => { sub.innerHTML = formError(e.message); });
      return;
    }
    if (!r.period) {
      sub.innerHTML = `<div class="empty">Итоги выполнения плана пока не загружены.${isEditor() ? ' Нажмите «+ Загрузить продажи» и выберите Excel-файл от руководства.' : ' Он появится, когда руководство подведёт итоги акций.'}</div>`;
      return;
    }
    if (tab === 'pharm') {
      if (kind === 'people') renderPharmSums(sub, r); else if (kind === 'pct') renderPctPharm(sub, r); else renderPharmSales(sub, r);
      return;
    }
    if (kind === 'plan' || kind === 'pct') renderPlanSellers(sub, r);
    else if (kind === 'people') renderPeopleSales(sub, r);
    else sub.innerHTML = `<div class="empty">За период «${esc(r.period.title)}» руководство прислало данные только по аптекам — смотрите вкладку «Аптеки». Рейтинг выполнения плана по сотрудникам появится, когда загрузят файл с ФИО сотрудников.</div>`;
  }

  // Мои продажи — блок в личном кабинете
  async function loadProfileSales() {
    const box = document.getElementById('prof-sales');
    if (!box) return;
    try {
      const r = await call('sales');
      if (!r.period) return;
      const kind = r.period.kind;
      let meHtml = '';
      let phHtml = '';
      if (kind === 'pct' && r.sellers) {
        const me = r.sellers.me;
        meHtml = me ? `<p class="sales-me"><span class="sales-me__place">${me.place}</span><span>место из ${r.sellers.total} в рейтинге выполнения плана<small>выполнение плана ${pct1(me.pctAvg)}</small></span></p>`
          : '<p class="muted small">В отчёте за этот период вас нет — сообщите руководителю, если ФИО указаны иначе, чем в отчёте.</p>';
      } else if (kind === 'plan' && r.sellers) {
        const me = r.sellers.me;
        meHtml = me ? `<p class="sales-me"><span class="sales-me__place">${me.place}</span><span>место из ${r.sellers.total} в рейтинге выполнения плана<small>итоговый процент ${pct1(me.pctAvg)} · по количеству ${pct1(me.pctQty)} · ${fmtNum(me.fact)} из ${fmtNum(me.plan)} уп.</small></span></p>
          <ul class="sales-promos">${me.groups.slice().sort((a, b) => (a.pct ?? 9) - (b.pct ?? 9)).slice(0, 5).map((g) => `<li><span>${esc(g.name)}<small>${fmtNum(g.fact)} из ${fmtNum(g.plan)} уп.</small></span><b class="pct-${pctCls(g.pct)}">${pct1(g.pct)}</b></li>`).join('')}</ul>
          <p class="muted small">Выше — группы, где план выполнен меньше всего.</p>`
          : '<p class="muted small">В отчёте за этот период вас нет — сообщите руководителю, если ФИО указаны иначе, чем в отчёте.</p>';
      } else if (kind === 'people') {
        const me = r.me;
        meHtml = me ? `<p class="sales-me"><span class="sales-me__place">${me.place}</span><span>место из ${r.total} в рейтинге выполнения плана<small>${salesVal(me, r.period.metric)}</small></span></p>
          <ul class="sales-promos">${me.promos.slice(0, 6).map((p) => `<li><span>${esc(p.promo)}</span><b>${salesVal(p, r.period.metric)}</b></li>`).join('')}</ul>`
          : '<p class="muted small">В отчёте за этот период ваших продаж нет.</p>';
      }
      if (kind === 'people') {
        const m = (r.pharmBoard || []).find((x) => x.isMine);
        if (m) phHtml = `<p class="small">Моя аптека <b>${esc(m.name)}</b>: <b>${m.place}</b> место из ${r.pharmBoard.length} · ${salesVal(m, r.period.metric)}</p>`;
      } else {
        const m = r.mine;
        if (m) phHtml = `<p class="${kind !== 'pharmacy' ? 'small' : 'sales-me'}">${kind !== 'pharmacy' ? `Моя аптека <b>${esc(m.short)}</b>: <b>${m.place}</b> место из ${r.total} · ${pct1(m.pctAvg)}`
          : `<span class="sales-me__place">${m.place}</span><span><b>${esc(m.short)}</b> — место из ${r.total}<small>итоговый процент ${pct1(m.pctAvg)} · по количеству ${pct1(m.pctQty)}</small></span>`}</p>`;
        else if (kind === 'pharmacy' && r.myBranch) phHtml = `<p class="muted small">Аптека «${esc(r.myBranch)}» не найдена в отчёте — попросите руководителя указать аптеку так, как в отчёте (например, «Аптека №7» или «ФП №55»).</p>`;
      }
      if (!meHtml && !phHtml) return;
      box.hidden = false;
      box.innerHTML = `<h3>${kind === 'pharmacy' ? 'Продажи по акциям — моя аптека' : 'Мои продажи по акциям'}</h3>
        <p class="muted small">${esc(r.period.title)}</p>
        ${meHtml}${phHtml}
        <a class="btn btn--ghost btn--sm" href="#/sales">Все рейтинги</a>`;
    } catch (e) { /* без блока */ }
  }

  // Excel читаем в браузере библиотекой SheetJS (загружается только при импорте)
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve();
    return loadXlsx.p || (loadXlsx.p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
      s.onload = resolve;
      s.onerror = () => { loadXlsx.p = null; reject(new Error('Не удалось загрузить модуль чтения Excel. Проверьте интернет или сохраните файл как CSV.')); };
      document.head.appendChild(s);
    }));
  }

  const SALES_ROLES = [['', '— не загружать'], ['name', 'ФИО сотрудника'], ['login', 'Логин'], ['branch', 'Аптека'], ['promo', 'Акция / товар'], ['qty', 'Количество, шт.'], ['amount', 'Сумма, руб.'], ['promoCol', 'Продажи по акции (колонка = акция)']];
  function guessRole(head) {
    const h = norm(head);
    if (/логин|login/.test(h)) return 'login';
    if (/сумм|руб|лей|выручк|стоимост|оборот/.test(h)) return 'amount';
    if (/кол-?во|колич|шт|упак|продано|qty/.test(h)) return 'qty';
    if (/акци|товар|наименован|препарат|позици|номенклат/.test(h)) return 'promo';
    if (/аптек|филиал|точк|подраздел|магазин|отделени/.test(h)) return 'branch';
    if (/фио|ф\.и\.о|сотрудник|фармацевт|провизор|продав|работник|фамил|имя/.test(h)) return 'name';
    return '';
  }
  const toNum = (v) => {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    const n = parseFloat(String(v || '').replace(/[\s ]/g, '').replace(/[^\d,.-]/g, '').replace(',', '.'));
    return isFinite(n) ? n : 0;
  };
  function defaultSalesTitle() {
    const d = new Date();
    const m = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
    if (d.getDate() > 15) return `1–15 ${m[d.getMonth()]} ${d.getFullYear()}`;
    const p = new Date(d.getFullYear(), d.getMonth(), 0); // последний день прошлого месяца
    return `16–${p.getDate()} ${m[p.getMonth()]} ${p.getFullYear()}`;
  }

  function openSalesImport() {
    modal.sales = null;
    modal.innerHTML = `
      <form id="sales-form" class="modal__body modal__body--wide">
        <h2>Загрузка рейтинга продаж</h2>
        <p class="muted small">Excel-файл от руководства (.xlsx, .xls или .csv). Бланк «аптеки по колонкам, товары по строкам» с планом на 1 фармацевта распознаётся автоматически — сайт сам посчитает выполнение плана. Подходят и таблицы продаж по сотрудникам.</p>
        <div class="field-row">
          <div class="field"><label for="sales-title">Период</label><input id="sales-title" name="title" maxlength="120" required value="${esc(defaultSalesTitle())}"></div>
          <div class="field"><label for="sales-file">Файл</label><input id="sales-file" type="file" accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" required></div>
        </div>
        <div id="sales-map"></div>
        <label class="check"><input type="checkbox" name="all" checked> Все сотрудники из файла участвуют в рейтинге — список проверен руководством (заведующие и консультанты из файла не пропускаются)</label>
        <label class="check"><input type="checkbox" name="replace" checked> Если период с таким названием уже загружен — заменить</label>
        <label class="check"><input type="checkbox" name="announce"> Сообщить всем в Telegram</label>
        <div class="form-msg"></div>
        <div class="btn-row"><button class="btn btn--primary">Загрузить</button><button type="button" class="btn btn--ghost" data-close>Отмена</button></div>
      </form>`;
    modal.showModal();
    modal.querySelector('#sales-file').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      const box = modal.querySelector('#sales-map');
      if (!file) return;
      box.innerHTML = '<p class="muted small">Читаем файл…</p>';
      try {
        await loadXlsx();
        const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
        const fin = parseFinal(wb);
        const blank = fin ? null : parseBlank(wb);
        if (blank && blank.noPlan) {
          modal.sales = null;
          box.innerHTML = formError('Это выгрузка продаж без плана (аптеки по колонкам, но нет колонки «План на 1 фарм»). Загрузите бланк с планом на 1 фармацевта — например, «Бланк с 01-15.11.26».');
          return;
        }
        const pharm = blank || parseReport(wb);
        if (pharm) {
          modal.sales = { wb, pharm };
          if (pharm.title) modal.querySelector('#sales-title').value = pharm.title;
          const brands = new Set(pharm.groups.map((g) => g.brand)).size;
          if (pharm.people) {
            const withB = pharm.people.filter((p) => p.branch).length;
            const phs = new Set(pharm.people.filter((p) => p.branch).map((p) => p.branch.toLowerCase().replace(/\s+/g, ''))).size;
            box.innerHTML = `<div class="note"><b>Распознан бланк по сотрудникам</b> (${esc(pharm.sheet)}): сотрудников — <b>${pharm.people.length}</b>, товарных групп с планом — <b>${pharm.groups.length}</b>, брендов — <b>${brands}</b>.
              ${withB ? `Аптека указана в файле у ${withB} (аптек — ${phs}).` : 'Аптеки в файле не указаны — сайт возьмёт аптеку из профиля сотрудника.'}
              Сайт посчитает выполнение плана каждого сотрудника, а рейтинг аптек соберёт из их продаж.</div>
              <details class="small"><summary>Сотрудники из файла</summary><ul>${pharm.people.map((p) => `<li>${esc(p.name)}${p.branch ? ' — ' + esc(p.branch) : ''}</li>`).join('')}</ul></details>
              <details class="small"><summary>Товарные группы и план на 1 фармацевта</summary><ul>${pharm.groups.map((g) => `<li>${esc(g.brand)} · ${esc(g.name)} — ${fmtNum(g.plan1)} уп.</li>`).join('')}</ul></details>`;
            return;
          }
          const staff = pharm.pharmacies.reduce((a, p) => a + p.pharmacists, 0);
          box.innerHTML = `<div class="note"><b>Распознан бланк по аптекам</b> (${esc(pharm.sheet)}): аптек — <b>${pharm.pharmacies.length}</b>, фармацевтов — <b>${fmtNum(staff)}</b>, товарных групп с планом — <b>${pharm.groups.length}</b>, брендов — <b>${brands}</b>.
            Сайт сам посчитает выполнение плана по каждой аптеке, бренду и позиции. Сотрудники увидят свою аптеку по полю «Аптека» в профиле.</div>
            <details class="small"><summary>Товарные группы и план на 1 фармацевта</summary><ul>${pharm.groups.map((g) => `<li>${esc(g.brand)} · ${esc(g.name)} — ${fmtNum(g.plan1)} уп.</li>`).join('')}</ul></details>`;
          return;
        }
        const pc = fin || parsePct(wb);
        if (pc) {
          modal.sales = { wb, pct: pc };
          if (pc.title) modal.querySelector('#sales-title').value = pc.title;
          box.innerHTML = `<div class="note"><b>Распознаны готовые проценты выполнения плана</b> (${esc(pc.sheets.join(', '))}): аптек — <b>${pc.pharmacies.length}</b>, сотрудников — <b>${pc.people.length}</b>.
            Сайт ничего не пересчитывает: показывает только итоговые проценты из файла и расставляет места — без разбивки по брендам и позициям.</div>
            ${pc.pharmacies.length ? `<details class="small"><summary>Аптеки из файла</summary><ul>${pc.pharmacies.map((p) => `<li>${esc(p.name)} — ${pct1(p.pct)}</li>`).join('')}</ul></details>` : '<p class="note">В файле нет таблицы по аптекам. Если этот период уже загружен с процентами аптек, они сохранятся.</p>'}
            ${pc.people.length ? `<details class="small"><summary>Сотрудники из файла</summary><ul>${pc.people.map((p) => `<li>${esc(p.name)}${p.branch ? ' — ' + esc(p.branch) : ''} — ${pct1(p.pct)}</li>`).join('')}</ul></details>` : '<p class="note">В файле нет таблицы по сотрудникам. Если этот период уже загружен с рейтингом сотрудников, он сохранится.</p>'}`;
          return;
        }
        modal.sales = { wb, sheet: wb.SheetNames[0] };
        salesMapRender();
      } catch (err) { box.innerHTML = formError(err.message || 'Не удалось прочитать файл.'); }
    });
  }

  function salesMapRender() {
    const st = modal.sales;
    const box = modal.querySelector('#sales-map');
    const rows = window.XLSX.utils.sheet_to_json(st.wb.Sheets[st.sheet], { header: 1, raw: true, defval: '' })
      .filter((r) => r.some((c) => String(c).trim() !== ''));
    if (!rows.length) { box.innerHTML = formError('Лист пустой.'); return; }
    // Строка заголовков — первая (из первых 15), где узнаются названия колонок
    let hi = rows.slice(0, 15).findIndex((r) => r.filter((c) => guessRole(String(c))).length >= 2);
    if (hi < 0) hi = 0;
    const heads = rows[hi].map((c, i) => String(c).trim() || `Колонка ${i + 1}`);
    const data = rows.slice(hi + 1);
    let roles = heads.map(guessRole);
    if (!roles.includes('qty') && !roles.includes('amount')) {
      // Широкая таблица: числовые колонки без явной роли — это акции
      roles = roles.map((r, i) => (r === '' && !/итог|всего|total|№|^n$/i.test(heads[i]) && data.length && data.filter((d) => typeof d[i] === 'number' || /^\s*[\d\s.,]+\s*$/.test(String(d[i]))).length >= data.length * 0.6 ? 'promoCol' : r));
    }
    st.heads = heads; st.data = data; st.roles = roles;
    box.innerHTML = `
      ${st.wb.SheetNames.length > 1 ? `<div class="field"><label for="sales-sheet">Лист</label><select id="sales-sheet">${st.wb.SheetNames.map((n) => `<option ${n === st.sheet ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>` : ''}
      <p class="small"><b>Что в колонках?</b> Проверьте, что сайт понял файл правильно, и при необходимости поправьте.</p>
      <div class="table-scroll"><table class="sales-map"><tr><th>Колонка в файле</th><th>Пример</th><th>Что это</th></tr>
        ${heads.map((h, i) => `<tr><td>${esc(h)}</td><td class="muted small">${esc(data.slice(0, 3).map((d) => String(d[i] ?? '')).filter(Boolean).join(' · ').slice(0, 60))}</td>
          <td><select data-sales-role="${i}">${SALES_ROLES.map(([v, l]) => `<option value="${v}" ${roles[i] === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('')}
      </table></div>
      <p class="muted small" id="sales-summary"></p>`;
    const sheetSel = box.querySelector('#sales-sheet');
    if (sheetSel) sheetSel.addEventListener('change', () => { st.sheet = sheetSel.value; salesMapRender(); });
    box.querySelectorAll('[data-sales-role]').forEach((sel) => sel.addEventListener('change', () => { st.roles[Number(sel.dataset.salesRole)] = sel.value; salesSummary(); }));
    salesSummary();
  }

  function salesRows() {
    const st = modal.sales;
    if (!st || !st.data) return [];
    const col = (role) => st.roles.indexOf(role);
    const [cName, cLogin, cBranch, cPromo, cQty, cAmount] = ['name', 'login', 'branch', 'promo', 'qty', 'amount'].map(col);
    const promoCols = st.roles.map((r, i) => (r === 'promoCol' ? i : -1)).filter((i) => i >= 0);
    const out = [];
    st.data.forEach((d) => {
      const name = cName >= 0 ? String(d[cName] ?? '').trim() : '';
      const login = cLogin >= 0 ? String(d[cLogin] ?? '').trim() : '';
      if (!name && !login) return;
      if (/^(итог|всего|total)/i.test(name)) return;
      const base = { name, login, branch: cBranch >= 0 ? String(d[cBranch] ?? '').trim() : '' };
      if (promoCols.length) {
        promoCols.forEach((i) => { const q = toNum(d[i]); if (q > 0) out.push({ ...base, promo: st.heads[i], qty: q, amount: 0 }); });
      } else {
        const qty = cQty >= 0 ? toNum(d[cQty]) : 0;
        const amount = cAmount >= 0 ? toNum(d[cAmount]) : 0;
        if (qty > 0 || amount > 0) out.push({ ...base, promo: cPromo >= 0 ? String(d[cPromo] ?? '').trim() : '', qty, amount });
      }
    });
    return out;
  }

  function salesSummary() {
    const el = modal.querySelector('#sales-summary');
    if (!el) return;
    const st = modal.sales;
    const rows = salesRows();
    const problems = [];
    if (!st.roles.includes('name') && !st.roles.includes('login')) problems.push('выберите колонку с ФИО или логином');
    if (!st.roles.includes('qty') && !st.roles.includes('amount') && !st.roles.includes('promoCol')) problems.push('выберите колонку с количеством или суммой (или отметьте колонки акций)');
    const people = new Set(rows.map((r) => r.login || r.name)).size;
    const promos = new Set(rows.map((r) => r.promo)).size;
    el.innerHTML = problems.length ? `<span class="form-error">Нужно: ${problems.join('; ')}.</span>`
      : `Будет загружено: <b>${rows.length}</b> ${plural(rows.length, 'строка', 'строки', 'строк')}, сотрудников — <b>${people}</b>, акций — <b>${promos}</b>.`;
  }

  function showSalesResult(r) {
    modal.innerHTML = `
      <div class="modal__body">
        <h2>Рейтинг загружен</h2>
        <p>Строк: <b>${r.rows}</b>. Найдено сотрудников Академии: <b>${r.matched}</b>. Рейтинг считается по ${r.metric === 'amount' ? 'сумме продаж' : 'количеству упаковок'}.</p>
        ${r.unmatchedCount ? `<p class="note">Не найдены среди сотрудников: <b>${r.unmatchedCount}</b>. Они есть в рейтинге, но не увидят свои продажи в личном кабинете. Проверьте, совпадают ли ФИО в отчёте и в Академии (или добавьте в отчёт колонку с логином).</p>
          <details><summary>Кто не найден</summary><ul class="small">${r.unmatched.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : '<p class="muted small">Все сотрудники из файла найдены.</p>'}
        <div class="btn-row" style="margin-top:16px"><a class="btn btn--primary" href="#/sales" data-close>Открыть рейтинг</a><button class="btn btn--ghost" data-close>Закрыть</button></div>
      </div>`;
  }

  /* ───────────── Раздел «Ортопедия» (блоки по ассортименту Крейт) ───────────── */
  const ORTHO = window.ORTHO || { blocks: [] };
  const orthoBlocks = () => ORTHO.blocks.map(findCourse).filter(Boolean);
  const isOrtho = (c) => c && c.category === 'ortho';
  const orthoName = (c) => { const t = c.title.replace(/^Ортопедия\. Блок \d+:\s*/, ''); return t.charAt(0).toUpperCase() + t.slice(1); };

  // Видео и презентации блока — материалы, привязанные к блоку (загруженные файлы или ссылки на Google Диск, YouTube)
  function orthoVideosHtml(c) {
    const mine = (mats.list || []).filter((m) => isVideo(m) && m.course === c.id);
    // Презентации и PDF, привязанные к блоку
    const docs = (mats.list || []).filter((m) => !isVideo(m) && m.course === c.id);
    const notes = (ORTHO.notes || []).filter((n) => n.block === c.id);
    if (!mine.length && !docs.length && !notes.length) return '';
    return `<ul class="ortho-videos">
      ${mine.map((m) => `<li><button type="button" class="ortho-video" data-play="${m.id}"><span class="ortho-video__play" aria-hidden="true">▶</span><span>${esc(m.title)}<small>${esc(videoMeta(m))}</small></span></button></li>`).join('')}
      ${notes.map((n) => `<li><a class="ortho-video ortho-video--note" href="#/ortho/note/${n.id}"><span class="ortho-video__play" aria-hidden="true">Аа</span><span>${esc(n.title)}<small>Конспект видео Крейт · читать</small></span></a></li>`).join('')}
      ${docs.map((m) => `<li><a class="ortho-video ortho-video--doc${isPpt(m) && !m.pdf ? ' ortho-video--ppt' : ''}" ${matOpen(m)}><span class="ortho-video__play" aria-hidden="true">${isPpt(m) ? 'PPT' : 'PDF'}</span><span>${esc(m.title)}<small>${pptOnly(m) ? 'Презентация PowerPoint · скачать' : 'Презентация · открыть на сайте'}${m.brand ? ' · ' + esc(m.brand) : ''}</small></span></a></li>`).join('')}
    </ul>`;
  }
  // Все материалы по ортопедии: направление «Ортопедия», привязка к блоку или бренд «Крейт»
  const isOrthoMat = (m) => m.category === 'ortho' || ORTHO.blocks.includes(m.course) || /крейт|kreit/i.test((m.brand || '') + ' ' + m.title);
  function fillOrtho() {
    document.querySelectorAll('[data-ortho-videos]').forEach((box) => {
      const c = findCourse(box.dataset.orthoVideos);
      if (!c) return;
      const html = orthoVideosHtml(c);
      box.innerHTML = html;
      const wrap = box.closest('.ortho-course-media');
      if (wrap) wrap.hidden = !html;
    });
    const grid = document.getElementById('ortho-mats');
    if (grid && mats.list) {
      const list = mats.list.filter(isOrthoMat);
      grid.innerHTML = list.length ? list.map(matCard).join('')
        : `<div class="empty">Материалов пока нет.${isEditor() ? ' Нажмите «+ Добавить материал»: презентацию, PDF или видео.' : ''}</div>`;
    }
  }
  function loadOrthoVideos() {
    fillOrtho();
    if (mode !== 'server') return;
    call('materials').then((r) => { mats.list = withStatic(r.materials); fillOrtho(); }).catch(() => {});
  }

  // Конспект обучающего видео Крейт
  function viewOrthoNote(id) {
    const n = (ORTHO.notes || []).find((x) => x.id === id);
    if (!n) return viewNotFound();
    const b = findCourse(n.block);
    return `
      <div class="wrap narrow">
        <div class="crumbs"><a href="#/">Главная</a> / <a href="#/ortho">Ортопедия</a>${b ? ` / <a href="#/course/${b.id}">${esc(orthoName(b))}</a>` : ''}</div>
        <span class="ortho-note__tag">Конспект видео Крейт</span>
        <h1>${esc(n.title)}</h1>
        ${n.video ? `<p class="muted small">По видеоролику «${esc(n.video)}». Конспект составлен по расшифровке речи; при расхождении с инструкцией изделия ориентируйтесь на инструкцию.</p>` : ''}
        <article class="lesson">${n.html}</article>
        <div class="btn-row" style="margin-top:24px">${b ? `<a class="btn btn--primary" href="#/course/${b.id}">К блоку «${esc(orthoName(b))}»</a><a class="btn btn--ghost" href="#/quiz/${b.id}">Тест по блоку</a>` : ''}<a class="btn btn--ghost" href="#/ortho">Все материалы Крейт</a></div>
      </div>`;
  }

  function viewOrtho() {
    const blocks = orthoBlocks();
    const passed = blocks.filter(isPassed).length;
    const done = blocks.length ? Math.round((blocks.reduce((sum, c) => sum + courseProgress(c), 0)) / blocks.length) : 0;
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Ортопедия</div>
        <section class="ortho-hero">
          <div>
            <span class="ortho-hero__kicker">Раздел по ассортименту Крейт</span>
            <h1>Ортопедия</h1>
            <p>Всё по Крейту в одном месте: корректоры осанки и корсеты, послеоперационные и грыжевые бандажи, изделия после мастэктомии, стельки, магнитотерапия, компрессионный трикотаж и новинки. ${blocks.length} ${plural(blocks.length, 'блок', 'блока', 'блоков')} — в каждом уроки, видео и презентации поставщика и тест из 20 вопросов; ниже — все материалы Крейт.</p>
          </div>
          <aside class="ortho-hero__stat">
            <b>${passed} из ${blocks.length}</b><span>${plural(passed, 'блок сдан', 'блока сдано', 'блоков сдано')}</span>
            ${progressBar(done)}
          </aside>
        </section>
        ${showcasePromo('kreit')}
        <div class="ortho-blocks">
          ${blocks.map((c, i) => {
            const next = nextStepFor(c);
            const res = quizResult(c);
            return `
          <article class="ortho-block">
            <div class="ortho-block__head"><span class="ortho-block__icon" aria-hidden="true">${c.icon}</span><span class="ortho-block__num">Блок ${i + 1}</span>${isPassed(c) ? '<span class="badge badge--done">сдан ✓</span>' : ''}</div>
            <h2><a href="#/course/${c.id}">${esc(orthoName(c))}</a></h2>
            <p class="muted small">${esc(c.short)}</p>
            <ol class="ortho-lessons">${c.lessons.map((l, k) => `<li class="${isLessonDone(c, k) ? 'done' : ''}"><a href="#/lesson/${c.id}/${k + 1}">${esc(l.title)}</a></li>`).join('')}</ol>
            <div data-ortho-videos="${c.id}">${orthoVideosHtml(c)}</div>
            <div class="ortho-block__foot">
              ${progressBar(courseProgress(c))}
              <div class="btn-row">
                <a class="btn btn--primary btn--sm" href="${next.href}">${next.label}</a>
                <a class="btn btn--ghost btn--sm" href="#/quiz/${c.id}">${isPassed(c) ? 'Тест сдан ✓' : `Тест · ${c.quiz.length} вопросов`}</a>
              </div>
              ${res ? `<p class="muted small">Лучший результат: ${pct(res.best)}%</p>` : ''}
            </div>
          </article>`;
          }).join('')}
        </div>
        ${mode === 'server' ? `<section class="ortho-mats">
          <div class="section__head"><div><h2 style="margin:0">Материалы Крейт</h2><p class="muted small" style="margin:4px 0 0">Презентации, PDF и обучающие видео по ортопедии.</p></div>
            ${isEditor() ? '<button class="btn btn--primary btn--sm" data-ortho-new>+ Добавить материал</button>' : ''}</div>
          ${isEditor() ? '<p class="muted small">Чтобы материал появился внутри блока, при добавлении выберите блок в поле «Курс с тестом по этой теме». Направление «Ортопедия» уже выбрано.</p>' : ''}
          ${(ORTHO.notes || []).length ? `<h3 class="ortho-sub">Конспекты обучающих видео</h3>
          <div class="ortho-notes">${ORTHO.notes.map((n) => { const b = findCourse(n.block); return `<a class="ortho-note" href="#/ortho/note/${n.id}"><span class="ortho-note__tag">Конспект</span><b>${esc(n.title)}</b><small>${b ? esc(orthoName(b)) : ''}</small></a>`; }).join('')}</div>
          <h3 class="ortho-sub">Презентации и видео</h3>` : ''}
          <div class="mat-grid" id="ortho-mats"><p class="muted">Загружаем материалы…</p></div>
        </section>` : ''}
        <section class="ortho-news">
          <h2>Новинки Крейт</h2>
          <ul>${(ORTHO.novelties || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
          <a class="btn btn--ghost btn--sm" href="#/lesson/ortho_foot/4">Что важно знать о новинках →</a>
        </section>
        <p class="muted small">Поставщик: ${esc(ORTHO.supplier || '')}. Каталог: <a href="${esc(ORTHO.site || '#')}" target="_blank" rel="noopener">kreitspb.ru ↗</a> · <a href="${esc(ORTHO.youtube || '#')}" target="_blank" rel="noopener">YouTube-канал Крейт ↗</a>. Материалы носят обучающий характер; показания и режим ношения изделия определяет врач.</p>
      </div>`;
  }

  /* ───────────── Бренд-витрины (Revyline, MIXIT, VOIS, Крейт) ───────────── */
  const RV = window.REVYLINE || { groups: [], items: [] };
  const isRevyline = (c) => c && /^revyline_/.test(c.id);
  const isBioderma = (c) => c && /^bioderma_/.test(c.id);
  // Полоса фото товаров в уроке: <div class="prod-strip" data-rv="id,id"></div> → карточки из витрины Revyline
  function rvStrips(html) {
    return String(html).replace(/<div class="prod-strip" data-rv="([^"]+)"><\/div>/g, (m, ids) => {
      const items = ids.split(',').map((id) => RV.items.find((it) => it.id === id.trim())).filter(Boolean);
      return items.length ? `<div class="prod-strip">${items.map((it) => `<a class="prod-strip__item" href="${esc(it.url)}" target="_blank" rel="noopener" title="Открыть на revyline.ru"><img src="brands/revyline/${esc(it.id)}.webp" alt="" width="440" height="440" loading="lazy"><b>${esc(it.name)}</b><small>${esc(it.note || '')}</small></a>`).join('')}</div>` : '';
    });
  }
  const SHOWCASES = {
    revyline: {
      data: RV, name: 'Revyline', host: 'revyline.ru', img: 'brands/revyline/', theme: '',
      kicker: 'Бренд-витрина · гигиена полости рта',
      intro: 'Ирригаторы, звуковые и мануальные щётки, пасты, ополаскиватели и аксессуары — с фотографиями, отличиями и ссылкой на урок, где товар разобран. Покажите покупателю фото и выберите вместе.',
      hero: ['rl-450-neo', 'rl-075-black-by-dr-baburov', 'swit-rl-460', 'rl-095-capybara-voice'], promo: ['rl-640-neo', 'rl-060', 'rl-095-kids'],
      tests: [['revyline_irrigators', 'Ирригаторы'], ['revyline_electric', 'Электрические щётки'], ['revyline_manual', 'Мануальные щётки'], ['revyline_care', 'Пасты, ополаскиватели, аксессуары'], ['revyline_sales', 'Экспертная консультация и продажи']],
      promoText: 'ирригаторы, щётки, пасты и аксессуары',
      star: 'Основа ассортимента',
      foot: '★ — модели, которые бренд называет основой ассортимента Вивафарм; наличие в своей аптеке проверяйте по остаткам.'
    },
    mixit: {
      data: window.MIXIT || { groups: [], items: [] }, name: 'MIXIT', host: 'mixit.ru', img: 'brands/mixit/', theme: ' rv--mixit',
      kicker: 'Бренд-витрина · декоративная косметика и уход',
      intro: 'MIXIT Make Up — тон, румяна, тушь, брови, губы и аксессуары — и хиты ухода за лицом, телом и волосами. Фото, «кому подходит» и короткие подсказки для консультации у полки.',
      hero: ['foundation-only-matte-01-30-ml', 'lashlust-volume-max-mascara', 'beauty-contour-palette-3-in-1-01', 'pdrn-face-serum-30-ml'], promo: ['lashlust-volume-max-mascara', 'powder-lipstick-05', 'pdrn-face-serum-30-ml'],
      tests: [],
      pdfs: [['catalogs/mixit-make-up.pdf', 'Каталог MIXIT Make Up', 'все оттенки и названия линеек · PDF']],
      promoText: 'макияж и уход: тон, тушь, губы, лицо, тело, волосы',
      star: 'Хит',
      foot: '★ Хит — флагманские продукты линейки по каталогу и сайту бренда. Оттенки, объёмы и наличие в аптеке сверяйте по остаткам.'
    },
    vois: {
      data: window.VOIS || { groups: [], items: [] }, name: 'VOIS', host: 'vois.ru', img: 'brands/vois/', theme: ' rv--vois',
      kicker: 'Бренд-витрина · уход за лицом, волосами и телом',
      intro: 'Профессиональный уход по понятной цене: очищение, сыворотки, кремы, SPF, патчи и маски, шампуни и маски для волос, уход за телом. Фото, «кому подходит» и аптечные подсказки — что сказать и о чём предупредить.',
      hero: ['blemish-control-serum', 'health-hair-mask', 'patch-pink-80', 'face-cream-day'], promo: ['patch-pink-80', 'health-hair-mask', 'enzyme-powder'],
      tests: [],
      promoText: 'лицо, SPF, патчи, волосы и тело',
      star: 'Бестселлер',
      foot: '★ Бестселлер — по отметкам на сайте бренда. Объёмы и наличие в аптеке сверяйте по остаткам.'
    },
    kreit: {
      data: window.KREIT || { groups: [], items: [] }, name: 'Крейт', host: 'kreitspb.ru', img: 'brands/kreit/', theme: ' rv--kreit',
      crumb: '<a href="#/ortho">Ортопедия</a> / ',
      kicker: 'Бренд-витрина · ортопедия и компрессионный трикотаж',
      intro: 'Реклинаторы и корсеты, послеоперационные и грыжевые бандажи, изделия после мастэктомии, стельки, магниты и грелки, компрессионный трикотаж и бандажи на суставы — с фото, отличиями моделей и ссылкой на урок раздела «Ортопедия», где тема разобрана.',
      hero: ['b-502-6mr', 'kr-394', 'sk-140', 'b-333'], promo: ['b-503-e', 'kr-294', 'sk-140'],
      tests: [['ortho_spine', 'Спина и осанка'], ['ortho_postop', 'После операций и грыжи'], ['ortho_mastectomy', 'После мастэктомии'], ['ortho_foot', 'Стопа, магниты, новинки'], ['ortho_compression', 'Компрессионный трикотаж']],
      sell: kreitRules,
      promoText: 'корсеты, бандажи, стельки, трикотаж',
      star: 'Ходовая',
      foot: '★ Ходовая — модели, с которых удобно начинать подбор. Размер подбирается только по меркам из таблицы производителя; наличие в аптеке сверяйте по остаткам.'
    },
    b818: {
      data: window.B818 || { groups: [], items: [] }, name: '8.1.8 Beauty Formula', host: 'презентация', img: 'brands/818/', theme: ' rv--b818',
      hostTitle: 'Открыть слайд презентации бренда', unit: ['линия', 'линии', 'линий'],
      source: 'Фото и состав линий — из презентации бренда «Все линии»',
      kicker: 'Бренд-витрина · косметика для чувствительной кожи',
      intro: '14 линий для лица, волос и тела с защитой кожи от стресса (Stress Block Complex) и процентом активного компонента на упаковке. Подбор по двум вопросам — возраст и задача кожи; в карточке — кому подходит, ключевые активы и весь состав линии.',
      hero: ['hyaluronic', 'pure', 'panthenol', 'collagen'], promo: ['hyaluronic', 'pure', 'panthenol'],
      tests: [['brand_818', '8.1.8 Beauty Formula: все линии бренда']],
      pdfs: [['catalogs/818-beauty-formula-vse-linii.pdf', 'Презентация «Все линии»', '38 слайдов: бренд, Stress Block Complex, состав и активы каждой линии · PDF'],
        ['catalogs/818-beauty-formula-kratko.pdf', 'Все линии кратко — таблица', 'шпаргалка на 2 страницы: возраст, тип кожи, компоненты · PDF'],
        ['catalogs/818-rukovodstvo-po-prodazham.pdf', 'Руководство по аптечным продажам', 'алгоритм консультации, скрипты и возражения по линиям · PDF']],
      sell: b818Guide,
      shopTitle: 'Витрина 8.1.8: все линии с фото и составом',
      promoText: 'возрастные линии, задачи кожи, SPF, пантенол, волосы',
      star: 'Хит',
      foot: '★ Хит — линии, с которых удобно начинать знакомство покупателя с брендом. Состав линий — по презентации бренда; наличие в аптеке сверяйте по остаткам.'
    },
    masstige: {
      data: window.MASSTIGE || { groups: [], items: [] }, name: 'Masstige', host: 'masstige.by', img: 'brands/masstige/', theme: ' rv--masstige',
      hostTitle: 'Открыть товар на masstige.by',
      source: 'Фото, состав и описания — с сайта бренда masstige.by',
      kicker: 'Бренд-витрина · уход за лицом, телом и волосами',
      intro: 'Белорусский бренд доступной космецевтики: 13 линий под конкретные задачи — чувствительная и обезвоженная кожа, жирная и проблемная, кислоты и ретинол, антивозрастной уход, пигментация и отёки, SPF, тело и профессиональный уход за волосами Hair Focus. В карточке — главное о средстве и подсказки «как советовать»; выше витрины — навигатор по запросам покупателя, схема ухода и правила сочетания активов.',
      hero: ['vmw-lamellar-cream', 'retinol-shot', 'youth-pigment-serum', 'hair-mist'], promo: ['vmw-micellar-cer', 'lift-serum-corrector', 'hair-growth-spray'],
      tests: [['brand_masstige', 'Masstige: уход за кожей и волосами']],
      sell: masstigeGuide,
      shopTitle: 'Витрина Masstige: все средства с фото',
      promoText: 'лицо, SPF, тело и волосы — подбор по задаче кожи',
      star: 'Хит',
      foot: '★ Хит — отметка «Хит» на сайте бренда. Объёмы — по сайту бренда; наличие в аптеке сверяйте по остаткам.'
    },
    belor: {
      data: window.BELOR || { groups: [], items: [] }, name: 'Belor Design', host: 'belordesign.by', img: 'brands/belor/', theme: ' rv--belor',
      hostTitle: 'Открыть товар на belordesign.by', unit: ['линия', 'линии', 'линий'],
      source: 'Фото, оттенки и описания — с сайта бренда',
      kicker: 'Бренд-витрина · декоративная косметика',
      intro: 'Тон, пудра, скульптор и румяна, тушь, подводки, тени, брови, помады и блески — 85 линий, больше 350 оттенков. В каждой карточке — текстура и финиш, палитра с цветом образцов и подсказки: какой оттенок кому подойдёт. Выше витрины — навигатор по запросам покупателя и шпаргалки по цвету и текстурам.',
      hero: ['nude-foundation', 'be-color', 'browista', 'velvet-blush'], promo: ['be-color', 'intellect-mascara', 'trio'],
      tests: [['brand_belor', 'Belor Design: цвет и текстуры']],
      sell: belorGuide,
      shopTitle: 'Витрина Belor Design: все линии с оттенками',
      promoText: 'тон, тушь, тени, помады — оттенки и подбор цвета',
      star: 'Хит',
      foot: '★ Хит — отметка «хит» на сайте бренда. Кружки оттенков — по образцам с сайта бренда, на экране цвет может отличаться: показывайте покупателю тестер.'
    },
    bioderma: {
      data: window.BIODERMA || { groups: [], items: [] }, name: 'Bioderma', host: 'naos.ru', img: 'brands/bioderma/', theme: ' rv--bioderma',
      kicker: 'Бренд-раздел · аптечная дерматологическая косметика',
      intro: 'Девять гамм под девять задач кожи: сухость и атопия, обезвоженность, чувствительность и покраснения, повреждённая кожа, жирная и проблемная кожа, пигментация, солнцезащита, детская кожа и кожа головы. Витрина с фото, пять курсов с тестами, навигатор «вопрос → гамма» и презентация бренда.',
      hero: ['sensibio-h2o', 'atoderm-intensive-balm', 'cicabio-cream', 'photoderm-ped-spray'], promo: ['sensibio-h2o', 'cicabio-cream', 'photoderm-xdefense'],
      tests: [['bioderma_dry', 'Atoderm и Hydrabio — сухая и обезвоженная кожа'], ['bioderma_sensitive', 'Sensibio и Cicabio — чувствительная и повреждённая кожа'], ['bioderma_problem', 'Sébium и Pigmentbio — проблемная кожа и пигментация'], ['bioderma_photoderm', 'Photoderm — солнцезащита'], ['bioderma_kids_scalp', 'ABCDerm, Nodé и итоговый навигатор']],
      pdfs: [['catalogs/bioderma-prezentaciya.pdf', 'Итоговая презентация Bioderma для фармацевтов', '83 слайда: все гаммы, алгоритмы «за 30 секунд» и шпаргалки · PDF']],
      sell: biodermaGuide,
      shopTitle: 'Витрина Bioderma: товары с фото',
      promoText: 'девять гамм от Atoderm до Nodé, навигатор «вопрос → гамма»',
      star: 'Хит',
      foot: '★ Хит — бестселлеры и хиты по отметкам сайта naos.ru и базовые продукты гамм по презентации. Объёмы, оттенки и наличие в аптеке сверяйте по остаткам.'
    }
  };
  /* Навигатор 8.1.8 «покупатель говорит → какая линия» — над витриной */
  function b818Guide() {
    const go = (g, t) => `<button class="rvs-go" data-rv="b818:${g}">${esc(t)} →</button>`;
    const g = [
      ['🌱', '25+ · B. Vitamin', '«Хочу начать ухаживать, кожа устаёт к вечеру»', 'Сколько лет, много ли времени у экрана?', 'brand_818/2'],
      ['💧', '35+ · B. Hyaluronic', '«Кожа сухая, появились первые морщинки»', 'Чем сейчас ухаживает, нужен ли SPF днём?', 'brand_818/2'],
      ['🌸', '45+ · B. Collagen', '«Кожа потеряла упругость»', 'Какой уход уже есть: крем, сыворотка, глаза?', 'brand_818/2'],
      ['✨', 'B. Pure', '«Блестит, поры, высыпания»', 'Есть ли лечение у дерматолога? Не пересушивает ли кожу?', 'brand_818/3'],
      ['🫧', 'B. Moisture', '«Стягивает, шелушится, реагирует на всё»', 'Что вызывает реакцию? Нет ли мокнутия и сильного зуда?', 'brand_818/3'],
      ['🎯', 'B. Anti Pigment', '«Пятна после лета или после прыщиков»', 'Пользуется ли SPF каждый день?', 'brand_818/3'],
      ['🩹', 'B. Panthenol', '«Обгорела, обветрилась, кожа раздражена»', 'Нет ли пузырей и большой площади ожога? Для ребёнка?', 'brand_818/4'],
      ['☀️', 'B. Sun', '«Нужна защита от солнца, в том числе ребёнку»', 'Кому и на какую зону? Ребёнку есть 3 года?', 'brand_818/4']
    ].map(([i, t, say, ask, l]) => `<article class="rvs-why"><span class="rvs-why__i" aria-hidden="true">${i}</span><h3>${t}</h3><p>${say}<br><b>Спросите:</b> ${ask}</p><p><a href="#/lesson/${l}">Открыть урок →</a></p></article>`).join('');
    return `<h2 class="rv-h2">Покупатель говорит → какая линия</h2>
      <p class="muted">Два фильтра подбора: <b>возраст</b> (25+, 35+, 45+) и <b>задача кожи</b>. Все линии — для чувствительной кожи; на упаковке указан процент главного активного компонента — его удобно показать покупателю. При воспалении, мокнутии, ожоге с пузырями и ухудшении — к врачу.</p>
      <div class="rvs-whys">${g}</div>
      <div class="rvs rv-filters-go">${go('age', 'Возрастные линии')}${go('skin', 'Задачи кожи')}${go('care', 'Защита и восстановление')}${go('more', 'Волосы, тело, БАД')}</div>
      <a class="rv-test rv-video" href="#/materials" data-mat-q="8.1.8"><span class="rv-test__n">▶</span><span><b>Видеообучение по ТМ 8.1.8 Beauty Formula</b><small>запись обучения бренда, 39 минут · в разделе «Учебные материалы»</small></span></a>`;
  }
  /* Masstige: навигатор «покупатель говорит → какая линия», схема ухода и сочетание активов */
  function masstigeGuide() {
    const go = (g, t) => `<button class="rvs-go" data-rv="masstige:${g}">${esc(t)} →</button>`;
    const g = [
      ['💧', 'Стягивает, шелушится', '«Кожа сухая, щиплет от любого крема»', 'Сухость постоянная или после умывания? Нет ли мокнутия, трещин, сильного зуда?', 'Volcanic с церамидами: мицеллярная вода или пенка → тонер → сыворотка → ламеллярный крем.', 'masstige/2'],
      ['🌸', 'Краснеет и реагирует', '«Кожа реагирует на всё, щёки красные»', 'Краснеет от холода, еды, косметики? Есть ли прыщики и жжение (розацеа)?', 'Sensi Derm (пробиотики): гель → тонер → бустер; для сосудистой кожи — сыворотка и флюид Science of Youth для кожи, склонной к покраснению.', 'masstige/2'],
      ['✨', 'Блестит, поры', '«К обеду лицо блестит, поры видны»', 'Есть ли воспаления? Не пересушивает ли нынешний уход?', 'Matte Line: гель → матирующий лосьон, маска с глиной 1–2 раза в неделю; лёгкое увлажнение обязательно.', 'masstige/3'],
      ['🎯', 'Прыщики и чёрные точки', '«Высыпания, следы от прыщей»', 'Сколько лет? Лечится ли у дерматолога? Много ли воспалённых элементов?', 'Pure Balance Pro: гель → тоник → активная эмульсия, точечный стик; раз в неделю — энзимный пилинг.', 'masstige/3'],
      ['🧪', 'Хочу кислоты или ретинол', '«Хочу обновить кожу, убрать неровности»', 'Был ли опыт с активами? Беременность, кормление? Пользуется ли SPF?', 'Начинающим — Skin Cycling (4-ночной цикл); опытным — Retinol Shot; для пилинга дома — Acid Series. Утром — Sun Barrier SPF 50.', 'masstige/4'],
      ['🕰️', 'Морщины и упругость', '«Кожа потеряла упругость, контур поплыл»', 'Сколько лет, какой уход уже есть? Нужна сыворотка или крем?', 'Lift&Review с пептидами: сыворотка-корректор + эмульсия, для шеи — лифтинг-флюид; маска — к событию.', 'masstige/5'],
      ['🌗', 'Пигментные пятна', '«После лета появились пятна»', 'Давно ли пятно, меняется ли? Есть ли ежедневный SPF?', 'Science of Youth: сыворотка + флюид против пигментных пятен и обязательно SPF 50. Новое, растущее, неровное пятно — к дерматологу.', 'masstige/5'],
      ['☕', 'Отёки и «уставшее» лицо', '«Утром отёки, мешки под глазами»', 'Отёки только утром или весь день, есть ли отёки ног?', 'Caffeine Boost: флюид с кофеином 3%, крем для век с кофеином, лимфодренажный тоник-спрей. Стойкие отёки — к врачу.', 'masstige/5'],
      ['💇', 'Выпадают волосы', '«Волосы лезут, хочу отрастить»', 'Давно ли? Не после родов, болезни, диеты? Очагами или равномерно?', 'Hair Focus рост: шампунь-активатор → маска на длину → спрей по проборам курсом. Резкое и очаговое выпадение — к трихологу.', 'masstige/6'],
      ['🌾', 'Сухие, ломкие, блонд', '«Волосы сухие после осветления, желтят»', 'Окрашивает ли волосы, пользуется ли утюжком?', 'Реконструктор с кератином или бессульфатный шампунь + липидная маска, термозащита — спрей-дымка или масло; для блонда — шампунь и маска против желтизны.', 'masstige/6']
    ].map(([i, t, say, ask, offer, l]) => `<article class="rvs-why"><span class="rvs-why__i" aria-hidden="true">${i}</span><h3>${t}</h3><p>${say}<br><b>Спросите:</b> ${ask}</p><p><b>Предложите:</b> ${offer}</p><p><a href="#/lesson/brand_${l}">Открыть урок →</a></p></article>`).join('');
    const box = (i, t, rows) => `<article class="bl-cheat__box"><h3><span aria-hidden="true">${i}</span> ${t}</h3><ul>${rows.map((r) => `<li>${r}</li>`).join('')}</ul></article>`;
    const cheat = [
      box('🧴', 'Схема ухода: 5 шагов', [
        '<b>Очищение:</b> вечером — мицеллярная вода или гидрофильное масло, затем гель или пенка («двойное очищение»); утром достаточно геля.',
        '<b>Тонер:</b> возвращает комфорт после воды и готовит кожу к следующим шагам.',
        '<b>Сыворотка:</b> «решает задачу» — увлажнение, пятна, морщины, высыпания.',
        '<b>Крем, флюид или эмульсия:</b> закрывает уход; флюид — для жирной и комбинированной кожи, ламеллярный крем — для сухой.',
        '<b>SPF утром:</b> обязательно при кислотах, ретиноле и средствах от пигментации.']),
      box('🗓️', 'Skin Cycling: 4 ночи по кругу', [
        '<b>Ночь 1:</b> флюид с кислотами 5% AHA+BHA — отшелушивание.',
        '<b>Ночь 2:</b> флюид с ретинолом 1%.',
        '<b>Ночи 3 и 4:</b> флюид «мгновенное восстановление» с 2% пантенола — отдых кожи.',
        'Дальше цикл повторяется. Утром каждый день — SPF 50.',
        'Это самый простой и бережный вход в активы для тех, кто их ещё не пробовал.']),
      box('⚖️', 'Как сочетать активы', [
        '<b>Кислоты и ретинол — в разные вечера</b>, никогда не одним слоем.',
        'Энзимные пудры и пилинг — тоже не в один вечер с кислотами и ретинолом.',
        'Retinol Shot: первые 2 недели через день, затем можно ежедневно, только вечером.',
        'Щиплет, жжёт, шелушится — пауза в активах, уход Volcanic с церамидами или флюид восстановления.',
        'Ретиноиды не предлагаем беременным и кормящим.']),
      box('💇', 'Волосы: пары средств', [
        '<b>Жирные корни:</b> балансирующий шампунь + дисциплинирующая бальзам-маска на длину.',
        '<b>Жёсткая вода, стайлинг:</b> хелатирующий шампунь 1 раз в 1–2 недели + бальзам «Запечатывающий кератин».',
        '<b>Окрашенные:</b> бессульфатный шампунь + кондиционер-маска; ломкие — реконструкторы с кератином и липидная маска.',
        '<b>Перед утюжком и феном:</b> спрей-дымка 15 в 1 или масло «Жидкий шёлк».'])
    ].join('');
    return `<h2 class="rv-h2">Покупатель говорит → какая линия</h2>
      <p class="muted">Сначала тип кожи и задача, потом линия. Masstige удобно собирать в «ритуал» из 3–4 шагов одной линии — так покупатель видит результат быстрее, а вы продаёте комплекс, а не одно средство.</p>
      <div class="rvs-whys">${g}</div>
      <h2 class="rv-h2">Шпаргалка консультанта</h2>
      <div class="bl-cheat">${cheat}</div>
      <article class="bl-safe ms-safe"><h3>💊 Когда косметика не заменяет врача</h3><ul>
        <li>Мокнутие, трещины, сильный зуд, корки, гнойнички, болезненные узлы — направляем к дерматологу; косметика — только как поддерживающий уход.</li>
        <li>Пигментное пятно новое, быстро растёт, неровное, разноцветное или кровоточит — к дерматологу до любого осветляющего ухода.</li>
        <li>Стойкие отёки лица и ног, резкое или очаговое выпадение волос — повод обследоваться.</li>
        <li>Новое средство при чувствительной коже — сначала на небольшой участок (за ухом или на сгибе локтя), сутки наблюдаем.</li>
      </ul></article>
      <div class="rvs rv-filters-go">${go('sens', 'Чувствительная кожа')}${go('oily', 'Проблемная кожа')}${go('active', 'Кислоты и ретинол')}${go('age', 'Антивозраст')}${go('hair', 'Волосы')}</div>`;
  }
  /* Belor Design: навигатор «покупатель говорит → что предложить» и шпаргалки по цвету и текстурам */
  function belorGuide() {
    const go = (g, t) => `<button class="rvs-go" data-rv="belor:${g}">${esc(t)} →</button>`;
    const g = [
      ['🌿', 'Естественный тон', '«Хочу ровный тон, но без эффекта маски»', 'Тип кожи? Нужен мат или сияние? Сравните 2 оттенка на линии челюсти при дневном свете.', 'Тональный крем NUDE HARMONY (средняя плотность) или BB-крем SKIN TEEN (лёгкий). Сверху — рисовая пудра Final touch.'],
      ['✨', 'Блеск к обеду', '«Т-зона блестит через пару часов»', 'Чем умывается, есть ли высыпания? Не пересушивает ли кожу?', 'База PREFIX под тон, сверху HD-пудра или Final touch; днём — промокнуть и припудрить.'],
      ['🌙', 'Синяки под глазами', '«Выгляжу уставшей»', 'Цвет кругов: синеватые или коричневатые? Какая кожа — светлая или смуглая?', 'MISS PERFECT 23 (персиковый) — нейтрализовать синеву, сверху Soft focus 102 на полтона светлее тона.'],
      ['🔴', 'Покраснения и прыщики', '«Нужно замазать воспаления»', 'Лечится ли у дерматолога? Не нанесёт ли на открытую ранку?', 'MISS PERFECT 22 (зелёный) — гасит красноту, сверху консилер в тон. Корректор маскирует, но не лечит.'],
      ['👁️', 'Тушь «плывёт»', '«Осыпается, отпечатывается, «панда» к вечеру»', 'Слезятся ли глаза, носит ли линзы? Чем снимает макияж?', 'Термотуши (tubing): 5 ЗВЕЗД, INTELLECT ZOOM, SHOW GLOW — снимаются тёплой водой «чехольчиками».'],
      ['💋', 'Мат сушит губы', '«Матовые помады стягивают губы»', 'Шелушатся ли губы? Нужна стойкость или комфорт?', 'Кремовая BE COLOR, лаковый Outfit Lip или тающий бальзам-стик NUDE HARMONY; для ухода — YUMMY OASIS.'],
      ['✏️', 'Брови', '«Брови редкие и светлые»', 'Какой цвет волос — тёплый или пепельный? Нужна фиксация?', 'BROWISTA (на 1–2 тона от волос, тауповый 204 — самый универсальный) + гель Fixtop.'],
      ['🧊', 'Обветренные губы', '«Губы потрескались на морозе»', 'Есть ли заеды в уголках, корочки, пузырьки? Если да — к врачу.', '«Скорая помощь» для очень сухих губ или YUMMY OASIS; на прогулку и лыжи — «Аляска-спорт» SPF 15.']
    ].map(([i, t, say, ask, offer]) => `<article class="rvs-why"><span class="rvs-why__i" aria-hidden="true">${i}</span><h3>${t}</h3><p>${say}<br><b>Спросите:</b> ${ask}</p><p><b>Предложите:</b> ${offer}</p></article>`).join('');
    const box = (i, t, rows) => `<article class="bl-cheat__box"><h3><span aria-hidden="true">${i}</span> ${t}</h3><ul>${rows.map((r) => `<li>${r}</li>`).join('')}</ul></article>`;
    const tone = [
      box('🌡️', 'Подтон кожи: тёплый или холодный', [
        '<b>Как определить:</b> вены на запястье зеленоватые, лучше идёт золото, легко загорает — <b>тёплый</b>; вены голубые, идёт серебро, быстро краснеет на солнце — <b>холодный</b>; не понятно — <b>нейтральный</b>.',
        '<b>Тёплому:</b> персик, коралл, карамель, терракота, золото и бронза, тёплый беж в тоне.',
        '<b>Холодному:</b> розовый, ягодный, лиловый, вишня, серебро, тауп, розоватый беж в тоне.',
        '<b>Нейтральному</b> подходит почти всё; безопасный выбор — нюды и «натуральные» тона.']),
      box('🧴', 'Как подобрать тональный', [
        'Тестируем на <b>линии челюсти</b>, а не на запястье: правильный оттенок «исчезает» на коже.',
        'Смотрим при <b>дневном свете</b> у окна, через 2–3 минуты — тон немного темнеет, когда ложится.',
        'Между двумя оттенками — берите светлее: глубину добавит бронзер, а светлое лицо на тёмной шее не исправить.',
        'Оливковый подтон (кожа с зеленцой) — BB-крем SKIN TEEN 52 olive beige.']),
      box('👀', 'Цвет глаз → тени, подводка, цветная тушь', [
        '<b>Голубые и серые:</b> тёплые коричневые, медь, бронза, персик, терракота; серебро и графит — для холодного smoky.',
        '<b>Зелёные:</b> сливовые, бордовые, фиолетовые, розовое золото; тушь бургунди или фиолет.',
        '<b>Карие:</b> подходит почти всё; особенно ярко — синий, изумрудный, золото, фиолет; тушь джинс или хаки.',
        'Правило: <b>контраст</b> к цвету радужки делает глаза ярче; тон в тон — спокойнее.']),
      box('💄', 'Помада: подбор по задаче', [
        '<b>На каждый день:</b> нюд на тон темнее своих губ — естественно и свежо.',
        '<b>Сухие губы:</b> кремовые, лаковые и бальзамы с цветом; жидкий мат — только на гладкие губы.',
        '<b>Тонкие губы:</b> светлые и сияющие текстуры — блеск, глиммер, плампер; тёмный мат визуально уменьшает.',
        '<b>Зрелый возраст:</b> сатиновые и кремовые оттенки без крупного перламутра + карандаш по контуру — помада не растекается в морщинки.',
        '<b>Белее зубы:</b> красные с синим подтоном (BE COLOR 130), а оранжево-кирпичные подчёркивают желтизну.'])
    ].join('');
    const tex = [
      ['Матовый', 'без блеска, максимум стойкости; маскирует поры, но подчёркивает шелушения'],
      ['Сатиновый', 'мягкий полублеск — самый универсальный и «взрослый» финиш'],
      ['Перламутр, шиммер', 'мелкие сияющие частицы: свежесть, объём; крупный перламутр подчёркивает морщинки'],
      ['Глиттер, спаркл', 'крупные блёстки — вечер и праздник, наносить поверх основы'],
      ['Лак, глянец, глиммер', 'зеркальный блеск и визуальный объём губ'],
      ['Тинт', 'окрашивает верхний слой кожи — стойкий прозрачный цвет; pH-тинт проявляется индивидуально'],
      ['Плампер', 'мята или перец дают лёгкое покалывание и визуальный объём; не на трещины'],
      ['Кремово-пудровая', 'наносится как крем, застывает как пудра — стики MULTITALENT, жидкие тени'],
      ['Запечённая', 'спрессованная и «запечённая» пудра — прозрачная, со свечением изнутри (SHOW GLOW)'],
      ['HD и blur', 'светорассеивающие частицы размывают поры и мелкие морщинки, не видны на фото'],
      ['Кайал', 'мягкий стойкий карандаш, который можно наносить на слизистую'],
      ['Tubing, термотушь', 'обволакивает ресницы «чехольчиками»: не осыпается, снимается тёплой водой']
    ].map(([t, d]) => `<li><b>${t}</b> — ${d}</li>`).join('');
    return `<h2 class="rv-h2">Покупатель говорит → что предложить</h2>
      <p class="muted">Сначала задача и тип кожи, потом оттенок. Показываем цвет только на тестере: на руке или одноразовым аппликатором, не на губы и не на слизистую глаз покупателя.</p>
      <div class="rvs-whys">${g}</div>
      <h2 class="rv-h2">Шпаргалка по цвету</h2>
      <div class="bl-cheat">${tone}</div>
      <h2 class="rv-h2">Словарь текстур и финишей</h2>
      <ul class="bl-tex">${tex}</ul>
      <article class="bl-safe"><h3>💊 Аптечные правила декоративной косметики</h3><ul>
        <li>Тушь и жидкая подводка живут <b>3–6 месяцев</b> после вскрытия (значок открытой баночки на упаковке) — после конъюнктивита и ячменя тушь меняют.</li>
        <li>При покраснении, зуде, отёке век, ячмене, конъюнктивите — не красим глаза и не наносим карандаш на слизистую; рекомендуйте врача.</li>
        <li>Герпес, заеды, трещины в уголках рта — не косметическая задача: к врачу; помаду в этот период — только личную.</li>
        <li>Чувствительная кожа и аллергия: новое средство — сначала на небольшой участок, сутки наблюдаем.</li>
      </ul></article>
      <div class="rvs rv-filters-go">${go('face', 'Лицо')}${go('eyes', 'Глаза')}${go('brows', 'Брови')}${go('lips', 'Губы')}</div>`;
  }
  /* Навигатор Bioderma «что говорит покупатель → какая гамма» — над витриной */
  function biodermaGuide() {
    const g = [
      ['🧴', 'Atoderm', '«Кожа тела сухая, шелушится, чешется»', 'Есть ли шелушение и зуд, склонность к атопии?', 'bioderma_dry/2'],
      ['💧', 'Hydrabio', '«Лицо стягивает, тусклое, хотя кожа жирная»', 'Какой тип кожи от природы и как она сейчас?', 'bioderma_dry/5'],
      ['🌸', 'Sensibio', '«Кожа реагирует на всё, щёки краснеют»', 'Как именно реагирует: жжение, покраснение, шелушение?', 'bioderma_sensitive/1'],
      ['🩹', 'Cicabio', '«Повредила кожу, щиплет, боюсь следа»', 'Что произошло? Нет ли открытой раны?', 'bioderma_sensitive/4'],
      ['✨', 'Sébium', '«Блестит, чёрные точки, прыщики»', 'Блеск, высыпания или стянутость? Есть ли лечение?', 'bioderma_problem/1'],
      ['🎯', 'Pigmentbio', '«После лета появились пятна»', 'Где пятна? Есть ли ежедневный SPF?', 'bioderma_problem/4'],
      ['☀️', 'Photoderm', '«Нужен SPF»', 'Кому, на какую зону, какая текстура?', 'bioderma_photoderm/1'],
      ['👶', 'ABCDerm', '«Что-нибудь для малыша»', 'Сколько ребёнку и что нужно: купание или подгузник?', 'bioderma_kids_scalp/1'],
      ['🧖', 'Nodé', '«Дайте шампунь от перхоти»', 'Есть ли зуд, шелушение, диагноз врача?', 'bioderma_kids_scalp/3']
    ].map(([i, t, say, ask, l]) => `<article class="rvs-why"><span class="rvs-why__i" aria-hidden="true">${i}</span><h3>${t}</h3><p>${say}<br><b>Спросите:</b> ${ask}</p><p><a href="#/lesson/${l}">Открыть урок →</a></p></article>`).join('');
    return `<h2 class="rv-h2">Покупатель говорит → какая гамма</h2>
      <p class="muted">Главное правило Bioderma: сначала состояние кожи и вопрос, потом продукт. Не ставим диагноз и не отменяем лечение — при воспалении, мокнутии, инфекции, открытой ране и ухудшении направляем к врачу.</p>
      <div class="rvs-whys">${g}</div>`;
  }
  /* Аптечные правила продажи ортопедии — над витриной Крейт */
  function kreitRules() {
    const r = [
      ['📏', 'Размер — только по меркам', 'Снимите мерку сантиметром (талия, грудь, обхват над лодыжкой и т. д.) и сверьте с таблицей на упаковке. «Возьму на размер больше» — не работает: изделие не будет держать.'],
      ['🩺', 'Жёсткий корсет — по рекомендации врача', 'Корсеты с металлическими рёбрами носят по назначению и ограниченное время в день, иначе слабеют мышцы спины. Реклинатор от сутулости — напоминание, а не лечение.'],
      ['⚠️', 'Грыжевой бандаж — только при вправимой грыже', 'Надевают лёжа, когда грыжа вправлена. Боль, грыжа не вправляется, покраснение — не бандаж, а срочно к хирургу.'],
      ['🧦', 'Компрессия 2 класса — после флеболога', 'Противопоказана при выраженной артериальной недостаточности ног, диабетической ангиопатии, воспалении кожи. Надевают утром, не вставая с постели.'],
      ['🧲', 'Магниты — не всем', 'Нельзя при кардиостимуляторе и других имплантированных приборах, при беременности, онкологии, кровотечениях, остром воспалении. Это вспомогательное средство, а не замена лечению.']
    ].map(([i, t, p]) => `<article class="rvs-why"><span class="rvs-why__i" aria-hidden="true">${i}</span><h3>${t}</h3><p>${p}</p></article>`).join('');
    return `<h2 class="rv-h2">Пять правил продажи ортопедии</h2><div class="rvs-whys">${r}</div>`;
  }
  const isShowcase = (p) => Object.prototype.hasOwnProperty.call(SHOWCASES, p || '');
  /* «Почему Revyline продаётся» — по медиакиту бренда (10.2026) */
  function revylineSell() {
    const M = 'brands/revyline/mk/';
    const go = (g, t) => `<button class="rvs-go" data-rv="revyline:${g}">${esc(t)} →</button>`;
    const nums = [['13 лет', 'на рынке, бренд основал врач-стоматолог'], ['145+', 'новинок за 2025 год'], ['1,3 млн', 'мануальных щёток продано за 2025'],
      ['200 000', 'ирригаторов за 2025'], ['1 млрд+', 'охватов у блогеров и врачей'], ['9 стран', 'и 50+ дистрибьюторов']]
      .map(([b, s]) => `<span><b>${b}</b><small>${s}</small></span>`).join('');
    const why = [
      ['🩺', 'Доверие врачей', 'Продукцию одобрили Институт стоматологии им. Е. В. Боровского (Сеченовский университет), РНИМУ им. Н. И. Пирогова и Независимая ассоциация пародонтологов. Её рекомендуют пациентам тысячи стоматологов.', '«Этот бренд создал стоматолог, и его рекомендуют врачи».'],
      ['📜', 'Медицинский статус', 'Европейский сертификат CE и регистрационные удостоверения Минздрава на медицинские изделия (по данным бренда). Это аргумент именно аптеки, а не маркетплейса.', '«Это медицинское изделие с регистрацией, а не безымянный гаджет».'],
      ['📣', 'Покупатель уже знает бренд', 'Revyline видят у блогеров и врачей, на федеральных каналах, в транспорте и бортовых журналах. Объяснять, что это за марка, не нужно — нужно подобрать модель.', '«Вы, наверное, видели Revyline — давайте подберём именно вам».'],
      ['🔁', 'Покупатель возвращается', 'Насадку ирригатора меняют раз в 3–6 месяцев, головку щётки — раз в 3 месяца. Плюс паста, нить, ершики, бальзам, средство для очистки ирригатора.', '«Насадки и головки есть у нас — приходите на замену».'],
      ['🧺', 'Всё в один чек', 'Полная линейка: от щётки и нити до ирригатора. Один бренд закрывает всю задачу: прибор + расходники + уход.', '«К ирригатору возьмите бальзам — он усиливает эффект промывания».'],
      ['🧸', 'Дети хотят чистить зубы', 'Яркий дизайн, наклейки на детских щётках, стикерпак в каждой детской пасте и «лакомые» вкусы. Маме проще — ребёнок сам просит.', '«С этой щёткой чистка превращается в игру».']
    ].map(([i, t, p, q]) => `<article class="rvs-why"><span class="rvs-why__i" aria-hidden="true">${i}</span><h3>${t}</h3><p>${p}</p><p class="rvs-q">${q}</p></article>`).join('');
    const who = [
      ['👩‍👧', 'Мама 25–44 лет — главный покупатель', '82% покупателей Revyline — женщины, 60% — в возрасте 25–44 лет. Покупает для себя и для всей семьи.', [['irr', 'Семейные ирригаторы'], ['kids', 'Детские щётки'], ['paste', 'Пасты']]],
      ['😬', 'Брекеты, имплантаты, дёсны', 'Ортодонтия, пародонт, период после лечения, чувствительная эмаль. Тут нужен комплекс, а не одна щётка.', [['irr', 'Ирригатор с ортонасадкой'], ['acc', 'Ершики и монопучок'], ['rinse', 'Бальзамы']]],
      ['✨', 'Любит новинки и красивое', 'Звуковые щётки с двойными колебаниями, ирригаторы с быстрыми импульсами, цвета Pantone, премиальная линейка SWIT.', [['el', 'Электрические щётки'], ['irr', 'Портативные ирригаторы']]],
      ['🎓', 'Студент, бюджет', 'Нужны недорогие, но качественные щётки и пасты; яркая молодёжная линейка D.Fresh.', [['man', 'Мануальные щётки'], ['paste', 'Пасты']]],
      ['🎁', 'Ищет подарок', 'Полезный подарок, который реально используют: лимитированные и новогодние коллекции в подарочной упаковке.', [['el', 'Щётки'], ['irr', 'Ирригаторы']]]
    ].map(([i, t, p, g]) => `<article class="rvs-who"><h3><span aria-hidden="true">${i}</span> ${t}</h3><p>${p}</p><div>${g.map(([k, l]) => go(k, l)).join('')}</div></article>`).join('');
    const tiles = [['irr', 'mk-irr', 'Ирригаторы'], ['el', 'mk-el', 'Электрические щётки'], ['kids', 'mk-kids', 'Детские'], ['man', 'mk-man', 'Мануальные щётки'],
      ['paste', 'mk-paste', 'Зубные пасты'], ['rinse', 'mk-rinse', 'Бальзамы и ополаскиватели'], ['acc', 'mk-acc', 'Ершики'], ['acc', 'mk-floss', 'Нити']]
      .map(([g, f, t]) => `<button class="rvs-tile" data-rv="revyline:${g}"><img src="${M}${f}.webp" alt="" width="520" height="520" loading="lazy"><span>${t}</span></button>`).join('');
    const lines = [['mk-brand1', 'Revyline', 'экспертный уход для всей семьи, сегмент «средний плюс», самый широкий ассортимент'],
      ['mk-brand2', 'D.Fresh by Revyline', 'яркая молодёжная линейка по доступной цене — для тех, кто не хочет переплачивать'],
      ['mk-brand3', 'SWIT by Revyline', 'премиум: технологичность, эстетика и стиль — хороший подарок']]
      .map(([f, t, p]) => `<article class="rvs-line"><img src="${M}${f}.webp" alt="${t}" width="380" height="301" loading="lazy"><h3>${t}</h3><p>${p}</p></article>`).join('');
    return `<section class="rvs" aria-label="Почему Revyline продаётся">
      <div class="rvs-top">
        <div>
          <span class="rv-hero__kicker">Для первого стола</span>
          <h2>Revyline — бренд, который приятно продавать</h2>
          <p>Покупатель уже знает марку, врачи её рекомендуют, а линейка закрывает всю гигиену полости рта — от щётки до ирригатора. Ваша задача — понять, кому вы подбираете, и предложить комплект.</p>
        </div>
        <img src="${M}mk-line.webp" alt="Продукция Revyline: ирригатор, щётки, паста, ершики, нить" width="1200" height="703">
      </div>
      <div class="rvs-nums">${nums}</div>
      <h2 class="rv-h2">6 причин предложить Revyline</h2>
      <div class="rvs-whys">${why}</div>
      <h2 class="rv-h2">Вся линейка — нажмите, чтобы открыть товары</h2>
      <div class="rvs-tiles">${tiles}</div>
      <h2 class="rv-h2">Кто приходит и что предложить</h2>
      <div class="rvs-whos">${who}</div>
      <div class="rvs-formula">
        <h2>Формула продажи за минуту</h2>
        <ol>
          <li><b>Спросите:</b> для кого (взрослый, ребёнок, вся семья) и есть ли брекеты, имплантаты, кровоточивость дёсен, чувствительность.</li>
          <li><b>Покажите:</b> откройте эту витрину и выберите модель вместе по фото.</li>
          <li><b>Дополните:</b> к ирригатору — бальзам и средство для очистки; к щётке — пасту, нить или ершики; при брекетах — ортощётку и монопучок.</li>
          <li><b>Пригласите вернуться:</b> насадки ирригатора — раз в 3–6 месяцев, головки щёток — раз в 3 месяца.</li>
        </ol>
        <p>Кровоточивость дёсен дольше двух недель, боль, отёк или подвижность зубов — повод направить к стоматологу. Гигиена помогает, но не заменяет лечение.</p>
      </div>
      <h2 class="rv-h2">Три линейки — разные покупатели</h2>
      <div class="rvs-lines">${lines}</div>
      <div class="rvs-gift">
        <img src="${M}mk-limited.webp" alt="Новогодние и лимитированные коллекции Revyline" width="900" height="390" loading="lazy">
        <div>
          <h2>Сезон подарков 🎄</h2>
          <p>Revyline каждый год выпускает лимитированные коллекции: в цвете года Pantone (в 2026 — Cloud Dancer) и новогодние с символом года — «Fire Horse» (2026) и «Fire Goat» (2027).</p>
          <p><b>Фраза у кассы:</b> «Ищете полезный подарок? Электрощётка или ирригатор в подарочной упаковке — то, что точно будут использовать каждый день».</p>
          <p class="small">Наличие коллекций в своей аптеке проверяйте по остаткам.</p>
        </div>
      </div>
      <p class="muted small">Цифры и факты — из медиакита Revyline (октябрь 2026). Одобрения, сертификаты и регистрации указаны по данным бренда: для конкретного товара сверяйтесь с упаковкой и инструкцией.</p>
    </section>`;
  }
  SHOWCASES.revyline.sell = revylineSell;

  /* Гарантия Revyline: типовой брак (письмо бренда, 12.2026) + внутренний талон Вивафарм */
  const RV_WARRANTY_DAYS = 14;
  const RV_SERVICE = { phone: '+7 (925) 814-02-69', tel: '+79258140269', mail: 'sale@revyline.ru' };
  function viewRvWarranty() {
    const li = (a) => a.map((x) => `<li>${x}</li>`).join('');
    const box = (t, cls, items) => `<section class="rvg-box ${cls}"><h3>${t}</h3><ul>${li(items)}</ul></section>`;
    const field = (t) => `<div class="talon__f"><span>${t}</span><i></i></div>`;
    const talon = (who) => `<div class="talon__copy">
        <div class="talon__head"><img src="img/logo-vivafarm.svg" alt="Вивафарм" width="110" height="48"><div><b>Гарантийный талон</b><small>${who}</small></div><span class="talon__no">№ ______</span></div>
        ${field('Товар (модель)')}${field('Серийный номер / партия (если есть)')}
        <div class="talon__row">${field('Дата продажи')}${field('№ чека')}</div>
        ${field('Аптека (адрес)')}${field('Фармацевт (ФИО, подпись)')}
        <p class="talon__terms"><b>Гарантия аптеки — ${RV_WARRANTY_DAYS} дней со дня продажи</b> на заводские дефекты при соблюдении инструкции производителя. Обращение принимается в аптеке продажи при наличии чека и этого талона; товар — в комплекте. Не покрываются: механические повреждения, следы падения, попадание воды при нарушении инструкции, износ насадок и головок (расходные материалы). Талон не ограничивает прав потребителя, предусмотренных законодательством Республики Молдова.</p>
        <div class="talon__row">${field('Покупатель: с условиями ознакомлен(а), подпись')}<div class="talon__f talon__mp"><span>М. П.</span></div></div>
      </div>`;
    const akt = (who) => `<div class="talon__copy">
        <div class="talon__head"><img src="img/logo-vivafarm.svg" alt="Вивафарм" width="110" height="48"><div><b>Акт приёма товара на проверку</b><small>${who}</small></div><span class="talon__no">№ ______</span></div>
        <div class="talon__row">${field('Дата приёма')}${field('Аптека')}</div>
        ${field('Покупатель (ФИО, телефон)')}
        ${field('Товар (модель), серийный номер')}
        <div class="talon__row">${field('Дата продажи')}${field('№ чека / талона')}</div>
        ${field('Комплект (зарядка, насадки, коробка)')}
        ${field('Внешний вид (царапины, следы падения, вода)')}
        ${field('Неисправность со слов покупателя')}${field('')}
        <p class="talon__terms">Товар принят для проверки специалистами Вивафарм: заводской это дефект или нарушение условий эксплуатации. Срок рассмотрения — не менее 7 дней; о решении аптека сообщит по указанному телефону. При подтверждении заводского дефекта товар заменяется. Акт не ограничивает прав потребителя, предусмотренных законодательством Республики Молдова.</p>
        <div class="talon__row">${field('Принял (фармацевт, подпись)')}${field('Сдал (покупатель, подпись)')}</div>
      </div>`;
    return `
      <div class="wrap">
        <div class="crumbs no-print"><a href="#/">Главная</a> / <a href="#/revyline">Revyline</a> / Гарантия и брак</div>
        <section class="rvg-hero no-print">
          <span class="rv-hero__kicker">Revyline · ирригаторы и электрические щётки</span>
          <h1>Гарантия и брак</h1>
          <p>Брака у Revyline мало: по опыту сервисного центра бренда, большинство обращений — это ошибка эксплуатации (не так включили, не переключили режим, неправильно вставили насадку). Сначала разберитесь вместе с покупателем — часто прибор «оживает» прямо у первого стола.</p>
        </section>
        <div class="no-print">
        <h2 class="rv-h2">Как действовать, если покупатель вернулся с прибором</h2>
        <ol class="rvg-steps">
          <li><b>Выслушайте и проверьте документы.</b> Чек и гарантийный талон Вивафарм, дата продажи — в пределах ${RV_WARRANTY_DAYS} дней. Комплектность: зарядка, насадки, коробка.</li>
          <li><b>Исключите ошибку эксплуатации</b> по списку ниже — вместе с покупателем, по инструкции к модели.</li>
          <li><b>Не получилось — проконсультируйтесь с сервисом Revyline</b> онлайн: <a href="tel:${RV_SERVICE.tel}">${RV_SERVICE.phone}</a> (WhatsApp, Telegram) или <a href="mailto:${RV_SERVICE.mail}">${RV_SERVICE.mail}</a>. Специалисты помогают быстро понять, брак это или настройка.</li>
          <li><b>Похоже на заводской брак — зафиксируйте.</b> Фото и короткое видео дефекта (что нажимаете и что происходит), модель, серийный номер, дата продажи, № чека, аптека. Видео обязательно: оно нужно для компенсации от поставщика.</li>
          <li><b>Примите прибор на проверку по акту</b> (форма ниже): покупатель получает свой экземпляр, прибор в полном комплекте с актом, фото и видео передаётся в офис. Замену или возврат денег на месте не обещайте.</li>
          <li><b>Проверку проводят специалисты Вивафарм</b> и определяют, заводской это брак или нарушение эксплуатации. Предупредите покупателя, что рассмотрение займёт <b>не меньше недели</b>; о решении аптека сообщит по телефону из акта. Если брак заводской — прибор заменят.</li>
        </ol>
        <h2 class="rv-h2">Сначала проверьте — это не брак</h2>
        <div class="rvg-grid">
          ${box('💧 Ирригатор', 'rvg-box--ok', [
            'Прибор полностью заряжен по инструкции к первой зарядке; зарядка и кабель — из комплекта.',
            'Насадка вставлена до щелчка, резервуар установлен и закрыт правильно, уплотнительное кольцо на месте.',
            'Режим и напор переключаются нужной кнопкой — у разных моделей по-разному; начинают с малого напора.',
            'В баке достаточно воды; сопло и фильтр не забиты накипью — помогает средство для очистки ирригатора.',
            'У некоторых моделей есть блокировка от случайного включения — посмотрите инструкцию.'
          ])}
          ${box('🪥 Электрическая щётка', 'rvg-box--ok', [
            'Щётка заряжена; зарядное устройство и кабель — из комплекта.',
            'Насадка надета на шток до упора.',
            'Режим выбран правильно (у многих моделей переключение — коротким нажатием, включение — отдельным).',
            'Слабая вибрация при сильном нажатии бывает при датчике давления — так он работает; чистить без нажима.',
            'Покалывание дёсен в первые дни с непривычки — не неисправность; при боли — к стоматологу.'
          ])}
          ${box('🚫 Не гарантийный случай', 'rvg-box--no', [
            'Механические повреждения, трещины и сколы после покупки, следы падения.',
            'Вода внутри после погружения или эксплуатации с нарушением инструкции.',
            'Износ насадок и головок — это расходники: насадки ирригатора меняют раз в 3–6 месяцев, головки — раз в 3 месяца.',
            'Неоригинальная зарядка или самостоятельный ремонт.'
          ])}
        </div>
        <h2 class="rv-h2">Типовой заводской брак (перечень Revyline)</h2>
        <div class="rvg-grid rvg-grid--2">
          ${box('🔋 Питание и аккумулятор', '', [
            'Не включается сразу после покупки (при первой зарядке по инструкции).',
            'Аккумулятор не держит заряд — садится за 1–2 использования вместо заявленных недель — или не заряжается вовсе.',
            'Неисправна зарядка, док-станция или кабель из комплекта: нет контакта, перегрев, обрыв.',
            'Самопроизвольно включается или выключается во время работы или в режиме ожидания.'
          ])}
          ${box('🧩 Корпус и герметичность', '', [
            'Вода в моторном отсеке при обычной эксплуатации (в пределах класса влагозащиты IPX7).',
            'Трещины, сколы, деформация пластика — видны при вскрытии целой заводской упаковки.',
            'Западают, люфтят или не работают кнопки (питание, режимы).',
            'Не горят индикаторы заряда, режима или давления.'
          ])}
          ${box('💧 Ирригаторы', '', [
            'Помпа: мотор гудит, а вода не подаётся или напор слабый даже на максимуме.',
            'Сбои пульсации: неравномерная частота импульсов, сильные провалы давления.',
            'Протечки при правильной сборке: из-под кольца резервуара, в месте крепления насадки, на стыке шланга (стационарные).',
            'Регулятор давления не работает — напор не меняется при переключении режимов.',
            'Брак насадки: кривое сопло (струя бьёт в сторону), трещина у основания, насадка не фиксируется.'
          ])}
          ${box('🪥 Электрические щётки', '', [
            'Мотор работает, а шток не вибрирует или не двигается; щётка «вязнет» при малейшем касании зубов.',
            'Металлический скрежет, стук или треск внутри корпуса.',
            'Шток кривой, сильно люфтит, сломан фиксатор — насадка слетает при чистке.',
            'Не срабатывает заявленный датчик давления или таймер (нет сигнала смены зоны).'
          ])}
        </div>
        <h2 class="rv-h2">Гарантийный талон Вивафарм</h2>
        <p class="muted">Заполняется при продаже ирригатора или электрической щётки и выдаётся вместе с чеком. Распечатайте лист: на нём два экземпляра — покупателю и для аптеки.</p>
        <div class="btn-row"><button class="btn btn--primary" data-talon-print="rvg-talon">🖨 Печать талона</button></div>
        </div>
        <div class="talon" id="rvg-talon">${talon('экземпляр покупателя')}<div class="talon__cut">✂ — — — — — — — — — — — — — — — — — — — — — —</div>${talon('экземпляр аптеки')}</div>
        <h2 class="rv-h2 no-print">Акт приёма прибора на проверку</h2>
        <p class="muted no-print">Заполняется, когда покупатель оставляет прибор в аптеке. Два экземпляра: покупателю и для офиса (кладётся в коробку с прибором).</p>
        <div class="btn-row no-print"><button class="btn btn--primary" data-talon-print="rvg-akt">🖨 Печать акта</button></div>
        <div class="talon" id="rvg-akt">${akt('экземпляр покупателя')}<div class="talon__cut">✂ — — — — — — — — — — — — — — — — — — — — — —</div>${akt('экземпляр для офиса')}</div>
        <p class="muted small no-print">Перечень типового брака и контакты сервиса — из письма компании Revyline (декабрь 2026). Срок и условия талона — внутренние правила Вивафарм.</p>
      </div>`;
  }
  const showState = { revyline: 'all', mixit: 'all', vois: 'all', kreit: 'all', bioderma: 'all', b818: 'all', belor: 'all', masstige: 'all' };
  function rvCourses(sc) {
    return Array.from(new Set((sc || SHOWCASES.revyline).data.groups.map((g) => g.course).filter(Boolean))).map(findCourse).filter(Boolean);
  }
  // Палитра оттенков и подсказки по подбору цвета (витрина Belor Design)
  const swc = (c) => (/^#[0-9a-f]{6}$/i.test(c) ? c : '#ccc');
  function rvShades(it) {
    const sh = it.shades || [];
    if (!sh.length && !(it.tips || []).length) return '';
    const dots = sh.length ? `<div class="rv-dots" aria-hidden="true">${sh.slice(0, 16).map(([n, c]) => `<i style="background:${swc(c)}" title="${esc(n)}"></i>`).join('')}${sh.length > 16 ? `<span>+${sh.length - 16}</span>` : ''}</div>` : '';
    return `${dots}<details class="rv-skus rv-tips"><summary>${sh.length ? `Оттенки и подбор · ${sh.length} ${plural(sh.length, 'оттенок', 'оттенка', 'оттенков')}` : 'Как советовать'}</summary>
      ${sh.length ? `<ul class="rv-sw">${sh.map(([n, c]) => `<li><i style="background:${swc(c)}"></i>${esc(n)}</li>`).join('')}</ul>` : ''}
      <ul class="rv-tips__list">${(it.tips || []).map((t) => `<li>${esc(t)}</li>`).join('')}</ul></details>`;
  }
  function rvCard(sc, it) {
    const [cid, ln] = (it.lesson || '').split('/');
    return `<article class="rv-card${it.star ? ' rv-card--star' : ''}">
      <a class="rv-card__img" href="${esc(it.url)}" target="_blank" rel="noopener" title="${esc(sc.hostTitle || 'Открыть на ' + sc.host)}">
        <img src="${sc.img}${esc(it.id)}.webp" alt="${esc(it.name)}" width="440" height="440" loading="lazy">
        ${it.star ? `<span class="rv-card__star">★ ${esc(sc.star)}</span>` : ''}
      </a>
      <div class="rv-card__body">
        <h3>${esc(it.name)}</h3>
        <p>${esc(it.note)}</p>
        <div class="rv-tags">${it.tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
        ${rvShades(it)}
        ${it.skus ? `<details class="rv-skus"><summary>Состав линии · ${it.skus.length} ${plural(it.skus.length, 'средство', 'средства', 'средств')}</summary><ul>${it.skus.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}
        <div class="rv-card__foot">${cid ? `<a href="#/lesson/${esc(cid)}/${esc(ln)}">В уроке →</a>` : '<span></span>'}<a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(sc.host)} ↗</a></div>
      </div>
    </article>`;
  }
  function renderShowcase(key) {
    const sc = SHOWCASES[key];
    const box = document.getElementById('rv-shelf');
    if (!sc || !box) return;
    const D = sc.data;
    box.innerHTML = D.groups.filter((g) => showState[key] === 'all' || showState[key] === g.id).map((g) => g.subs.map((sub) => {
      const list = D.items.filter((it) => it.sub === sub.id);
      return list.length ? `<section class="rv-group" id="rv-${esc(sub.id)}">
        <h2><span aria-hidden="true">${g.icon}</span> ${esc(g.subs.length > 1 ? g.title + ': ' + sub.title.split(' — ')[0].toLowerCase() : g.title)}</h2>
        <p class="muted">${esc(sub.title)} · ${list.length} ${plural(list.length, ...(sc.unit ? sc.unit : ['позиция', 'позиции', 'позиций']))}</p>
        <div class="rv-grid">${list.map((it) => rvCard(sc, it)).join('')}</div></section>` : '';
    }).join('')).join('');
    document.querySelectorAll('[data-rv]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.rv === key + ':' + showState[key]));
  }
  function viewShowcase(key) {
    const sc = SHOWCASES[key];
    const D = sc.data;
    const courses = rvCourses(sc);
    const passed = courses.filter(isPassed).length;
    const hero = sc.hero.filter((id) => D.items.some((it) => it.id === id));
    if (!hero.length && sc.cover) hero.push(...sc.cover);
    const chips = [['all', sc.unit ? 'Все линии' : 'Все товары', D.items.length]].concat(D.groups.map((g) => [g.id, g.icon + ' ' + g.title, D.items.filter((it) => g.subs.some((s) => s.id === it.sub)).length]))
      .map(([k, t, n]) => `<button class="chip" data-rv="${key}:${k}" aria-pressed="${showState[key] === k}">${esc(t)} <span class="muted">${n}</span></button>`).join('');
    const tests = sc.tests.map(([id, t], i) => { const c = findCourse(id); if (!c) return ''; const r = quizResult(c); return `<a class="rv-test${isPassed(c) ? ' done' : ''}" href="#/course/${id}">
        <span class="rv-test__n">${isPassed(c) ? '✓' : i + 1}</span><span><b>${esc(t)}</b><small>${c.lessons.length} ${plural(c.lessons.length, 'урок', 'урока', 'уроков')} · тест 20 вопросов${r ? ' · ' + pct(r.best) + '%' : ''}</small></span></a>`; }).join('');
    const pdfs = (sc.pdfs || []).map(([f, t, sub]) => `<a class="rv-test" href="${esc(f)}" target="_blank" rel="noopener"><span class="rv-test__n">PDF</span><span><b>${esc(t)}</b><small>${esc(sub)}</small></span></a>`).join('');
    const stats = [D.items.length ? `<span><b>${D.items.length}</b> ${plural(D.items.length, ...(sc.unit || ['товар', 'товара', 'товаров']))}</span>` : `<span><b>${D.groups.length}</b> ${plural(D.groups.length, 'гамма', 'гаммы', 'гамм')}</span>`]
      .concat(courses.length ? [`<span><b>${courses.length}</b> ${plural(courses.length, 'курс', 'курса', 'курсов')}</span>`, `<span><b>${passed} из ${courses.length}</b> тестов сдано</span>`] : [`<span><b>${D.groups.length}</b> ${plural(D.groups.length, 'группа', 'группы', 'групп')}</span>`]).join('');
    return `
      <div class="wrap${sc.theme}">
        <div class="crumbs"><a href="#/">Главная</a> / ${sc.crumb || ''}${esc(sc.name)}</div>
        <section class="rv-hero">
          <div>
            <span class="rv-hero__kicker">${esc(sc.kicker)}</span>
            <h1>${esc(sc.name)}</h1>
            <p>${esc(sc.intro)}</p>
            <div class="rv-hero__stats">${stats}</div>
          </div>
          <div class="rv-hero__pics" aria-hidden="true">${hero.map((id) => `<img src="${sc.img}${id}.webp" alt="" width="440" height="440">`).join('')}</div>
        </section>
        ${tests || pdfs ? `<h2 class="rv-h2">${tests ? 'Обучение и тесты по группам' : 'Материалы бренда'}</h2><div class="rv-tests">${tests}${pdfs}</div>` : ''}
        ${key === 'kreit' ? `<a class="rvg-strip rvg-strip--kreit" href="#/lesson/ortho_spine/5"><span aria-hidden="true">📖</span><span><b>Иллюстрированный кейс: как подобрать изделия «Крейт» без ошибок</b><small>15 страниц: колено, голеностоп, спина, послеоперационные бандажи, компрессия и стельки — с фото и артикулами</small></span><span class="ortho-promo__go" aria-hidden="true">→</span></a>` : ''}
        ${key === 'revyline' ? `<a class="rvg-strip" href="#/revyline/garantiya"><span aria-hidden="true">🛡️</span><span><b>Гарантия и брак Revyline</b><small>как отличить заводской брак от ошибки эксплуатации, куда звонить за консультацией, гарантийный талон Вивафарм</small></span><span class="ortho-promo__go" aria-hidden="true">→</span></a>` : ''}
        ${sc.sell ? sc.sell() : ''}
        ${D.items.length ? `${sc.sell ? `<h2 class="rv-h2" id="rv-shop">${esc(sc.shopTitle || 'Витрина: все товары с фото')}</h2>` : ''}
        <div class="filters rv-filters" role="group" aria-label="Группы товаров">${chips}</div>
        <div id="rv-shelf"></div>
        <p class="muted small">${esc(sc.source || 'Фото и описания — с сайта производителя')} <a href="${esc(D.site || '#')}" target="_blank" rel="noopener">${esc(sc.host)} ↗</a>. Цвета и комплектации меняются: перед продажей сверяйте упаковку. ${esc(sc.foot)}</p>` : `<p class="muted small">Витрина товаров с фото ${esc(sc.name)} скоро появится в этом разделе.</p>`}
      </div>`;
  }
  function showcasePromo(key) {
    const sc = SHOWCASES[key];
    const D = sc.data;
    if (!D.items.length && !sc.cover) return '';
    const courses = rvCourses(sc);
    const passed = courses.filter(isPassed).length;
    return `<a class="today-card today-full rv-promo${sc.theme ? ' rv-promo--' + key : ''}" href="#/${key}">
      <span class="rv-promo__pics" aria-hidden="true">${sc.promo.map((id) => `<img src="${sc.img}${id}.webp" alt="" width="440" height="440">`).join('')}</span>
      <span><b>${D.items.length ? 'Витрина ' : ''}${esc(sc.name)} ${NEW_BADGE}</b>
      <small>${D.items.length ? `${D.items.length} ${plural(D.items.length, ...(sc.unit || ['товар', 'товара', 'товаров']))} с фото: ` : ''}${esc(sc.promoText)}${courses.length ? ` · ${courses.length} ${plural(courses.length, 'курс', 'курса', 'курсов')} с тестами · сдано ${passed} из ${courses.length}` : ''}</small></span>
      <span class="ortho-promo__go" aria-hidden="true">→</span></a>`;
  }
  /* ───────────── Оптика · ВиваОптика: линзы Essilor, Stellest, очки для чтения ───────────── */
  const OPTICS_SITE = 'https://vivaoptica.md';
  const isOptics = (c) => c && (c.id === 'essilor_stellest' || c.id === 'reading_glasses');
  // Схема линзы Stellest: чистый центр + 11 колец микролинз (1021 шт.)
  function stellestLens(size) {
    const dots = [];
    const total = 1021, rings = 11, r0 = 30, r1 = 92;
    const radii = Array.from({ length: rings }, (_, i) => r0 + (r1 - r0) * i / (rings - 1));
    const sum = radii.reduce((a, r) => a + r, 0);
    let left = total;
    radii.forEach((r, i) => {
      const n = i === rings - 1 ? left : Math.round(total * r / sum);
      left -= n;
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + i * 0.13;
        dots.push(`<circle cx="${(100 + r * Math.cos(a)).toFixed(1)}" cy="${(100 + r * Math.sin(a)).toFixed(1)}" r="1.55"/>`);
      }
    });
    return `<svg class="op-lens" viewBox="0 0 200 200" width="${size}" height="${size}" role="img" aria-label="Схема линзы Stellest: чистая центральная зона и 11 колец из 1021 микролинзы">
      <defs><radialGradient id="opg" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="#ffffff" stop-opacity=".95"/><stop offset=".55" stop-color="#d9f1ff" stop-opacity=".55"/><stop offset="1" stop-color="#7cc4f0" stop-opacity=".5"/></radialGradient></defs>
      <circle cx="100" cy="100" r="98" fill="url(#opg)" stroke="rgba(255,255,255,.95)" stroke-width="2.5"/>
      <g fill="#0f5f9e" fill-opacity=".55">${dots.join('')}</g>
      <circle cx="100" cy="100" r="22" fill="none" stroke="#fff" stroke-width="1.2" stroke-dasharray="3 3"/>
      <ellipse cx="70" cy="58" rx="26" ry="11" fill="#fff" opacity=".45" transform="rotate(-28 70 58)"/>
    </svg>`;
  }
  function viewOptics() {
    const courses = [['reading_glasses', 'Готовые очки для чтения: подбор в аптеке'], ['essilor_stellest', 'Линзы Essilor и Stellest']];
    const tests = courses.map(([id, t], i) => { const c = findCourse(id); if (!c) return ''; const r = quizResult(c); return `<a class="rv-test${isPassed(c) ? ' done' : ''}" href="#/course/${id}">
        <span class="rv-test__n">${isPassed(c) ? '✓' : i + 1}</span><span><b>${esc(t)}</b><small>${c.lessons.length} ${plural(c.lessons.length, 'урок', 'урока', 'уроков')} · тест 20 вопросов${r ? ' · ' + pct(r.best) + '%' : ''}</small></span></a>`; }).join('');
    const pdf = `<a class="rv-test" href="catalogs/ochki-dlya-chteniya-pamyatka.pdf" target="_blank" rel="noopener"><span class="rv-test__n">PDF</span><span><b>Памятка у витрины с очками</b><small>подбор за 3 минуты и «красные флаги» · 1 страница</small></span></a>`;
    const lenses = [
      ['🌈', 'Varilux', 'Прогрессивные линзы', 'Одни очки для дали, компьютера и телефона. Для покупателей 45+, которые устали от двух пар очков.', '«Ношу очки для дали, а для чтения — другие»', 'essilor_stellest/5'],
      ['💻', 'Eyezen', 'Для экранов', 'Для тех, кто много смотрит в смартфон и компьютер: глаза меньше устают на близком расстоянии.', '«К вечеру глаза устают от монитора»', 'essilor_stellest/5'],
      ['✨', 'Crizal', 'Покрытия линз', 'Меньше бликов и отражений, линзы легче чистить, защита от УФ. Есть варианты с фильтрацией части сине-фиолетового света.', '«Фары слепят, очки всё время грязные»', 'essilor_stellest/5'],
      ['🌤️', 'Transitions', 'Фотохромные', 'Прозрачные в помещении и темнеют на солнце. Одни очки вместо обычных и солнцезащитных.', '«Не хочу носить с собой вторые очки»', 'essilor_stellest/5'],
      ['🎣', 'Xperio', 'Поляризационные', 'Солнцезащитные линзы, можно с диоптриями. Снимают блики от воды, снега и мокрой дороги.', '«На рыбалке и за рулём слепит солнце»', 'essilor_stellest/5'],
      ['🧒', 'Stellest', 'Детская близорукость', 'Помогают ребёнку видеть чётко и замедляют прогрессирование близорукости. Назначает врач.', '«У ребёнка минус растёт каждый год»', 'essilor_stellest/3']
    ].map(([i, t, s, p, q, l]) => `<article class="rvs-why op-card${t === 'Stellest' ? ' op-card--star' : ''}"><span class="rvs-why__i" aria-hidden="true">${i}</span><h3>Essilor ${t}</h3><span class="op-card__sub">${s}</span><p>${p}</p><p class="rvs-q">${q}</p><p><a href="#/lesson/${l}">Как рассказать →</a></p></article>`).join('');
    const facts = [['1021', 'микролинза на 11 кольцах — технология H.A.L.T.'], ['67 %', 'в среднем медленнее прогрессирует близорукость*'], ['12 ч', 'в день — минимум ношения для эффекта'], ['6 мес', 'обычный интервал контроля у врача']]
      .map(([b, s]) => `<span><b>${b}</b><small>${s}</small></span>`).join('');
    const links = [
      [OPTICS_SITE, '👁️', 'ВиваОптика — наши салоны', 'Адреса салонов, запись к врачу-офтальмологу, изготовление очков · vivaoptica.md'],
      ['https://claude.ai/artifact/2rrnKB931Dz5PyhAEzbKB5', '📚', 'База знаний оптика', 'Уроки, материалы и самопроверка для консультантов-оптиков'],
      ['https://www.ochki.net/trademarks/stellest/', '🧒', 'Stellest на ochki.net', 'Описание линз для контроля близорукости у детей'],
      ['https://www.ochki.net/articles-tags_stellest/', '📰', 'Статьи о Stellest', 'Подборка статей ochki.net о детской миопии и Stellest'],
      ['https://www.ochki.net/trademarks/crizal/', '✨', 'Crizal на ochki.net', 'Покрытия линз: антиблик, защита от загрязнений и УФ'],
      ['https://www.ochki.net/', '🔎', 'Портал ochki.net', 'Статьи об оптике, линзах и зрении']
    ].map(([u, i, t, s]) => `<a class="op-link" href="${u}" target="_blank" rel="noopener"><span class="op-link__i" aria-hidden="true">${i}</span><span><b>${esc(t)} ↗</b><small>${esc(s)}</small></span></a>`).join('');
    return `
      <div class="wrap rv--optics">
        <div class="crumbs"><a href="#/">Главная</a> / Оптика</div>
        <section class="rv-hero">
          <div>
            <span class="rv-hero__kicker">Раздел · оптика и зрение</span>
            <h1>Оптика · ВиваОптика</h1>
            <p>Готовые очки для чтения в аптеке и линзы Essilor в наших салонах ВиваОптика. Здесь: кому что подходит, как рассказать покупателю простыми словами и когда направить к врачу.</p>
            <div class="rv-hero__stats"><span><b>6</b> семейств линз Essilor</span><span><b>2</b> курса</span><a class="op-hero__go" href="${OPTICS_SITE}" target="_blank" rel="noopener">vivaoptica.md ↗</a></div>
          </div>
          <div class="op-hero__lens" aria-hidden="false">${stellestLens(260)}</div>
        </section>
        <h2 class="rv-h2">Обучение и тесты</h2>
        <div class="rv-tests">${tests}${pdf}</div>

        <section class="op-intake" id="intake">
          <span class="op-badge op-badge--warn">Обязательно для каждой аптеки</span>
          <h2>Приёмка и хранение очков</h2>
          <p>Очки со склада после приёмки — уже ответственность аптеки. <b>Испорченный товар склад назад не принимает:</b> за поцарапанную линзу или след от клея отвечает аптека.</p>
          <ol class="op-steps">
            <li><b>Принимаем со склада</b><span>Сразу после приёмки обклеиваем каждую пару ценником.</span></li>
            <li><b>Ценник — только на ценникодержатель</b><span>Строго на ценникодержатель оправы, и никуда больше.</span></li>
            <li><b>Храним на витрине или в пакетике</b><span>Каждая пара — либо выставлена на витрине, либо лежит в своём индивидуальном пакете.</span></li>
            <li><b>Протираем витринные очки</b><span>Очки на витрине систематически протираем мягкой ветошью или салфеткой.</span></li>
          </ol>
          <div class="op-nogo">
            <div class="op-dont"><b>✕ Не клеим ценники на линзы.</b> Клей оставляет след, а при снятии ценника линзу легко поцарапать.</div>
            <div class="op-dont"><b>✕ Не храним очки насыпом в коробках без пакетов.</b> Пары трутся друг о друга, линзы царапаются, дужки гнутся.</div>
          </div>
        </section>

        <section class="op-stellest" id="stellest">
          <div class="op-stellest__text">
            <span class="op-badge">Essilor Stellest · для детей</span>
            <h2>Замедляет прогрессирование близорукости у детей</h2>
            <p>У детей «минус» часто растёт каждый год, потому что глаз растёт в длину. Обычные очки помогают видеть, но этот рост не тормозят. В линзах <b>Stellest</b> центр даёт чёткое зрение, а <b>1021 микролинза на 11 кольцах</b> (технология H.A.L.T.) подаёт глазу сигнал расти медленнее.</p>
            <div class="op-facts">${facts}</div>
            <div class="op-say"><b>Как сказать родителю:</b> «Есть специальные детские линзы Essilor Stellest — они помогают, чтобы минус рос медленнее. Подходят ли они вашему ребёнку, решит врач. В нашем салоне ВиваОптика можно пройти осмотр и сразу всё узнать».</div>
            <div class="op-dont"><b>Не обещаем:</b> «вылечит», «остановит навсегда», «уберёт минус». Правильно: <b>замедляет</b> прогрессирование. Носить каждый день, не меньше 12 часов.</div>
            <p class="op-actions"><a class="btn btn--primary" href="#/lesson/essilor_stellest/3">Урок о Stellest</a> <a class="btn btn--ghost" href="#/lesson/essilor_stellest/4">Фразы для родителей</a> <a class="btn btn--ghost" href="${OPTICS_SITE}" target="_blank" rel="noopener">Запись в ВиваОптика ↗</a></p>
            <p class="small op-note">* По данным производителя: двухлетнее клиническое исследование, дети 8–13 лет, ношение не меньше 12 часов в день, сравнение с обычными однофокальными линзами. Назначает врач-офтальмолог после осмотра.</p>
          </div>
          <div class="op-stellest__pic">${stellestLens(220)}<small>Схема: чистый центр и 11 колец микролинз</small></div>
        </section>

        <h2 class="rv-h2">Линзы Essilor в салонах ВиваОптика</h2>
        <p class="muted">Покупатель называет задачу, а не марку. Слушаем, что ему мешает, коротко говорим, что решение есть, и направляем в салон. Точный перечень линз, покрытия и цены — в салоне ВиваОптика.</p>
        <div class="rvs-whys">${lenses}</div>

        <a class="rvg-strip" href="#/lesson/reading_glasses/4"><span aria-hidden="true">🚩</span><span><b>Когда не продаём готовые очки, а сразу к врачу</b><small>детям, при разнице между глазами, боли, вспышках, «шторке», внезапном ухудшении зрения</small></span><span aria-hidden="true">→</span></a>

        <h2 class="rv-h2">Полезные ссылки</h2>
        <div class="op-links">${links}</div>
        <p class="muted small">Внешние сайты открываются в новой вкладке. Ассортимент линз и цены меняются — перед тем как назвать их покупателю, уточните в салоне ВиваОптика.</p>
      </div>`;
  }
  function opticsPromo() {
    return `<a class="today-card today-full rv-promo rv-promo--optics" href="#/optics">
      <span class="rv-promo__pics op-promo__lens" aria-hidden="true">${stellestLens(56)}</span>
      <span><b>Оптика · ВиваОптика ${NEW_BADGE}</b>
      <small>линзы Essilor, Stellest для детей с близорукостью, готовые очки для чтения · 2 курса</small></span>
      <span class="ortho-promo__go" aria-hidden="true">→</span></a>`;
  }
  const RV_HOME = () => opticsPromo() + showcasePromo('bioderma') + showcasePromo('b818') + showcasePromo('belor') + showcasePromo('masstige') + showcasePromo('revyline') + showcasePromo('mixit') + showcasePromo('vois') + showcasePromo('kreit');

  function viewCourses() {
    const chips = [['all', 'Все']].concat(Object.entries(CATEGORIES).filter(([k]) => k !== 'heads' && k !== 'consult' && k !== 'newbie' && COURSES.some((c) => c.category === k)))
      .map(([k, v]) => `<button class="chip" data-cat="${k}" aria-pressed="${filter.cat === k}">${esc(v)}</button>`).join('');
    return `
      ${demoBanner()}
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Курсы</div>
        <h1>Каталог курсов</h1>
        <p class="muted">Каждый курс — уроки или конспект и итоговый тест. Сертификат выдаётся при результате от ${pct(passScore)}%.</p>
        <input class="search" type="search" placeholder="Поиск: антибиотики, SPF, варфарин…" value="${esc(filter.q)}" aria-label="Поиск курсов">
        <div class="filters" role="group" aria-label="Направления">${chips}</div>
        <div class="grid" id="course-grid" style="margin-bottom:48px"></div>
      </div>`;
  }

  function renderCourseGrid() {
    const grid = document.getElementById('course-grid');
    if (!grid) return;
    const q = filter.q.trim().toLowerCase();
    const list = COURSES.filter((c) => {
      if (filter.cat !== 'all' && c.category !== filter.cat) return false;
      if (!q) return true;
      const hay = (c.title + ' ' + c.short + ' ' + c.lessons.map((l) => l.title + ' ' + l.html).join(' ')).toLowerCase();
      return hay.includes(q);
    });
    grid.innerHTML = list.length ? list.map(courseCard).join('') : '<div class="empty">Ничего не найдено. Попробуйте другой запрос.</div>';
  }

  function viewCourse(c) {
    const p = courseProgress(c);
    const next = nextStepFor(c);
    const res = quizResult(c);
    const lessons = c.lessons.map((l, i) => `
      <li class="${isLessonDone(c, i) ? 'done' : ''}">
        <a href="#/lesson/${c.id}/${i + 1}">
          <span class="lesson-num">${isLessonDone(c, i) ? '✓' : i + 1}</span>
          <span class="t">${esc(l.title)}<br><small>${l.minutes} мин</small></span>
        </a>
      </li>`).join('');
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / ${c.heads ? '<a href="#/heads">Информация для заведующих</a>' : c.cons ? '<a href="#/consultants">Для консультантов</a>' : c.newb ? '<a href="#/newbies">Для новых фармацевтов</a>' : isOrtho(c) ? '<a href="#/ortho">Ортопедия</a>' : isRevyline(c) ? '<a href="#/revyline">Revyline</a>' : isBioderma(c) ? '<a href="#/bioderma">Bioderma</a>' : '<a href="#/courses">Курсы</a>'} / ${esc(c.title)}</div>
        <div class="course-head">
          <div>
            <div class="card__icon" aria-hidden="true">${c.icon}</div>
            <h1>${esc(c.title)}</h1>
            <p class="muted">${esc(c.short)}</p>
            <div class="meta"><span>${esc(CATEGORIES[c.category])}</span><span>Уровень: ${esc(c.level)}</span><span>≈ ${courseMinutes(c)} мин</span></div>
          </div>
          <aside>
            <b>Ваш прогресс: ${p}%</b>
            <div style="margin-top:10px">${progressBar(p)}</div>
            ${res ? `<p class="muted" style="margin:12px 0 0">Лучший результат теста: ${pct(res.best)}%</p>` : ''}
            ${legacyRes(c) ? `<p class="muted" style="margin:12px 0 0">Тест сдан до запуска Академии: ${Math.round(legacyRes(c).score)}%${legacyRes(c).date ? `, ${formatDate(legacyRes(c).date)}` : ''}</p>` : ''}
            <a class="btn btn--primary" href="${next.href}">${next.label}</a>
          </aside>
        </div>
        ${mode === 'server' ? `<section class="ortho-course-media" hidden><h2>Видео и презентации</h2><div data-ortho-videos="${c.id}"></div></section>` : ''}
        ${isRevyline(c) ? `<a class="today-card rv-promo rv-promo--slim" href="#/revyline"><span class="rv-promo__pics" aria-hidden="true">${(RV.items.filter((it) => it.lesson.startsWith(c.id + '/')).length ? RV.items.filter((it) => it.lesson.startsWith(c.id + '/')) : RV.items.filter((it) => ['rl-450-neo', 'rl-075', 'swit-rl-460'].includes(it.id))).slice(0, 3).map((it) => `<img src="brands/revyline/${esc(it.id)}.webp" alt="" width="440" height="440">`).join('')}</span><span><b>Витрина Revyline</b><small>Фото товаров этой группы, отличия и ссылки на уроки</small></span><span class="ortho-promo__go" aria-hidden="true">→</span></a>` : ''}
        ${isBioderma(c) ? (() => { const BD = SHOWCASES.bioderma.data.items.filter((it) => it.lesson.startsWith(c.id + '/')); return BD.length ? `<a class="today-card rv-promo rv-promo--slim rv-promo--bioderma" href="#/bioderma"><span class="rv-promo__pics" aria-hidden="true">${Array.from(new Set(BD.filter((it) => it.star).concat(BD))).slice(0, 3).map((it) => `<img src="brands/bioderma/${esc(it.id)}.webp" alt="" width="440" height="440">`).join('')}</span><span><b>Витрина Bioderma</b><small>${BD.length} ${plural(BD.length, 'товар', 'товара', 'товаров')} этого курса с фото и подсказками для консультации</small></span><span class="ortho-promo__go" aria-hidden="true">→</span></a>` : ''; })() : ''}
        <h2>Программа курса</h2>
        <ol class="lesson-list">
          ${lessons}
          <li class="quiz-link ${isPassed(c) ? 'done' : ''}">
            <a href="#/quiz/${c.id}">
              <span class="lesson-num">${isPassed(c) ? '✓' : '?'}</span>
              <span class="t">Итоговый тест<br><small>${c.quiz.length} ${plural(c.quiz.length, 'вопрос', 'вопроса', 'вопросов')} · проходной балл ${pct(passScore)}%</small></span>
            </a>
          </li>
        </ol>
      </div>`;
  }

  function viewLesson(c, n) {
    const i = n - 1;
    const l = c.lessons[i];
    if (!l) return viewNotFound();
    const isLast = i === c.lessons.length - 1;
    const nextHref = isLast ? `#/quiz/${c.id}` : `#/lesson/${c.id}/${n + 1}`;
    return `
      <div class="wrap narrow">
        <div class="crumbs">${c.heads ? '<a href="#/heads">Для заведующих</a>' : c.cons ? '<a href="#/consultants">Для консультантов</a>' : c.newb ? '<a href="#/newbies">Для новых фармацевтов</a>' : isOrtho(c) ? '<a href="#/ortho">Ортопедия</a>' : isRevyline(c) ? '<a href="#/revyline">Revyline</a>' : isBioderma(c) ? '<a href="#/bioderma">Bioderma</a>' : '<a href="#/courses">Курсы</a>'} / <a href="#/course/${c.id}">${esc(c.title)}</a> / Урок ${n}</div>
        <article class="lesson">
          <p class="muted" style="margin-bottom:6px">Урок ${n} из ${c.lessons.length} · ${l.minutes} мин</p>
          <h1>${esc(l.title)}</h1>
          ${rvStrips(l.html)}
          <div class="takeaways">
            <h3>Ключевые выводы</h3>
            <ul>${l.takeaways.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
          </div>
        </article>
        <div class="lesson-nav">
          ${i > 0 ? `<a class="btn btn--ghost" href="#/lesson/${c.id}/${n - 1}">← Предыдущий</a>` : `<a class="btn btn--ghost" href="#/course/${c.id}">← К курсу</a>`}
          <button class="btn btn--primary" data-complete="${c.id}:${i}" data-next="${nextHref}">${isLast ? 'Завершить и перейти к тесту' : 'Урок изучен, дальше →'}</button>
        </div>
      </div>`;
  }

  /* Тест: порядок вариантов перемешивается, ответы хранятся как исходные индексы */
  let quiz = null;

  function startQuiz(c) {
    quiz = {
      id: c.id, i: 0, correct: 0, answered: false, answers: [], result: null,
      order: c.quiz.map((q) => shuffle(q.options.map((_, k) => k)))
    };
  }

  function quizCrumbs(c) {
    return `<div class="crumbs">${c.heads ? '<a href="#/heads">Для заведующих</a>' : c.cons ? '<a href="#/consultants">Для консультантов</a>' : c.newb ? '<a href="#/newbies">Для новых фармацевтов</a>' : isOrtho(c) ? '<a href="#/ortho">Ортопедия</a>' : isRevyline(c) ? '<a href="#/revyline">Revyline</a>' : isBioderma(c) ? '<a href="#/bioderma">Bioderma</a>' : '<a href="#/courses">Курсы</a>'} / <a href="#/course/${c.id}">${esc(c.title)}</a> / Тест</div>`;
  }

  function viewQuiz(c) {
    if (!quiz || quiz.id !== c.id) startQuiz(c);
    const total = c.quiz.length;

    if (quiz.i >= total) {
      if (!quiz.result) return `<div class="wrap narrow">${quizCrumbs(c)}<div class="quiz result"><p class="muted">Сохраняем результат…</p></div></div>`;
      const r = quiz.result;
      return `
        <div class="wrap narrow">
          ${quizCrumbs(c)}
          <div class="quiz result ${r.passed ? 'pass' : ''}">
            <div class="result__score">${Math.round((r.correct / r.total) * 100)}%</div>
            <h2>${r.passed ? 'Тест пройден!' : 'Почти получилось'}</h2>
            <p class="muted">Правильных ответов: ${r.correct} из ${r.total}. ${r.demo ? 'Демо-доступ: результат не сохраняется, сертификат не выдаётся.' : r.passed ? 'Сертификат готов.' : `Для сертификата нужно от ${pct(passScore)}%. Повторите уроки и попробуйте ещё раз.`}</p>
            <div class="btn-row" style="justify-content:center">
              ${r.passed && !r.demo ? `<a class="btn btn--primary" href="#/certificate/${c.id}">Получить сертификат</a>` : `<button class="btn btn--primary" data-retry="${c.id}">Пройти заново</button>`}
              <a class="btn btn--ghost" href="#/course/${c.id}">К курсу</a>
            </div>
          </div>
        </div>`;
    }

    const q = c.quiz[quiz.i];
    return `
      <div class="wrap narrow">
        ${quizCrumbs(c)}
        <div class="quiz">
          <div class="quiz__top"><span>Вопрос ${quiz.i + 1} из ${total}</span><span>Верно: ${quiz.correct}</span></div>
          ${progressBar(Math.round((quiz.i / total) * 100))}
          <h2>${esc(q.q)}</h2>
          <div class="options" role="group" aria-label="Варианты ответа">
            ${quiz.order[quiz.i].map((k) => `<button class="option" data-answer="${k}">${esc(q.options[k])}</button>`).join('')}
          </div>
          <div id="explain" aria-live="polite"></div>
        </div>
      </div>`;
  }

  function answer(c, k) {
    if (quiz.answered) return;
    quiz.answered = true;
    quiz.answers[quiz.i] = k;
    const q = c.quiz[quiz.i];
    const ok = k === q.correct;
    if (ok) quiz.correct++;
    document.querySelectorAll('.option').forEach((b) => {
      const idx = Number(b.dataset.answer);
      b.disabled = true;
      if (idx === q.correct) b.classList.add('correct');
      else if (idx === k) b.classList.add('wrong');
    });
    const last = quiz.i === c.quiz.length - 1;
    document.getElementById('explain').innerHTML = `
      <div class="explain"><b>${ok ? '✓ Верно.' : '✗ Неверно.'}</b> ${esc(q.explain)}</div>
      <button class="btn btn--primary" data-qnext>${last ? 'Показать результат' : 'Следующий вопрос →'}</button>`;
    document.querySelector('[data-qnext]').focus();
  }

  async function finishQuiz(c) {
    app.innerHTML = viewQuiz(c);
    try {
      quiz.result = await submitQuiz(c, quiz.answers);
    } catch (e) {
      toast(e.message);
      quiz.result = { correct: quiz.correct, total: c.quiz.length, passed: false };
    }
    app.innerHTML = viewQuiz(c);
  }

  /* ───────────── Личный кабинет ───────────── */
  function viewProfile() {
    const total = COURSES.length;
    const passed = COURSES.filter(isPassed);
    const extDone = COURSES.filter((c) => !isQuizPassed(c) && legacyRes(c)).length;
    const overall = overallProgress();
    const r = 60, circ = 2 * Math.PI * r;
    const rows = COURSES.map((c) => {
      const next = nextStepFor(c);
      return `
        <li>
          <span class="card__icon" aria-hidden="true">${c.icon}</span>
          <div class="grow"><b>${esc(c.title)}</b>${progressBar(courseProgress(c))}</div>
          <a class="btn btn--sm ${isPassed(c) ? 'btn--primary' : 'btn--ghost'}" href="${next.href}">${isPassed(c) ? 'Сертификат' : next.label}</a>
        </li>`;
    }).join('');
    const serverFields = mode === 'server' ? `
              <div class="field"><label for="p-branch">Аптека / филиал</label><input id="p-branch" name="branch" maxlength="120" value="${esc(user.branch)}"></div>
              <div class="field"><label for="p-position">Должность</label><input id="p-position" name="position" maxlength="120" value="${esc(user.position)}"></div>` : '';
    const accountPanel = mode === 'server' ? `
            ${isStaffRole(user.role) ? '<p class="muted small">Пароль выдаёт Анна Гольша. Сохраните его: новый пароль без необходимости не выдаётся.</p>' : `<details class="panel-details">
              <summary>Сменить пароль</summary>
              <form id="password-form">
                <div class="field"><label for="old">Текущий пароль</label><input id="old" name="old" type="password" autocomplete="current-password" required></div>
                <div class="field"><label for="new">Новый пароль (от 8 символов)</label><input id="new" name="new" type="password" autocomplete="new-password" minlength="8" required></div>
                <div class="form-msg"></div>
                <button class="btn btn--ghost btn--block">Сменить пароль</button>
              </form>
            </details>`}
            <p class="muted small">Логин: <b>${esc(user.login)}</b></p>
            <div class="tg-panel" id="tg-panel"></div>
            <button class="btn btn--ghost btn--sm btn--block prof-logout" type="button">Выйти из аккаунта</button>`
      : '<button class="btn btn--ghost btn--sm btn--block" id="reset" style="margin-top:12px">Сбросить прогресс</button>';
    return `
      ${demoBanner()}
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Личный кабинет</div>
        <h1>Личный кабинет</h1>
        <div class="profile-grid">
          <div class="panel">
            <svg class="ring" viewBox="0 0 140 140" role="img" aria-label="Общий прогресс ${overall}%">
              <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="12"/>
              <circle cx="70" cy="70" r="${r}" fill="none" stroke="var(--accent)" stroke-width="12" stroke-linecap="round"
                stroke-dasharray="${circ}" stroke-dashoffset="${circ * (1 - overall / 100)}" transform="rotate(-90 70 70)"/>
              <text x="70" y="78" text-anchor="middle" font-size="26" font-weight="700" fill="var(--text)" font-family="Onest, sans-serif">${overall}%</text>
            </svg>
            <p style="text-align:center" class="muted">Сертификатов: <b>${passed.length}</b> из ${total}</p>
            ${extDone ? `<p style="text-align:center" class="muted small">из них ${extDone} — по тестам, сданным до запуска Академии</p>` : ''}
            ${mode === 'server' ? `
            <dl class="prof-info">
              <div><dt>Имя и фамилия</dt><dd>${esc(user.name)}</dd></div>
              <div><dt>Аптека / филиал</dt><dd>${esc(user.branch) || '—'}</dd></div>
              <div><dt>Должность</dt><dd>${esc(user.position) || '—'}</dd></div>
              <div><dt>Логин</dt><dd>${esc(user.login)}</dd></div>
            </dl>
            <p class="muted small">${user.role === 'admin' ? 'Свои данные и пароль администратор меняет в кабинете руководителя: найдите себя в списке и нажмите «Изменить».' : 'Данные меняет руководитель. Если что-то указано неверно — сообщите Анне Гольше. Сохраните пароль: новый без необходимости не выдаётся.'}</p>
            <div class="tg-panel" id="tg-panel"></div>
            <button class="btn btn--ghost btn--sm btn--block prof-logout" type="button">Выйти из аккаунта</button>` : `
            <form id="name-form">
              <div class="field">
                <label for="name">Имя и фамилия для сертификата</label>
                <input id="name" name="name" maxlength="80" autocomplete="name" value="${esc(user.name)}" placeholder="Например, Анна Иванова" required>
              </div>
              ${serverFields}
              <div class="form-msg"></div>
              <button class="btn btn--primary btn--block">Сохранить</button>
            </form>
            ${accountPanel}`}
          </div>
          <div class="panel">
            <div class="prof-sales" id="prof-sales" hidden></div>
            <h3>Курсы</h3>
            <ul class="row-list">${rows}</ul>
            ${externalHtml(state.external || [])}
            ${isConsultant() || isHead() ? `<h3 class="ext-title">Обучение консультанта</h3>
              <p class="muted small">Сдано ${CONS_COURSES.filter(isPassed).length} из ${CONS_COURSES.length}.</p>
              <ul class="row-list">${CONS_COURSES.map((c) => `<li><span class="card__icon" aria-hidden="true">${c.icon}</span><div class="grow"><b>${esc(c.title)}</b>${progressBar(courseProgress(c))}</div>
                <a class="btn btn--sm ${isPassed(c) ? 'btn--primary' : 'btn--ghost'}" href="${nextStepFor(c).href}">${isPassed(c) ? 'Сертификат' : nextStepFor(c).label}</a></li>`).join('')}</ul>
              <div class="btn-row"><a class="btn btn--ghost btn--sm" href="#/consultants">Для консультантов</a></div>` : ''}
            ${isHead() ? `<h3 class="ext-title">Обучение для заведующих</h3>
              <p class="muted small">Сдано ${HEAD_COURSES.filter(isPassed).length} из ${HEAD_COURSES.length}.</p>
              <ul class="row-list">${HEAD_COURSES.map((c) => `<li><span class="card__icon" aria-hidden="true">${c.icon}</span><div class="grow"><b>${esc(c.title)}</b>${progressBar(courseProgress(c))}</div>
                <a class="btn btn--sm ${isPassed(c) ? 'btn--primary' : 'btn--ghost'}" href="${nextStepFor(c).href}">${isPassed(c) ? 'Сертификат' : nextStepFor(c).label}</a></li>`).join('')}</ul>
              <div class="btn-row"><a class="btn btn--ghost btn--sm" href="#/mypharmacy">Моя аптека</a></div>` : ''}
          </div>
        </div>
      </div>`;
  }

  // Тесты, пройденные на прежнем сайте тестирования до запуска Академии
  function externalHtml(list) {
    if (!list.length) return '';
    const passed = list.filter((r) => r.passed).length;
    return `
      <h3 class="ext-title">Тесты, пройденные до запуска Академии</h3>
      <p class="muted small">Сдано ${passed} из ${list.length}. Результаты перенесены с прежнего сайта тестирования.</p>
      <ul class="row-list ext-list">${list.map((r) => `
        <li>
          <div class="grow"><b>${esc(r.test)}</b>
            <small class="muted">${r.date ? formatDate(r.date) : ''}${r.attempts > 1 ? ` · попыток: ${r.attempts}` : ''}${r.certNo ? ` · сертификат № ${esc(r.certNo)}` : ''}</small></div>
          <span class="badge ${r.passed ? 'badge--done' : 'badge--warn'}">${r.passed ? 'сдан' : 'не сдан'} · ${Math.round(r.score)}%${r.total ? ` (${r.correct} из ${r.total})` : ''}</span>
          ${r.passed ? `<a class="btn btn--sm btn--primary" href="#/xcert/${encodeURIComponent(r.test)}">Сертификат</a>` : ''}
        </li>`).join('')}
      </ul>`;
  }

  function viewCertificate(c) {
    const res = quizResult(c);
    if (!isQuizPassed(c) && legacyRes(c)) return viewExtCertificate(c.legacy);
    if (!isPassed(c)) {
      return `
        <div class="wrap narrow">
          <div class="crumbs"><a href="#/course/${c.id}">${esc(c.title)}</a> / Сертификат</div>
          <div class="quiz result"><h2>Сертификат пока недоступен</h2>
          <p class="muted">Пройдите итоговый тест с результатом от ${pct(passScore)}%.</p>
          <a class="btn btn--primary" href="#/quiz/${c.id}">Пройти тест</a></div>
        </div>`;
    }
    const nameBlock = user.name
      ? `<div class="name">${esc(user.name)}</div>`
      : `<form id="name-form" class="no-print" style="max-width:360px;margin:16px auto">
           <div class="field"><label for="name">Введите имя и фамилию</label><input id="name" name="name" maxlength="80" autocomplete="name" required></div>
           <div class="form-msg"></div>
           <button class="btn btn--primary">Показать на сертификате</button>
         </form>`;
    const verifyUrl = `${location.origin}${location.pathname}#/verify/${encodeURIComponent(res.certId)}`;
    return `
      <div class="wrap cert-wrap">
        <div class="crumbs no-print"><a href="#/profile">Личный кабинет</a> / Сертификат</div>
        <div class="cert">
          <div class="logo" style="justify-content:center"><img class="logo__img" src="img/logo-vivafarm.svg" alt="Вивафарм" width="125" height="54"><span class="logo__divider" aria-hidden="true"></span><span class="logo__text">ВИВА<b>АКАДЕМИЯ</b></span></div>
          <h1>Сертификат</h1>
          <p>подтверждает, что</p>
          ${nameBlock}
          <p>успешно завершил(а) курс</p>
          <div class="course">«${esc(c.title)}»</div>
          <p>Результат итогового теста: <b>${pct(res.best)}%</b> · Объём: ${courseMinutes(c)} мин</p>
          <div class="cert__foot"><span>Дата: ${formatDate(res.passedAt)}</span><span>№ ${esc(res.certId)}</span></div>
          ${mode === 'server' ? `<p class="cert__verify">Проверить подлинность: ${esc(verifyUrl)}</p>` : ''}
        </div>
        <div class="btn-row no-print" style="justify-content:center">
          <button class="btn btn--primary" data-print>Печать / Сохранить в PDF</button>
          <a class="btn btn--ghost" href="#/courses">Другие курсы</a>
        </div>
      </div>`;
  }

  // Сертификат по тесту, сданному на прежнем сайте тестирования
  function viewExtCertificate(test) {
    const r = (state.external || []).find((x) => x.test === test && x.passed);
    if (!r) {
      return `
        <div class="wrap narrow">
          <div class="crumbs"><a href="#/profile">Личный кабинет</a> / Сертификат</div>
          <div class="quiz result"><h2>Сертификат не найден</h2>
          <p class="muted">Этот тест не отмечен как сданный в вашем кабинете.</p>
          <a class="btn btn--primary" href="#/profile">В личный кабинет</a></div>
        </div>`;
    }
    const nameBlock = user.name
      ? `<div class="name">${esc(user.name)}</div>`
      : `<form id="name-form" class="no-print" style="max-width:360px;margin:16px auto">
           <div class="field"><label for="name">Введите имя и фамилию</label><input id="name" name="name" maxlength="80" autocomplete="name" required></div>
           <div class="form-msg"></div>
           <button class="btn btn--primary">Показать на сертификате</button>
         </form>`;
    const verifyUrl = r.certNo ? `${location.origin}${location.pathname}#/verify/${encodeURIComponent(r.certNo)}` : '';
    return `
      <div class="wrap cert-wrap">
        <div class="crumbs no-print"><a href="#/profile">Личный кабинет</a> / Сертификат</div>
        <div class="cert">
          <div class="logo" style="justify-content:center"><img class="logo__img" src="img/logo-vivafarm.svg" alt="Вивафарм" width="125" height="54"><span class="logo__divider" aria-hidden="true"></span><span class="logo__text">ВИВА<b>АКАДЕМИЯ</b></span></div>
          <h1>Сертификат</h1>
          <p>подтверждает, что</p>
          ${nameBlock}
          <p>успешно прошёл(а) тестирование</p>
          <div class="course">«${esc(r.test)}»</div>
          <p>Результат: <b>${Math.round(r.score)}%</b>${r.total ? ` · верных ответов: ${r.correct} из ${r.total}` : ''}</p>
          <div class="cert__foot"><span>Дата: ${r.date ? formatDate(r.date) : '—'}</span>${r.certNo ? `<span>№ ${esc(r.certNo)}</span>` : ''}</div>
          ${verifyUrl && mode === 'server' ? `<p class="cert__verify">Проверить подлинность: ${esc(verifyUrl)}</p>` : ''}
        </div>
        <div class="btn-row no-print" style="justify-content:center">
          <button class="btn btn--primary" data-print>Печать / Сохранить в PDF</button>
          <a class="btn btn--ghost" href="#/profile">Личный кабинет</a>
        </div>
      </div>`;
  }

  function viewVerify(id) {
    return `<div class="wrap narrow"><div class="quiz result" id="verify" style="margin-top:32px"><p class="muted">Проверяем сертификат № ${esc(id)}…</p></div></div>`;
  }

  async function loadVerify(id) {
    const box = document.getElementById('verify');
    if (mode !== 'server') {
      box.innerHTML = '<h2>Проверка недоступна</h2><p class="muted">Сервер личных кабинетов не подключён.</p>';
      return;
    }
    try {
      const r = await call('cert&id=' + encodeURIComponent(id));
      box.innerHTML = `<div class="result__score" style="font-size:2.4rem">✓</div><h2>Сертификат действителен</h2>
        <p><b>${esc(r.name)}</b><br>«${esc(r.course)}»<br>Дата: ${formatDate(r.passedAt)} · Результат: ${pct(r.score)}%</p>
        <p class="muted">№ ${esc(id)}</p>`;
    } catch (e) {
      box.innerHTML = `<h2>Сертификат не найден</h2><p class="muted">Номер ${esc(id)} не зарегистрирован на платформе.</p>`;
    }
  }

  function viewNotFound() {
    return `<div class="wrap narrow"><div class="quiz result" style="margin-top:32px"><h2>Страница не найдена</h2><a class="btn btn--primary" href="#/">На главную</a></div></div>`;
  }

  /* ───────────── Кабинет руководителя ───────────── */
  let admin = { users: [], inviteCode: '', q: '', branch: '', status: 'all', open: null };

  function userStats(u) {
    let sum = 0, certs = 0, ext = 0;
    const list = coursesFor(u);
    list.forEach((c) => {
      const quizOk = !!(u.quiz[c.id] && u.quiz[c.id].passed);
      if (!quizOk && legacyResult(c, u.external)) {
        sum += 1; certs++; ext++;
        return;
      }
      sum += ((u.lessons[c.id] || 0) + (quizOk ? 1 : 0)) / (c.lessons.length + 1);
      if (quizOk) certs++;
    });
    return { progress: Math.round((sum / list.length) * 100), certs, ext, total: list.length };
  }

  /* ── Отчёт по итогам квартала: кто какие тесты не сдал к концу квартала ── */
  const QNAMES = ['I', 'II', 'III', 'IV'];
  function quarterList() {
    const d = new Date();
    let y = d.getFullYear(), q = Math.floor(d.getMonth() / 3);
    const out = [];
    for (let i = 0; i < 6; i++) { out.push(`${y}-${q}`); q -= 1; if (q < 0) { q = 3; y -= 1; } }
    return out;
  }
  const quarterLabel = (key) => { const [y, q] = key.split('-').map(Number); return `${QNAMES[q]} квартал ${y}`; };
  function quarterRows(key) {
    const [y, q] = key.split('-').map(Number);
    const start = new Date(y, q * 3, 1).getTime();
    const end = new Date(y, q * 3 + 3, 1).getTime();
    const sqlTs = (v) => (v ? new Date(String(v).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(v) ? '' : 'Z')).getTime() : 0);
    return admin.users
      .filter((u) => isStaffRole(u.role) && !u.archivedAt && (!admin.qBranch || u.branch === admin.qBranch) && sqlTs(u.createdAt) < end)
      .map((u) => {
        const missing = [];
        let passedQ = 0;
        coursesFor(u).forEach((c) => {
          const r = u.quiz[c.id];
          const leg = legacyResult(c, u.external);
          const times = [];
          if (r && r.passed) times.push(r.passedAt || 0);
          if (leg) times.push(leg.date ? sqlTs(leg.date) : 0);
          const at = times.length ? Math.min(...times) : null;
          if (at === null || at >= end) missing.push(c);
          else if (at >= start) passedQ += 1;
        });
        return { u, missing, passedQ, total: coursesFor(u).length };
      })
      .sort((a, b) => b.missing.length - a.missing.length || a.u.name.localeCompare(b.u.name, 'ru'));
  }
  function quarterHtml() {
    const qs = quarterList();
    if (!admin.qtr || !qs.includes(admin.qtr)) admin.qtr = qs[0];
    const rows = quarterRows(admin.qtr);
    const branches = Array.from(new Set(admin.users.filter((u) => isStaffRole(u.role) && !u.archivedAt).map((u) => u.branch).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ru'));
    const allDone = rows.filter((r) => !r.missing.length).length;
    const current = admin.qtr === qs[0];
    return `
      <div class="section__head"><div><h2 style="margin:0">Отчёт по итогам квартала</h2>
        <p class="muted small">Какие тесты сотрудник не сдал к концу квартала${current ? ' (квартал ещё идёт — данные на сегодня)' : ''}. Сотрудники из архива в отчёт не входят.</p></div>
        <div class="toolbar">
          <select id="q-period" aria-label="Квартал">${qs.map((k, i) => `<option value="${k}" ${k === admin.qtr ? 'selected' : ''}>${quarterLabel(k)}${i === 0 ? ' (текущий)' : ''}</option>`).join('')}</select>
          <select id="q-branch" aria-label="Аптека"><option value="">Все аптеки</option>${branches.map((b) => `<option ${b === admin.qBranch ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>
          <button class="btn btn--ghost btn--sm" data-q-csv>Скачать в Excel</button>
        </div></div>
      <p class="small">Сотрудников: <b>${rows.length}</b> · сдали все тесты: <b>${allDone}</b> · есть несданные: <b>${rows.length - allDone}</b></p>
      <div class="table-wrap"><table class="table q-table">
        <thead><tr><th>Сотрудник</th><th>Аптека</th><th>Сдано за квартал</th><th>Не сдано</th><th>Непройденные тесты</th></tr></thead>
        <tbody>${rows.map(({ u, missing, passedQ, total }) => `<tr>
          <td><b>${esc(u.name)}</b>${user && u.id === user.id ? ' <span class="badge badge--done">это вы</span>' : ''}<small>${esc(u.position || '')}${u.role === 'head' && !/завед/i.test(u.position || '') ? ' · заведующая' : ''}</small></td>
          <td>${esc(u.branch) || '—'}</td>
          <td class="t-num">${passedQ}</td>
          <td class="t-num"><b class="${missing.length ? 'pct-low' : 'pct-ok'}">${missing.length}</b> из ${total}</td>
          <td>${missing.length ? `<details><summary>${missing.length === total ? 'ни одного теста не сдано' : 'показать список'}</summary><ul class="q-missing">${missing.map((c) => `<li>${esc(c.title)}</li>`).join('')}</ul></details>` : '<span class="pct-ok">все тесты сданы ✓</span>'}</td>
        </tr>`).join('') || '<tr><td colspan="5" class="muted">Нет сотрудников.</td></tr>'}</tbody>
      </table></div>`;
  }

  /* ───────────── Обзор сети: взгляд собственника и руководства на всю академию ───────────── */
  let own = { users: null, top: null, sales: null, events: null, qtr: null };
  const sqlMs = (v) => (v ? new Date(String(v).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(v) ? '' : 'Z')).getTime() : 0);
  const qRange = (key) => { const [y, q] = key.split('-').map(Number); return [new Date(y, q * 3, 1).getTime(), new Date(y, q * 3 + 3, 1).getTime()]; };
  const prevQ = (key) => { let [y, q] = key.split('-').map(Number); q -= 1; if (q < 0) { q = 3; y -= 1; } return `${y}-${q}`; };
  // Аптека по номеру: «Аптека №7» и «Аптека № 7, г. Тирасполь» — одна аптека
  // Аптека и фармпункт с одинаковым номером — разные подразделения: «Аптека №13» и «ФП №13»
  const pharmGroup = (b) => {
    const s0 = String(b || '');
    const m = s0.match(/(аптек[а-яё]*|ф\.?\s*п\.?|фармпункт[а-яё]*|аптечн[а-яё]*\s+пункт[а-яё]*)\s*№?\s*(\d+)/i);
    if (m) return /^аптек/i.test(m[1]) ? `Аптека №${+m[2]}` : `ФП №${+m[2]}`;
    return s0.trim() || 'Без аптеки';
  };
  // Когда сотрудник впервые сдал курс (тест академии или результат до запуска); null — не сдан
  function passTime(u, c) {
    const r = u.quiz[c.id];
    const leg = legacyResult(c, u.external);
    const t = [];
    if (r && r.passed) t.push(r.passedAt || 0);
    if (leg) t.push(leg.date ? sqlMs(leg.date) : 0);
    return t.length ? Math.min(...t) : null;
  }
  // Итоги квартала по каждому сотруднику, работавшему к концу квартала
  function qtrStaff(key) {
    const [start, end] = qRange(key);
    return (own.users || [])
      .filter((u) => isStaffRole(u.role) && sqlMs(u.createdAt) < end && (!u.archivedAt || sqlMs(u.archivedAt) >= end))
      .map((u) => {
        let inQ = 0, done = 0;
        const list = coursesFor(u);
        list.forEach((c) => { const t = passTime(u, c); if (t !== null && t < end) { done++; if (t >= start) inQ++; } });
        return { u, inQ, done, total: list.length, missing: list.length - done, pharm: pharmGroup(u.branch) };
      });
  }
  function qtrSummary(rows) {
    const n = rows.length;
    const certs = rows.reduce((s, r) => s + r.inQ, 0);
    const learned = rows.filter((r) => r.inQ > 0).length;
    const allDone = rows.filter((r) => r.missing === 0).length;
    const missing = rows.reduce((s, r) => s + r.missing, 0);
    const cover = rows.reduce((s, r) => s + (r.total ? r.done / r.total : 0), 0);
    return { n, certs, learned, allDone, missing, learnedPct: n ? Math.round((learned / n) * 100) : 0, allDonePct: n ? Math.round((allDone / n) * 100) : 0, coverPct: n ? Math.round((cover / n) * 100) : 0 };
  }
  const delta = (a, b, unit) => { const d = a - b; return d ? `<small class="${d > 0 ? 'pct-ok' : 'pct-low'}">${d > 0 ? '▲' : '▼'} ${Math.abs(d)}${unit || ''} к прошлому кварталу</small>` : '<small class="muted">как в прошлом квартале</small>'; };

  // «Фамилия Имя Отчество» собственника → «Имя Отчество» для обращения на странице
  function ownerAddr() {
    const p = ((user && user.role === 'owner' && user.name) || '').split(/\s+/).filter(Boolean);
    return p.length === 3 ? esc(p[1] + ' ' + p[2]) : '';
  }
  function viewOwner() {
    return `
      <div class="wrap owner">
        <div class="crumbs no-print"><a href="#/">Главная</a> / Обзор сети</div>
        <div class="section__head"><div><h1 style="margin:0">Обзор сети</h1>
          <p>${ownerAddr() ? ownerAddr() + ', здесь вся' : 'Вся'} академия на одной странице: обучение сотрудников по кварталам, аптеки, сильные и слабые темы, продажи и мероприятия. Цифры считаются по всем аптекам; сотрудники из архива учитываются в тех кварталах, когда работали.</p></div></div>
        <div id="owner-body"><p class="muted">Собираем данные…</p></div>
      </div>`;
  }
  async function loadOwner() {
    try {
      const r = await call('admin_users');
      own.users = r.users;
    } catch (e) {
      const b = document.getElementById('owner-body');
      if (b) b.innerHTML = formError(e.message);
      return;
    }
    own.qtr = own.qtr || quarterList()[0];
    renderOwner();
    call('top').then((t) => { own.top = t; renderOwner(); }).catch(() => {});
    call('sales').then((t) => { own.sales = t; renderOwner(); }).catch(() => {});
    call('events').then((t) => { own.events = t; renderOwner(); }).catch(() => {});
  }
  function renderOwner() {
    const body = document.getElementById('owner-body');
    if (!body || !own.users) return;
    const key = own.qtr;
    const rows = qtrStaff(key);
    const S = qtrSummary(rows);
    const P = qtrSummary(qtrStaff(prevQ(key)));
    const current = key === quarterList()[0];
    const staffNow = own.users.filter((u) => isStaffRole(u.role) && !u.archivedAt);
    const monthAgo = Date.now() - 30 * 864e5;
    const active30 = staffNow.filter((u) => sqlMs(u.lastLogin) > monthAgo).length;
    const byRole = (r) => staffNow.filter((u) => u.role === r).length;

    // Динамика сертификатов за 6 кварталов
    const qs = quarterList().slice().reverse();
    const trend = qs.map((k) => ({ k, s: qtrSummary(qtrStaff(k)) }));
    const maxC = Math.max(1, ...trend.map((t) => t.s.certs));

    // Аптеки
    const ph = {};
    rows.forEach((r) => { (ph[r.pharm] = ph[r.pharm] || []).push(r); });
    const pharms = Object.entries(ph).map(([name, rs]) => ({ name, s: qtrSummary(rs) }))
      .sort((a, b) => b.s.coverPct - a.s.coverPct || b.s.certs - a.s.certs || a.name.localeCompare(b.name, 'ru', { numeric: true }));

    // Темы: доля сдавших курс среди тех, кому он положен (на конец квартала)
    const [, end] = qRange(key);
    const courseRate = ALL_COURSES.map((c) => {
      const who = rows.filter((r) => coursesFor(r.u).includes(c));
      const ok = who.filter((r) => { const t = passTime(r.u, c); return t !== null && t < end; }).length;
      return { c, n: who.length, pct: who.length ? Math.round((ok / who.length) * 100) : 0 };
    }).filter((x) => x.n >= 3);
    const strong = courseRate.slice().sort((a, b) => b.pct - a.pct).slice(0, 5);
    const weak = courseRate.slice().sort((a, b) => a.pct - b.pct).slice(0, 5);

    // Направления
    const track = (list, role) => {
      const who = rows.filter((r) => !role || r.u.role === role);
      const ok = who.reduce((s, r) => s + list.filter((c) => { const t = passTime(r.u, c); return t !== null && t < end; }).length, 0);
      return { who: who.length, ok, of: who.length * list.length };
    };
    const tHeads = track(HEAD_COURSES, 'head');
    const tCons = track(CONS_COURSES, 'consultant');
    const newbPassed = rows.filter((r) => NEWB_COURSES.some((c) => { const t = passTime(r.u, c); return t !== null && t < end; })).length;

    // Продажи
    const sl = own.sales;
    const salesHtml = !sl ? '<p class="muted small">Загружаем…</p>' : !sl.period ? '<p class="muted small">Итоги выполнения плана ещё не загружен.</p>'
      : sl.period.kind && sl.pharmacies && sl.pharmacies.length ? `<p class="small">Период: <b>${esc(sl.period.title)}</b></p>
        <ol class="owner-list">${sl.pharmacies.slice(0, 5).map((x) => `<li><span>${esc(x.short || x.name || '')}</span><b>${typeof x.pctAvg === 'number' ? (Math.round(x.pctAvg * 10) / 10).toLocaleString('ru-RU') + '%' : ''}</b></li>`).join('')}</ol>
        ${sl.pharmacies.length > 5 ? `<p class="small muted">Последнее место: ${esc(sl.pharmacies[sl.pharmacies.length - 1].short || '')} — ${(Math.round(sl.pharmacies[sl.pharmacies.length - 1].pctAvg * 10) / 10).toLocaleString('ru-RU')}%</p>` : ''}`
        : `<p class="small">Период: <b>${esc(sl.period.title)}</b>. Подробности — в разделе «Рейтинги».</p>`;

    // Мероприятия квартала
    const [qs0, qe0] = qRange(key);
    const evAll = own.events ? (own.events.upcoming || []).concat(own.events.past || []) : [];
    const evQ = evAll.filter((e) => e.startsAt >= qs0 && e.startsAt < qe0);
    const evHtml = !own.events ? '<p class="muted small">Загружаем…</p>' : evQ.length ? `<p class="small">В квартале: <b>${evQ.length}</b> ${plural(evQ.length, 'мероприятие', 'мероприятия', 'мероприятий')}, записей — <b>${evQ.reduce((s, e) => s + e.registered, 0)}</b>.</p>
      <ul class="owner-list">${evQ.sort((a, b) => a.startsAt - b.startsAt).slice(0, 6).map((e) => `<li><span>${esc(e.title)}<small class="muted"> · ${formatDate(e.startsAt)}</small></span><b>${e.registered}${e.capacity ? ' / ' + e.capacity : ''}</b></li>`).join('')}</ul>`
      : '<p class="muted small">В этом квартале мероприятий нет.</p>';

    // Лидеры обучения
    const topHtmlOwn = own.top && own.top.top && own.top.top.length ? `<ol class="owner-list">${own.top.top.slice(0, 5).map((x) => `<li><span>${esc(x.name)}<small class="muted"> · ${esc(x.branch || '')}</small></span><b>${x.points} ${plural(x.points, 'балл', 'балла', 'баллов')}</b></li>`).join('')}</ol>` : '<p class="muted small">Рейтинг появится, когда сотрудники начнут сдавать тесты.</p>';

    body.innerHTML = `
      <div class="filters no-print" role="group" aria-label="Квартал">
        <select id="own-q" aria-label="Квартал">${quarterList().map((k, i) => `<option value="${k}" ${k === key ? 'selected' : ''}>${quarterLabel(k)}${i === 0 ? ' (текущий)' : ''}</option>`).join('')}</select>
        <button type="button" class="btn btn--ghost btn--sm" data-own-csv>Скачать итоги по аптекам (Excel)</button>
        <button type="button" class="btn btn--ghost btn--sm" data-own-print>Печать / PDF</button>
      </div>
      <h2 class="owner-h">${quarterLabel(key)}${current ? ' — данные на сегодня' : ''}</h2>
      <div class="owner-kpis">
        <div class="owner-kpi"><b>${S.n}</b><span>сотрудников в обучении</span><small class="muted">${byRole('user')} фарм. · ${byRole('head')} завед. · ${byRole('consultant')} конс. сейчас</small></div>
        <div class="owner-kpi"><b>${S.certs}</b><span>сертификатов за квартал</span>${delta(S.certs, P.certs)}</div>
        <div class="owner-kpi"><b>${S.learnedPct}%</b><span>учились в квартале</span><small class="muted">${S.learned} из ${S.n} сдали хотя бы один тест</small>${delta(S.learnedPct, P.learnedPct, ' п.п.')}</div>
        <div class="owner-kpi"><b>${S.coverPct}%</b><span>программы пройдено</span><small class="muted">средняя доля сданных тестов на конец квартала</small>${delta(S.coverPct, P.coverPct, ' п.п.')}</div>
        <div class="owner-kpi"><b>${S.allDonePct}%</b><span>сдали все тесты</span><small class="muted">${S.allDone} из ${S.n} сотрудников</small></div>
        <div class="owner-kpi"><b>${active30}</b><span>заходили за 30 дней</span><small class="muted">из ${staffNow.length} сотрудников сейчас · <a href="#/visits">журнал посещений</a></small></div>
      </div>

      <section class="panel owner-sec">
        <h2>Динамика: сертификаты по кварталам</h2>
        <div class="owner-bars">${trend.map((t) => `<div class="owner-bar${t.k === key ? ' is-on' : ''}"><b>${t.s.certs}</b><i style="height:${Math.round((t.s.certs / maxC) * 100)}%"></i><span>${QNAMES[Number(t.k.split('-')[1])]} кв. ${t.k.split('-')[0].slice(2)}</span></div>`).join('')}</div>
      </section>

      <section class="panel owner-sec">
        <h2>Аптеки за квартал</h2>
        <p class="small muted">Отсортировано по доле пройденной программы. Зелёным — три лучшие аптеки, красным — три, которым нужно внимание.</p>
        <div class="table-wrap"><table class="table owner-table">
          <thead><tr><th>Аптека</th><th>Сотр.</th><th>Программа пройдена</th><th>Сертификатов за квартал</th><th>Учились</th><th>Сдали всё</th><th>Не сдано тестов</th></tr></thead>
          <tbody>${pharms.map((p, i) => `<tr class="${pharms.length > 6 && i < 3 ? 'own-top' : pharms.length > 6 && i >= pharms.length - 3 ? 'own-low' : ''}"><td><b>${esc(p.name)}</b></td><td class="t-num">${p.s.n}</td><td>${progressBar(p.s.coverPct)}<small>${p.s.coverPct}%</small></td><td class="t-num">${p.s.certs}</td><td class="t-num">${p.s.learnedPct}%</td><td class="t-num">${p.s.allDonePct}%</td><td class="t-num">${p.s.missing}</td></tr>`).join('') || '<tr><td colspan="7" class="muted">Нет данных за этот квартал.</td></tr>'}</tbody>
        </table></div>
      </section>

      <div class="owner-grid">
        <section class="panel owner-sec"><h2>Сильные темы</h2><p class="small muted">Курсы, которые сдало больше всего сотрудников.</p>
          <ol class="owner-list">${strong.map((x) => `<li><span>${esc(x.c.title)}</span><b class="pct-ok">${x.pct}%</b></li>`).join('')}</ol></section>
        <section class="panel owner-sec"><h2>Темы, где пробелы</h2><p class="small muted">Курсы, которые сдало меньше всего сотрудников — кандидаты для тренингов.</p>
          <ol class="owner-list">${weak.map((x) => `<li><span>${esc(x.c.title)}</span><b class="pct-low">${x.pct}%</b></li>`).join('')}</ol></section>
        <section class="panel owner-sec"><h2>Направления</h2><ul class="owner-list">
          <li><span>Заведующие: курсы для заведующих</span><b>${tHeads.of ? Math.round((tHeads.ok / tHeads.of) * 100) + '%' : '—'}</b></li>
          <li><span>Консультанты: курсы для консультантов</span><b>${tCons.of ? Math.round((tCons.ok / tCons.of) * 100) + '%' : '—'}</b></li>
          <li><span>Стажировка новых фармацевтов: сдали курс</span><b>${newbPassed}</b></li></ul>
          <p class="small muted">Доля сданных курсов своего направления на конец квартала.</p></section>
        <section class="panel owner-sec"><h2>Лидеры обучения</h2>${topHtmlOwn}<p class="small"><a href="#/sales">Все рейтинги</a></p></section>
        <section class="panel owner-sec"><h2>Продажи: лучшие аптеки</h2>${salesHtml}</section>
        <section class="panel owner-sec"><h2>Мероприятия</h2>${evHtml}</section>
      </div>
      <p class="small muted no-print" style="margin:18px 0 48px">Подробно по каждому сотруднику, отчёт о несданных тестах и Excel — в <a href="#/admin">кабинете руководителя</a>.</p>`;
  }
  document.addEventListener('change', (e) => {
    if (e.target.id === 'own-q') { own.qtr = e.target.value; renderOwner(); }
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-own-print]')) { window.print(); return; }
    if (e.target.closest('[data-own-csv]')) {
      const key = own.qtr;
      const ph = {};
      qtrStaff(key).forEach((r) => { (ph[r.pharm] = ph[r.pharm] || []).push(r); });
      const rows = Object.entries(ph).map(([name, rs]) => { const s = qtrSummary(rs); return [name, quarterLabel(key), s.n, s.coverPct + '%', s.certs, s.learnedPct + '%', s.allDonePct + '%', s.missing]; })
        .sort((a, b) => a[0].localeCompare(b[0], 'ru', { numeric: true }));
      const all = qtrSummary(qtrStaff(key));
      rows.push(['Вся сеть', quarterLabel(key), all.n, all.coverPct + '%', all.certs, all.learnedPct + '%', all.allDonePct + '%', all.missing]);
      downloadCsv(`viva-academy-obzor-${key}.csv`, [['Аптека', 'Квартал', 'Сотрудников', 'Программа пройдена', 'Сертификатов за квартал', 'Учились в квартале', 'Сдали все тесты', 'Не сдано тестов']].concat(rows));
    }
  });

  /* ───────────── Раздел «Для консультантов»: стажировка, курсы, самопроверка, документы ───────────── */
  const CONS_DAYS = [
    ['День 1. Адаптация в «Вивафарм»', 'Структура подразделения, обязанности, распорядок, охрана труда и пожарная безопасность, санитарные требования, материальная ответственность, стандарты обслуживания, проекты, акции, бонусные товары, планы продаж, показатели консультанта, расположение категорий.', 'Устный опрос и ориентация по подразделению'],
    ['День 2. Космецевтика и диагностика потребности', 'Типы и состояния кожи: обезвоженность, чувствительность, акне, возрастные изменения, пигментация; этапы ухода; активные компоненты.', 'Не менее 7 ситуаций: потребность → вопросы → тип/состояние → этапы ухода'],
    ['День 3. Бренды — часть I', 'Обязательные бренды: позиционирование, линейки, цвета, назначение, активы, ключевые продукты, преимущества, ценовой сегмент. Матрица изучения бренда.', 'Матрица бренда'],
    ['День 4. Бренды — часть II', 'Ключевые продукты, сравнение линеек, подбор по потребности, аналоги, различия брендов, варианты разной стоимости.', 'Не менее 10 запросов — найти продукт на полке'],
    ['День 5. Бренды — часть III. Комплексный подбор', 'Уход для сухой, жирной, комбинированной, чувствительной, обезвоженной, проблемной, возрастной кожи и кожи с пигментацией: минимальный и оптимальный комплекс, альтернативный бренд.', 'Паспорт знаний и практическая проверка'],
    ['День 6. Дополнительный ассортимент', 'Волосы (выпадение, перхоть, жирность, сухость, повреждение), полость рта (Biorepair, PresiDENT, Revyline, щётки, ершики, нити, ирригаторы), детский ассортимент.', 'Промежуточный контроль'],
    ['День 7. Ортопедия, трикотаж, медтехника, реабилитация', 'Крейт и другие бренды, бандажи, ортезы, снятие мерок, компрессионный трикотаж, тонометры, глюкометры, небулайзеры, ходунки, трости, костыли, противопролежневые матрасы, гарантийные документы.', 'Обязательная практическая демонстрация'],
    ['День 8. Техника продаж', 'Контакт → потребность → вопросы → подбор → презентация → аргументация → комплекс → возражение → завершение продажи.', 'Не менее 10 ролевых кейсов, чек-лист техники продаж'],
    ['День 9. Приёмочный контроль, выкладка и 1С', 'Приём товара, упаковка, маркировка, сроки, хранение, выкладка, планограммы, ротация, FEFO, ценники; поиск товара, наличие, сроки и неликвиды в 1С, отчёты.', 'Практическая проверка'],
    ['День 10. Кассовая дисциплина', 'Касса, чек, наличный и безналичный расчёт, POS-терминал, мобильный платёж, остаток кассы, Z-отчёт, кассовая книга, инкассация, средний чек.', 'Чек-лист кассовых навыков'],
    ['День 11. Самостоятельная работа', 'Контакт, выявление потребности, вопросы, ассортимент, бренды.', 'Лист оценки самостоятельной работы'],
    ['День 12. Самостоятельная работа', 'Подбор, аргументация, комплекс, дополнительное предложение, аналоги, работа с возражениями.', 'Лист оценки самостоятельной работы'],
    ['День 13. Самостоятельная работа', 'Полный цикл: покупатель → консультация → продажа → касса.', 'Лист оценки самостоятельной работы'],
    ['День 14. Итоговая аттестация', 'Итоговый тест, практические кейсы, работа с полкой, реальная консультация, проверка операционных навыков.', 'Итоговый оценочный лист, заключение наставника, решение о допуске']
  ];
  // Программа без опыта в beauty-продажах — 22 рабочих дня (Приложение № 1)
  const CONS_DAYS22 = [
    ["День 1. Знакомство с компанией и рабочим местом", "Структура подразделения, коллектив, обязанности консультанта, распорядок, охрана труда и техника безопасности, пожарная безопасность, требования СЭС, материальная ответственность, стандарты обслуживания, проекты, акции, бонусные товары, планы продаж, показатели. Экскурсия: показать товарные группы и назначение зон.", "Устный опрос: зачёт / требуется повторение"],
    ["День 2. Космецевтика: типы и состояния кожи", "Строение и функции кожи, отличие типа от состояния; нормальная, сухая, жирная, комбинированная, чувствительная, обезвоженная, проблемная, возрастная кожа, пигментация. Обязательные вопросы: что беспокоит, стянутость, блеск и где, шелушение, покраснение, высыпания, текущий уход, ожидаемый результат.", "Не менее 10 ситуаций по определению типа и состояния кожи"],
    ["День 3. Этапы ухода и активные компоненты", "Очищение → тонизация при необходимости → активный уход → крем → SPF. Активы: гиалуроновая кислота, ниацинамид, витамин C, ретиноиды, AHA, BHA, PHA, керамиды, пептиды, пантенол, сквалан, мочевина, цинк, антиоксиданты — что делает, кому, в каких продуктах, как применять, ограничения.", "Схемы ухода для 7 типов и состояний кожи"],
    ["День 4. Бренды I — бренд и линейки", "По каждому бренду: название, страна/концепция, позиционирование, преимущества, линейки и их цвета, назначение, тип/состояние кожи, ключевые активы, основные продукты.", "Продукт в руке: бренд → линейка → назначение → кому → актив → место в схеме"],
    ["День 5. Бренды II — продукты и характеристики", "Ключевые продукты: назначение, тип и состояние кожи, текстура, активы, применение, место в схеме, преимущества, сочетания, альтернатива.", "«Возьми товар с полки»: 2–3 варианта разных брендов с объяснением различий"],
    ["День 6. Бренды III — сравнение брендов и аналоги", "Подбор из 2–3 брендов под сухость, акне, чувствительность, обезвоженность, пигментацию, возрастные изменения. Сравнение не «этот лучше», а по составу, текстуре, активам, свойствам и цене. Ситуации: нет бренда или продукта, дорого, нужен бюджетный вариант, другой бренд, не знает, что выбрать.", "Ролевые ситуации"],
    ["День 7. Бренды IV — комплексный подбор ухода", "Потребность → очищение → активный этап → основной уход → SPF → дополнительный продукт. Полный уход для 10 ситуаций, включая первые возрастные изменения и ограниченный бюджет: оптимальный, минимальный и альтернативный комплекс.", "Рабочее тестирование № 1: теория + работа с полкой"],
    ["День 8. Уход за волосами", "Типы кожи головы и волос, сухость, жирность, чувствительность, повреждение, окрашенные волосы, перхоть, выпадение, активы; шампуни, бальзамы, маски, сыворотки, ампулы, лосьоны, термозащита.", "Не менее 7 ситуаций: проблема → потребность → продукт → допуход → альтернатива"],
    ["День 9. Полость рта и детский ассортимент", "Biorepair, PresiDENT, Revyline и другие: пасты, щётки, электрические и монопучковые щётки, ершики, нити, ирригаторы, ополаскиватели, комплексный уход. Детская гигиена, косметика, кормление, аксессуары, материалы, безопасность, возрастная маркировка.", "Устный опрос и работа с полкой"],
    ["День 10. Ортопедия и компрессионный трикотаж", "Крейт и другие: бандажи, ортезы, наколенники, голеностопы, пояса, корректоры, послеоперационные изделия. Трикотаж: виды, классы компрессии, размеры, снятие мерок, подбор, надевание, уход.", "Самостоятельно снять мерки и подобрать размер по таблице производителя"],
    ["День 11. Медтехника и средства реабилитации", "Тонометры, глюкометры, небулайзеры, ирригаторы, электрические щётки, противопролежневые матрасы, ходунки, костыли, трости: принцип работы, функции, комплектация, подбор в рамках компетенции, эксплуатация, гарантийный талон.", "Рабочее тестирование № 2 по дополнительному ассортименту"],
    ["День 12. Техника продаж", "Контакт → потребность → открытые и закрытые вопросы → уточнение → подбор → презентация → комплекс → допредложение → возражение → завершение. Консультант начинает с потребности, а не с товара.", "Не менее 10 ролевых кейсов"],
    ["День 13. Приёмочный контроль и выкладка", "Приём товара: количество, упаковка, маркировка, серия, сроки, условия хранения; товарное соседство, планограммы, ценники, рекламные материалы, ротация, санитарное состояние оборудования.", "Практическая отработка"],
    ["День 14. Работа в 1С", "Поиск товара, наличие, информация, сроки годности, неликвиды, отчёты по должности.", "Практический зачёт по заданиям"],
    ["День 15. Касса — часть I", "Кассовый аппарат, формирование чека, наличные, банковская карта, терминал, мобильный платёж, правильный расчёт, обязательная выдача чека.", "Практика на кассе"],
    ["День 16. Касса — часть II", "Остаток денег в кассе, Z-отчёт, кассовая книга, инкассация, средний чек (сумма продаж / число чеков), действия при кассовых ошибках в пределах полномочий.", "Практический зачёт по кассе"],
    ["День 17. Самостоятельная работа: выявление потребности", "Приветствие, контакт, открытые и закрытые вопросы, уточнение запроса, умение слушать.", "Оценка наставника"],
    ["День 18. Самостоятельная работа: ассортимент и подбор", "Скорость ориентации, знание брендов и линеек, подбор продукта и аналогов, аргументация.", "Оценка наставника"],
    ["День 19. Самостоятельная работа: комплексная продажа", "Комплекс, дополнительное предложение, логичность, средний чек; beauty: тип/состояние кожи → потребность → комплекс → альтернатива.", "Оценка наставника"],
    ["День 20. Самостоятельная работа: возражения", "«Дорого», «мне нужен только крем», «пользуюсь другим брендом», «что-нибудь подешевле», «я подумаю», «ничего дополнительного не нужно», «не знаю, что подойдёт».", "Оценка наставника"],
    ["День 21. Полная самостоятельная работа", "Покупатель от приветствия до завершения продажи максимально самостоятельно.", "Наставник заполняет чек-лист"],
    ["День 22. Контрольная смена и итоговая аттестация", "Теоретический тест по всей программе; экзамен «Работа с полкой» — минимум 5 запросов: потребность → продукт → объяснение → альтернатива → комплекс; реальная работа с покупателями, включая кассу.", "Итоговое решение о допуске"]
  ];
  const CONS_PLANS = { 22: CONS_DAYS22, 14: CONS_DAYS };
  const consPlan = () => (consLoad('program', 22) === 14 ? 14 : 22);
  const CONS_ENTRY = [
    ['Типы кожи', 'cons_skin'], ['Состояния кожи', 'cons_skin'], ['Этапы ухода', 'cons_skin'], ['Активные компоненты', 'cons_skin'],
    ['Косметические бренды', 'cons_brand'], ['Подбор косметического ухода', 'cons_brand'], ['Волосы и кожа головы', 'cons_assortment'],
    ['Полость рта', 'cons_assortment'], ['Детский ассортимент', 'cons_assortment'], ['Ортопедия', 'cons_assortment'],
    ['Компрессионный трикотаж', 'cons_assortment'], ['Медицинская техника', 'cons_assortment'], ['Реабилитация', 'cons_assortment'],
    ['Выявление потребности', 'cons_sales'], ['Техника продаж', 'cons_sales'], ['Комплексная продажа', 'cons_sales'],
    ['Работа с возражениями', 'cons_sales'], ['Кассовые операции', 'cons_operations'], ['Работа в 1С', 'cons_operations'], ['Приёмка и выкладка', 'cons_operations']
  ];
  const CONS_DOCS = [
    ['reglament-stazhirovki-konsultanta.pdf', 'Регламент организации и прохождения стажировки консультантов', 'Порядок стажировки, этапы, документы, аттестация, критерии допуска'],
    ['programma-stazhirovki-22-dnya.pdf', 'Программа стажировки консультанта без опыта в beauty-продажах — 22 рабочих дня', 'Приложение № 1: план по дням'],
    ['programma-stazhirovki-14-dney.pdf', 'Программа стажировки консультанта с опытом — 14 рабочих дней', 'Приложение № 2: план по дням'],
    ['list-vhodnogo-testirovaniya.pdf', 'Лист входного тестирования', 'Приложение № 5: 20 блоков по 0–3 балла'],
    ['matrica-izucheniya-brenda.pdf', 'Матрица изучения косметического бренда', 'Приложение № 3: заполняется по каждому бренду'],
    ['pasport-znaniy-konsultanta.pdf', 'Паспорт знаний консультанта по косметическим брендам', 'Приложение № 4: уровни, карта компетенций, проверки'],
    ['promezhutochnye-testy-po-assortimentu.pdf', 'Промежуточные тесты по ассортименту', 'Приложение № 7: космецевтика и дополнительный ассортимент, практическая часть'],
    ['chek-list-tehniki-prodazh.pdf', 'Чек-лист оценки техники продаж', 'Приложение № 8: 25 пунктов по 0–2, максимум 50'],
    ['chek-list-kassovyh-navykov.pdf', 'Чек-лист кассовых навыков', 'Приложение № 9: 15 пунктов по 0–2, критические навыки'],
    ['list-ocenki-1s.pdf', 'Лист оценки навыков работы в 1С', 'Приложение № 10: пункты оценки и 5 практических задач'],
    ['list-ocenki-samostoyatelnoy-raboty.pdf', 'Лист оценки самостоятельной работы стажёра', 'Приложение № 11: 35 пунктов по 0–3, максимум 105, критические ошибки']
  ];
  // Приложение № 7: промежуточные тесты по ассортименту — [вопрос, варианты, индекс верного]
  const CONS_TESTS = [
    ['Тест № 1. Космецевтика', [
      ['Что необходимо выяснить до подбора косметического средства?', ['Только возраст покупателя', 'Тип/состояние кожи, потребность и текущий уход', 'Только желаемую стоимость', 'Какой бренд покупатель видел в рекламе'], 1],
      ['Какое утверждение наиболее правильное?', ['Тип и состояние кожи — одно и то же', 'Тип кожи может меняться ежедневно', 'Состояние кожи может изменяться под влиянием различных факторов', 'Обезвоженность бывает только при сухой коже'], 2],
      ['Покупатель говорит: «У меня жирная кожа, но после умывания её стягивает». Что должен сделать консультант?', ['Сразу предложить средство для сухой кожи', 'Уточнить используемое очищение, наличие обезвоженности и другие симптомы', 'Предложить спиртовой лосьон', 'Сказать, что жирная кожа не может испытывать стянутость'], 1],
      ['Какой этап ухода особенно важен при использовании средств против пигментации?', ['Только тоник', 'SPF', 'Маска', 'Скраб'], 1],
      ['Покупатель просит «что-нибудь с кислотами». Первый шаг консультанта:', ['Выбрать средство с максимальной концентрацией', 'Выяснить потребность, текущий уход и опыт использования активов', 'Предложить самый дорогой продукт', 'Предложить одновременно несколько кислотных средств'], 1],
      ['Какой актив часто используется для поддержки кожного барьера?', ['Керамиды', 'Отдушка', 'Краситель', 'Спирт как универсальный актив'], 0],
      ['Покупатель впервые хочет использовать ретиноид. Правильная тактика:', ['Чем чаще, тем лучше', 'Уточнить текущий уход и объяснить особенности постепенного введения согласно инструкции конкретного продукта', 'Одновременно предложить несколько интенсивных активов', 'Сказать, что правила применения значения не имеют'], 1],
      ['Что является примером комплексного подбора?', ['Предложить три одинаковых крема', 'Подобрать взаимодополняющие этапы ухода под выявленную потребность', 'Продать максимальное количество товаров', 'Предложить только акционный ассортимент'], 1],
      ['Что делать, если нужного продукта нет?', ['Закончить консультацию', 'Предложить любой продукт той же стоимости', 'Определить ключевую потребность и предложить обоснованную альтернативу', 'Сказать, что аналогов не бывает'], 2],
      ['Консультант не уверен, подходит ли продукт конкретному покупателю. Правильное действие:', ['Уверенно рекомендовать в любом случае', 'Проверить информацию и при необходимости обратиться к более компетентному сотруднику', 'Придумать свойства продукта', 'Ориентироваться только на цену'], 1]
    ], 'Практическая часть (оценивает наставник, до 30 баллов): 5 запросов — задать вопросы, определить потребность, найти продукт, объяснить выбор, подобрать комплекс, предложить альтернативу другого бренда.'],
    ['Тест № 2. Дополнительный ассортимент', [
      ['Покупатель жалуется на быстрое загрязнение кожи головы. Первый шаг:', ['Предложить самый сильный шампунь', 'Уточнить частоту мытья, симптомы, используемые средства и особенности кожи головы', 'Предложить маску для длины', 'Сразу рекомендовать средство против выпадения'], 1],
      ['При выборе ухода при перхоти важно уточнить:', ['Только длину волос', 'Наличие зуда, выраженность и длительность проблемы', 'Только цвет волос', 'Только стоимость шампуня'], 1],
      ['Для чего используются межзубные ершики?', ['Для очистки межзубных промежутков соответствующего размера', 'Вместо зубной пасты', 'Для чистки языка', 'Для отбеливания'], 0],
      ['При продаже ирригатора консультант должен:', ['Только назвать цену', 'Объяснить комплектацию, режимы, насадки и базовые правила эксплуатации', 'Гарантировать лечение заболеваний', 'Не открывать инструкцию'], 1],
      ['При подборе детского товара особенно важно учитывать:', ['Только цвет упаковки', 'Возраст, назначение, маркировку и требования к безопасному использованию', 'Только бренд', 'Только цену'], 1],
      ['При подборе компрессионного изделия размер определяется:', ['На глаз', 'По необходимым измерениям и таблице конкретного производителя', 'Только по размеру обуви', 'Только по росту'], 1],
      ['Перед продажей тонометра консультант должен уметь:', ['Только включить прибор', 'Объяснить основные характеристики, комплектацию и правила корректного использования', 'Интерпретировать диагноз покупателя', 'Назначить лечение по результату измерения'], 1],
      ['При продаже медицинской техники необходимо:', ['Проверить комплектацию и выполнить предусмотренные компанией процедуры оформления', 'Просто передать коробку', 'Удалить инструкцию', 'Не объяснять правила эксплуатации'], 0],
      ['Высота трости должна:', ['Подбираться с учётом пользователя и правил регулировки конкретного изделия', 'Быть одинаковой для всех', 'Определяться только возрастом', 'Определяться по стоимости'], 0],
      ['Если консультант не компетентен в медицинском вопросе покупателя:', ['Должен предположить диагноз', 'Должен действовать в пределах своей компетенции и передать вопрос фармацевту/соответствующему специалисту', 'Назначить лекарственный препарат', 'Убедить покупателя, что консультация специалиста не нужна'], 1]
    ], 'Практическая часть оценивается наставником отдельно.']
  ];
  const CONS_TEST_LEVELS = [[9, 'высокий результат'], [8, 'зачёт'], [6, 'требуется доработка'], [0, 'повторное обучение']];
  // Приложения № 8–11: чек-листы наставника
  const CONS_CHECKS = [
    { id: 'sales', title: 'Техника продаж', app: 'Приложение № 8', scale: ['не выполняет', 'с подсказкой / с ошибками', 'самостоятельно и правильно'],
      blocks: [
        ['Установление контакта', ['Приветствует покупателя', 'Проявляет готовность помочь', 'Не оказывает давления']],
        ['Выявление потребности', ['Использует открытые вопросы', 'Использует уточняющие вопросы', 'Не начинает подбор до понимания потребности', 'Уточняет текущий уход/опыт использования при необходимости', 'Уточняет желаемый результат']],
        ['Подбор', ['Предлагает товар, соответствующий потребности', 'Знает характеристики', 'Объясняет назначение понятным языком', 'Аргументирует выбор', 'Предлагает альтернативу при необходимости']],
        ['Комплекс', ['Видит возможность комплексного предложения', 'Дополнительный товар логичен', 'Объясняет необходимость дополнительного продукта', 'Учитывает бюджет', 'Не превращает комплексную продажу в навязывание']],
        ['Возражения', ['Выслушивает покупателя', 'Уточняет причину возражения', 'Не спорит', 'Предлагает решение/альтернативу']],
        ['Завершение', ['Проверяет, решён ли запрос', 'Корректно завершает консультацию', 'Сохраняет доброжелательность независимо от суммы покупки']]],
      levels: [[45, 'навык сформирован'], [38, 'допуск с точечной доработкой'], [30, 'требуется дополнительная практика'], [0, 'навык не сформирован']] },
    { id: 'cash', title: 'Кассовые навыки', app: 'Приложение № 9', scale: ['не умеет', 'с помощью', 'самостоятельно'],
      blocks: [['Касса', ['Подготавливает рабочее место', 'Работает с кассовым аппаратом', 'Корректно формирует чек', 'Проводит наличный расчёт', 'Правильно выдаёт сдачу', 'Проводит безналичный расчёт', 'Работает с терминалом', 'Выполняет мобильный платёж по установленной процедуре', 'Соблюдает правила выдачи чека', 'Проверяет остаток денежных средств', 'Формирует Z-отчёт', 'Заполняет кассовую книгу в пределах должностных обязанностей', 'Знает порядок инкассации', 'Рассчитывает средний чек', 'Знает порядок действий при кассовой ошибке в пределах своих полномочий']]],
      critical: [2, 3, 5],
      criticalNote: 'Не готов к самостоятельной работе с кассой, если не умеет сам провести корректный расчёт, сформировать чек, работать с наличной и безналичной оплатой и соблюдать порядок кассовых операций.' },
    { id: 'onec', title: 'Работа в 1С', app: 'Приложение № 10', scale: ['не выполняет', 'с помощью', 'самостоятельно'],
      blocks: [['1С', ['Вход в предусмотренный должностью рабочий раздел', 'Поиск товара', 'Поиск товара по наименованию', 'Просмотр наличия', 'Просмотр необходимой информации по товару', 'Ориентация по подразделениям/остаткам в пределах доступа', 'Формирование отчёта консультанта по срокам годности', 'Поиск позиций, требующих контроля по срокам', 'Работа с отчётом по неликвидным товарам в пределах обязанностей', 'Правильно понимает информацию из отчёта', 'При ошибке обращается к ответственному сотруднику']]],
      note: 'Плюс практическое задание: не менее 5 задач прямо в программе — «самостоятельно / с помощью / не выполнено».' },
    { id: 'self', title: 'Самостоятельная работа', app: 'Приложение № 11', scale: ['не выполняет', 'только с помощью', 'с небольшой подсказкой', 'самостоятельно'],
      blocks: [
        ['Работа с покупателем', ['Устанавливает контакт', 'Выявляет потребность', 'Задаёт открытые вопросы', 'Задаёт уточняющие вопросы', 'Слушает покупателя']],
        ['Знание ассортимента', ['Ориентируется в товарных группах', 'Быстро находит товар', 'Знает ключевые характеристики', 'Знает основные косметические бренды', 'Ориентируется в линейках', 'Знает активные компоненты на требуемом уровне']],
        ['Подбор', ['Правильно определяет потребность', 'Предлагает подходящий продукт', 'Объясняет выбор', 'Предлагает несколько вариантов при необходимости', 'Предлагает альтернативу при отсутствии товара']],
        ['Комплексная продажа', ['Формирует логичный комплекс', 'Предлагает дополнительный ассортимент', 'Объясняет пользу дополнительного продукта', 'Учитывает бюджет', 'Не навязывает ненужный товар']],
        ['Возражения', ['Спокойно реагирует на возражение', 'Выясняет причину', 'Аргументирует', 'Предлагает альтернативу']],
        ['Операционная работа', ['Соблюдает стандарты выкладки', 'Контролирует ценники', 'Следит за порядком рабочей зоны', 'Пользуется 1С в пределах должностных обязанностей', 'Выполняет кассовые операции']],
        ['Личная самостоятельность', ['Не ожидает постоянных подсказок', 'Проверяет информацию, если сомневается', 'Соблюдает границы компетенции консультанта', 'При необходимости обращается к фармацевту/наставнику', 'Принимает обратную связь и исправляет ошибки']]],
      levels: [[95, 'готов к самостоятельной работе'], [84, 'готов, есть отдельные зоны развития'], [70, 'требуется дополнительная практика'], [0, 'самостоятельная работа пока не рекомендована']],
      note: 'Критические ошибки фиксируются отдельно от баллов: серьёзная кассовая ошибка, нарушение правил работы, заведомо недостоверная информация о товаре, выход за пределы компетенции консультанта, рекомендация рецептурного препарата вместо передачи запроса фармацевту, нарушение стандартов общения.' }
  ];
  CONS_CHECKS.forEach((c) => { c.items = []; c.blocks.forEach(([, its]) => its.forEach((t) => c.items.push(t))); c.max = c.items.length * (c.scale.length - 1); });

  function consTestsHtml() {
    const L = ['А', 'Б', 'В', 'Г'];
    return CONS_TESTS.map(([title, qs, practice], t) => `<div class="cons-test" data-cons-test-box="${t}"><h3>${esc(title)}</h3>
      <ol class="cons-test__list">${qs.map(([q, opts], i) => `<li><p><b>${esc(q)}</b></p><div class="cons-test__opts" role="radiogroup" aria-label="${esc(q)}">${opts.map((o, k) => `<button type="button" class="cons-test__opt" data-cons-test="${t}" data-q="${i}" data-o="${k}" aria-pressed="false"><b>${L[k]}.</b> ${esc(o)}</button>`).join('')}</div></li>`).join('')}</ol>
      <div class="cons-entry__result" data-cons-test-result="${t}" aria-live="polite"></div>
      <p class="small muted">${esc(practice)}</p></div>`).join('');
  }
  function consChecksHtml() {
    return `<div class="filters" role="group" aria-label="Чек-лист">${CONS_CHECKS.map((c) => `<button type="button" class="chip" data-cons-check-tab="${c.id}">${esc(c.title)}</button>`).join('')}</div>
      ${CONS_CHECKS.map((c) => { let n = 0; return `<div class="cons-check" data-cons-check-box="${c.id}" hidden>
        <p class="small"><b>${esc(c.app)}.</b> Шкала: ${c.scale.map((s, v) => `<b>${v}</b> — ${esc(s)}`).join(', ')}. Максимум — ${c.max} ${plural(c.max, 'балл', 'балла', 'баллов')}.</p>
        ${c.blocks.map(([bt, its]) => `${c.blocks.length > 1 ? `<h3 class="newb-block">${esc(bt)}</h3>` : ''}<div class="cons-entry">${its.map((t) => { const i = n++; return `<div class="cons-entry__row"><span>${i + 1}. ${esc(t)}${(c.critical || []).includes(i) ? ' <small class="pct-low">критический</small>' : ''}</span><span class="cons-entry__btns" role="radiogroup" aria-label="${esc(t)}">${c.scale.map((_, v) => `<button type="button" class="chip" data-cons-check="${c.id}" data-i="${i}" data-v="${v}" aria-pressed="false">${v}</button>`).join('')}</span></div>`; }).join('')}</div>`).join('')}
        <div class="cons-entry__result" data-cons-check-result="${c.id}" aria-live="polite"></div>
        ${c.criticalNote ? `<p class="small">${esc(c.criticalNote)}</p>` : ''}${c.note ? `<p class="small muted">${esc(c.note)}</p>` : ''}
      </div>`; }).join('')}`;
  }
  function renderConsTests() {
    CONS_TESTS.forEach(([, qs], t) => {
      const ans = consLoad('test' + t, {});
      document.querySelectorAll(`[data-cons-test="${t}"]`).forEach((b) => {
        const q = Number(b.dataset.q), o = Number(b.dataset.o), a = ans[q];
        b.setAttribute('aria-pressed', String(a === o));
        b.classList.toggle('is-right', a !== undefined && o === qs[q][2]);
        b.classList.toggle('is-wrong', a === o && o !== qs[q][2]);
        b.disabled = a !== undefined;
      });
      const box = document.querySelector(`[data-cons-test-result="${t}"]`);
      if (!box) return;
      const n = Object.keys(ans).length;
      const right = Object.entries(ans).filter(([q, o]) => qs[q][2] === o).length;
      box.innerHTML = n ? `<p><b>${right} из ${qs.length}</b>${n < qs.length ? ` <span class="muted small">(отвечено ${n} из ${qs.length})</span>` : ` — ${CONS_TEST_LEVELS.find(([m]) => right >= m)[1]}`}.</p><button type="button" class="btn btn--ghost btn--sm" data-cons-test-reset="${t}">Пройти заново</button>` : '';
    });
  }
  function renderConsChecks() {
    const tab = consLoad('checkTab', 'sales');
    document.querySelectorAll('[data-cons-check-tab]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.consCheckTab === tab)));
    CONS_CHECKS.forEach((c) => {
      const box = document.querySelector(`[data-cons-check-box="${c.id}"]`);
      if (!box) return;
      box.hidden = c.id !== tab;
      const vals = consLoad('check-' + c.id, {});
      box.querySelectorAll('[data-cons-check]').forEach((b) => b.setAttribute('aria-pressed', String(vals[b.dataset.i] === Number(b.dataset.v))));
      const res = box.querySelector('[data-cons-check-result]');
      const n = Object.keys(vals).length;
      if (!n) { res.innerHTML = ''; return; }
      const sum = Object.values(vals).reduce((a, b) => a + b, 0);
      const top = c.scale.length - 1;
      const verdict = c.levels ? (n === c.items.length ? c.levels.find(([m]) => sum >= m)[1] : '') : '';
      const critFail = (c.critical || []).filter((i) => vals[i] !== undefined && vals[i] < top);
      const weak = c.items.filter((_, i) => vals[i] !== undefined && vals[i] < top - (top > 2 ? 1 : 0));
      res.innerHTML = `<p><b>${sum} из ${c.max}</b>${n < c.items.length ? ` <span class="muted small">(оценено ${n} из ${c.items.length})</span>` : ''}${verdict ? ` — ${verdict}` : ''}.</p>
        ${critFail.length ? `<p class="small pct-low">Критические навыки ещё не самостоятельно: ${critFail.map((i) => esc(c.items[i])).join(', ')} — к самостоятельной работе с кассой не готов.</p>` : ''}
        ${weak.length ? `<p class="small">Повторить: ${weak.map(esc).join(', ')}.</p>` : ''}
        <button type="button" class="btn btn--ghost btn--sm" data-cons-check-reset="${c.id}">Сбросить</button>`;
    });
  }
  document.addEventListener('click', (e) => {
    const o = e.target.closest('[data-cons-test]');
    if (o) { const t = o.dataset.consTest; const ans = consLoad('test' + t, {}); if (ans[o.dataset.q] === undefined) { ans[o.dataset.q] = Number(o.dataset.o); consSave('test' + t, ans); } renderConsTests(); return; }
    const tr = e.target.closest('[data-cons-test-reset]');
    if (tr) { consSave('test' + tr.dataset.consTestReset, {}); renderConsTests(); return; }
    const tab = e.target.closest('[data-cons-check-tab]');
    if (tab) { consSave('checkTab', tab.dataset.consCheckTab); renderConsChecks(); return; }
    const ch = e.target.closest('[data-cons-check]');
    if (ch) { const k = 'check-' + ch.dataset.consCheck; const vals = consLoad(k, {}); vals[ch.dataset.i] = Number(ch.dataset.v); consSave(k, vals); renderConsChecks(); return; }
    const cr = e.target.closest('[data-cons-check-reset]');
    if (cr) { consSave('check-' + cr.dataset.consCheckReset, {}); renderConsChecks(); }
  });
  const consKey = (k) => `viva-cons-${k}-${user ? user.id : 0}`;
  const consLoad = (k, def) => { try { const v = JSON.parse(localStorage.getItem(consKey(k)) || 'null'); return v || def; } catch (e) { return def; } };
  const consSave = (k, v) => { try { localStorage.setItem(consKey(k), JSON.stringify(v)); } catch (e) { /* без хранилища */ } };
  const ENTRY_LEVELS = [[48, 'хороший исходный уровень'], [36, 'базовый уровень'], [21, 'начальный уровень'], [0, 'низкий уровень']];

  function viewConsultants() {
    const done = CONS_COURSES.filter(isPassed).length;
    const docs = CONS_DOCS.map(([f, t, d]) => `<li><a class="ortho-video ortho-video--doc" href="consultants/${f}?v=${window.APP_VERSION || ''}" target="_blank" rel="noopener"><span class="ortho-video__play" aria-hidden="true">PDF</span><span>${esc(t)}<small>${esc(d)}</small></span></a></li>`).join('');
    return `
      <div class="wrap cons">
        <div class="crumbs"><a href="#/">Главная</a> / Для консультантов</div>
        <div class="section__head"><div><h1 style="margin:0">Для консультантов</h1>
          <p>Всё для стажировки и работы консультанта «Вивафарм» по Регламенту стажировки: план по дням для программ на 22 и 14 рабочих дней, курсы с тестами, самопроверка по листу входного тестирования, промежуточные тесты, чек-листы наставника, уровни Паспорта знаний и бланки.${isConsultant() ? ` Ваши курсы: сдано <b>${done}</b> из ${CONS_COURSES.length}.` : ''}</p></div></div>
        <div class="filters" role="group" aria-label="Разделы">
          <a class="chip" href="#cons-plan" data-cons-jump>План стажировки</a><a class="chip" href="#cons-courses" data-cons-jump>Курсы</a><a class="chip" href="#cons-entry" data-cons-jump>Самопроверка</a><a class="chip" href="#cons-tests" data-cons-jump>Промежуточные тесты</a><a class="chip" href="#cons-checks" data-cons-jump>Чек-листы наставника</a><a class="chip" href="#cons-levels" data-cons-jump>Уровни и оценка</a><a class="chip" href="#cons-docs" data-cons-jump>Документы</a>
        </div>

        <section class="panel cons-sec" id="cons-plan">
          <h2>Стажировка</h2>
          <div class="cons-programs">
            <div><b>22 рабочих дня</b><span>Консультант без опыта в beauty-продажах или с недостаточным уровнем по входному тестированию</span></div>
            <div><b>14 рабочих дней</b><span>Консультант с подтверждённым опытом в beauty-ритейле, косметике, аптечном или смежном ассортименте</span></div>
          </div>
          <p class="small muted">Допуск к самостоятельной работе даёт не число отработанных дней, а подтверждённое на практике освоение программы. Опыт не освобождает от входного тестирования, изучения брендов, проверки навыков и итоговой аттестации.</p>
          <div class="filters" role="group" aria-label="Программа" style="margin-top:14px">
            <button type="button" class="chip" data-cons-program="22">22 дня — без опыта</button><button type="button" class="chip" data-cons-program="14">14 дней — с опытом</button>
          </div>
          <h3 style="margin-top:8px"><span id="cons-days-title"></span> <small class="muted" id="cons-days-count"></small></h3>
          <div id="cons-days-bar"></div>
          <ol class="cons-days" id="cons-days"></ol>
          <p class="small muted">Отметки сохраняются на этом устройстве. Официально прохождение фиксирует наставник в ежедневном листе стажировки.</p>
        </section>

        <section class="cons-sec" id="cons-courses">
          <h2 style="margin:28px 0 12px">Курсы консультанта</h2>
          <div class="grid">${CONS_COURSES.map(courseCard).join('')}</div>
          ${COURSES.some((c) => c.forCons) ? `<h3 style="margin:24px 0 12px">Курсы по брендам — для всех сотрудников</h3>
          <div class="grid">${COURSES.filter((c) => c.forCons).map(courseCard).join('')}</div>` : ''}
        </section>

        <section class="panel cons-sec" id="cons-entry" style="margin-top:28px">
          <h2>Самопроверка по листу входного тестирования</h2>
          <p class="small">Оцените себя по каждому блоку: <b>0</b> — знаний нет, <b>1</b> — начальный, <b>2</b> — базовый, <b>3</b> — уверенный уровень. Сайт посчитает сумму из 60 и подскажет, какие курсы пройти в первую очередь.</p>
          <div class="cons-entry">${CONS_ENTRY.map(([t], i) => `<div class="cons-entry__row"><span>${i + 1}. ${esc(t)}</span><span class="cons-entry__btns" role="radiogroup" aria-label="${esc(t)}">${[0, 1, 2, 3].map((v) => `<button type="button" class="chip" data-cons-entry="${i}" data-v="${v}" aria-pressed="false">${v}</button>`).join('')}</span></div>`).join('')}</div>
          <div class="cons-entry__result" id="cons-entry-result" aria-live="polite"></div>
          <p class="small muted">Это самопроверка для подготовки. Официальное входное тестирование проводит наставник; его результат не освобождает от обязательных этапов стажировки.</p>
        </section>

        <section class="panel cons-sec" id="cons-tests" style="margin-top:18px">
          <h2>Промежуточные тесты по ассортименту</h2>
          <p class="small">Приложение № 7: два теста по 10 вопросов, один правильный ответ. После выбора сайт сразу покажет верный вариант. Оценка: <b>9–10</b> — высокий результат, <b>8</b> — зачёт, <b>6–7</b> — требуется доработка, <b>0–5</b> — повторное обучение.</p>
          ${consTestsHtml()}
        </section>

        <section class="panel cons-sec" id="cons-checks" style="margin-top:18px">
          <h2>Чек-листы наставника</h2>
          <p class="small">Приложения № 8–11: наставник отмечает оценку по каждому пункту на практике — сайт считает сумму и итог. Стажёр может пройти их как самопроверку. Официальная оценка — в бланке (раздел «Документы»).</p>
          ${consChecksHtml()}
        </section>

        <section class="panel cons-sec" id="cons-levels" style="margin-top:18px">
          <h2>Уровни и оценка</h2>
          <div class="cons-levels">
            <div><h3>Уровень по бренду (Паспорт знаний)</h3><ul class="small">
              <li><b>0 — не изучен.</b></li><li><b>1 — ознакомлен:</b> знает назначение и линейки, нужна помощь наставника.</li>
              <li><b>2 — освоен:</b> подбирает по потребности, собирает базовый комплекс, самостоятельно по типовым запросам.</li>
              <li><b>3 — уверенное владение:</b> сравнивает линейки, предлагает альтернативы, работает с возражениями.</li></ul></div>
            <div><h3>Оценка знания бренда — 30 баллов</h3><ul class="small">
              <li><b>27–30</b> — освоен, готов консультировать самостоятельно.</li><li><b>23–26</b> — освоен, нужна точечная доработка.</li>
              <li><b>18–22</b> — повторное обучение.</li><li><b>менее 18</b> — самостоятельная консультация по бренду не допускается.</li></ul>
              <p class="small muted">Карта компетенций по бренду — 25 показателей, максимум 50 баллов.</p></div>
            <div><h3>Общий уровень консультанта</h3><ul class="small">
              <li><b>A — стажёр:</b> работает под контролем наставника.</li><li><b>B — консультант:</b> самостоятельно по освоенным брендам.</li>
              <li><b>C — уверенный консультант:</b> несколько брендов, комплексы, альтернативы, возражения.</li>
              <li><b>D — эксперт beauty:</b> сложные запросы в пределах компетенции, может быть наставником после назначения.</li></ul></div>
            <div><h3>Красные флаги</h3><ul class="small">
              <li>Не выявляет потребность, рекомендует только по цене.</li><li>Путает линейки, тип и состояние кожи.</li>
              <li>Не понимает активы и последовательность ухода.</li><li>Даёт необоснованные обещания результата.</li>
              <li>Механически навязывает дополнительные товары.</li><li>Выходит за пределы компетенции консультанта.</li></ul></div>
          </div>
        </section>

        <section class="panel cons-sec" id="cons-docs" style="margin:18px 0 48px">
          <h2>Документы стажировки</h2>
          <p class="small">Регламент и бланки для наставника и стажёра — откройте и распечатайте.</p>
          <ul class="ortho-videos">${docs}</ul>
        </section>
      </div>`;
  }

  function renderConsDays() {
    const list = document.getElementById('cons-days');
    if (!list) return;
    const prog = consPlan();
    const days = CONS_PLANS[prog];
    const done = consLoad('days' + prog, prog === 14 ? consLoad('days', []) : []);
    document.querySelectorAll('[data-cons-program]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.consProgram) === prog)));
    document.getElementById('cons-days-title').textContent = `План на ${prog} ${prog === 22 ? 'рабочих дня' : 'рабочих дней'}`;
    list.innerHTML = days.map(([t, what, ctrl], i) => `<li><label class="check"><input type="checkbox" data-cons-day="${i}" ${done.includes(i) ? 'checked' : ''}> <b>${esc(t)}</b></label><p class="small">${esc(what)}</p><p class="small muted">Контроль: ${esc(ctrl)}</p></li>`).join('');
    document.getElementById('cons-days-count').textContent = `· отмечено ${done.length} из ${days.length}`;
    document.getElementById('cons-days-bar').innerHTML = progressBar(Math.round((done.length / days.length) * 100));
  }
  function renderConsEntry() {
    const vals = consLoad('entry', {});
    document.querySelectorAll('[data-cons-entry]').forEach((b) => b.setAttribute('aria-pressed', String(vals[b.dataset.consEntry] === Number(b.dataset.v))));
    const box = document.getElementById('cons-entry-result');
    if (!box) return;
    const answered = Object.keys(vals).length;
    if (!answered) { box.innerHTML = ''; return; }
    const sum = Object.values(vals).reduce((a, b) => a + b, 0);
    const level = ENTRY_LEVELS.find(([min]) => sum >= min)[1];
    const weak = CONS_ENTRY.map(([t, cid], i) => ({ t, cid, v: vals[i] })).filter((x) => x.v !== undefined && x.v <= 1);
    const recIds = Array.from(new Set(weak.map((x) => x.cid)));
    box.innerHTML = `<p><b>${sum} из 60</b>${answered < CONS_ENTRY.length ? ` <span class="muted small">(оценено ${answered} из ${CONS_ENTRY.length} блоков)</span>` : ''} — ${level}.</p>
      ${weak.length ? `<p class="small">Требуют усиленного обучения: ${weak.map((x) => esc(x.t)).join(', ')}.</p>
        <p class="small">Начните с курсов: ${recIds.map((id) => { const c = findCourse(id); return c ? `<a href="#/course/${id}">${esc(c.title)}</a>` : ''; }).join(' · ')}</p>` : '<p class="small">Слабых блоков нет — отличная основа для стажировки.</p>'}
      <button type="button" class="btn btn--ghost btn--sm" data-cons-entry-reset>Сбросить самопроверку</button>`;
  }
  function initConsultants() { renderConsDays(); renderConsEntry(); renderConsTests(); renderConsChecks(); }
  document.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-cons-day]');
    if (!cb) return;
    const i = Number(cb.dataset.consDay);
    const prog = consPlan();
    const done = consLoad('days' + prog, prog === 14 ? consLoad('days', []) : []).filter((x) => x !== i);
    if (cb.checked) done.push(i);
    consSave('days' + prog, done);
    renderConsDays();
  });
  document.addEventListener('click', (e) => {
    const j = e.target.closest('[data-cons-jump]');
    if (j) { e.preventDefault(); const el = document.querySelector(j.getAttribute('href')); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    const pr = e.target.closest('[data-cons-program]');
    if (pr) { consSave('program', Number(pr.dataset.consProgram)); renderConsDays(); return; }
    const b = e.target.closest('[data-cons-entry]');
    if (b) { const vals = consLoad('entry', {}); vals[b.dataset.consEntry] = Number(b.dataset.v); consSave('entry', vals); renderConsEntry(); return; }
    if (e.target.closest('[data-cons-entry-reset]')) { consSave('entry', {}); renderConsEntry(); }
  });

  /* ───────────── Раздел «Для новых фармацевтов»: стажировка, курсы, входная оценка, документы ───────────── */
  const NEWB_DAYS22 = [
    ['Дни 1–2. Введение в должность', 'Организация работы аптеки и коллектив, должностные обязанности, внутренний распорядок, охрана труда и техника безопасности, пожарная безопасность, санитарные требования, материальная ответственность, стандарты обслуживания «Вивафарм», проекты, акции, бонусные препараты, планы продаж, показатели аптеки.', 'День 3 — контроль знаний первого этапа'],
    ['Дни 3–10. Ассортимент, хранение, сроки годности и неликвиды', 'Основные группы товара и их расположение, рецептурный и безрецептурный ассортимент, условия хранения, термолабильные препараты, сроки годности, неликвиды, санитарные требования, правила отпуска, выявление потребности, основные ситуации обращения покупателей.', 'Ежедневная проверка наставником, отметки в Дневнике'],
    ['День 11. Промежуточная аттестация', 'Проверка знаний и навыков по первым двум этапам: тест, устный опрос, ситуационные задачи, практическое задание.', 'Тест от 80%; 70–79% — разбор и пересдача; ниже 70% — повторная отработка'],
    ['Дни 12–14. Дополнительный ассортимент и медтехника', 'Дополнительный ассортимент, выявление потребности, открытые и закрытые вопросы, комплексное предложение, тонометры, глюкометры, небулайзеры, ирригаторы, электрические зубные щётки, гарантийные талоны.', 'День 14 — практический зачёт'],
    ['День 15. Приёмочный контроль и выкладка', 'Порядок приёма товара, серия и срок годности, условия хранения, термолабильный товар, распределение по местам хранения, несоответствия; размещение, ротация, ценники, стандарты выкладки.', 'Приёмка и выкладка под контролем наставника'],
    ['День 16. Работа в 1С', 'Операции в 1С в объёме должностных обязанностей: поиск товара и остатков, продажа, документы своей зоны ответственности.', 'Каждую обязательную операцию стажёр выполняет сам'],
    ['Дни 17–18. Кассовая дисциплина', 'Кассовый аппарат, банковский терминал, мобильные платежи, чек, расчёт с покупателем, остаток в кассе, Z-отчёт, кассовая книга, инкассация в пределах полномочий, средний чек.', 'Практическая демонстрация кассовых операций'],
    ['Дни 19–21. Самостоятельная работа под контролем', 'Обслуживание покупателей от контакта до завершения: потребность, консультация, отпуск, дополнительное предложение, возражения, 1С, касса.', 'Контрольное обслуживание покупателей'],
    ['День 22. Итоговая аттестация', 'Итоговый тест и/или практический зачёт, оценка наставника, записи Дневника, результаты самостоятельной работы.', 'Решение о готовности к самостоятельной работе']
  ];
  const NEWB_DAYS14 = [
    ['День 1. Входная оценка и адаптация', 'Входное тестирование и профессиональное собеседование, знакомство с аптекой, обязанности, распорядок, охрана труда, пожарная безопасность, санитарные требования, стандарты «Вивафарм», проекты, акции, бонусные препараты, планы продаж, показатели.', 'Лист входной оценки; темы для усиленной отработки'],
    ['Дни 2–5. Ассортимент и профессиональные знания', 'Группы товара и их расположение, рецептурный и безрецептурный ассортимент, условия хранения, термолабильные препараты, сроки годности, неликвиды, санитарные требования, правила отпуска, выявление потребности, ситуации обращения покупателей.', 'День 5 — промежуточное тестирование и практический контроль'],
    ['Дни 6–7. Дополнительный ассортимент и медтехника', 'Тонометры, глюкометры, небулайзеры, ирригаторы, электрические зубные щётки и другая медтехника, гарантийные талоны, выявление потребности, комплексное предложение.', 'День 7 — практический зачёт'],
    ['День 8. Приёмочный контроль и выкладка', 'Приём товара, серия и срок годности, термолабильный товар, несоответствия, размещение и ротация, ценники, стандарты выкладки.', 'Приёмка и выкладка под контролем наставника'],
    ['День 9. Работа в 1С', 'Операции в 1С в объёме должностных обязанностей.', 'Каждую обязательную операцию стажёр выполняет сам'],
    ['День 10. Кассовые операции', 'Касса, терминал, мобильные платежи, чек, расчёт, остаток в кассе, Z-отчёт, кассовая книга, инкассация, средний чек.', 'Практическая демонстрация кассовых операций'],
    ['Дни 11–13. Самостоятельная работа под контролем', 'Полный цикл обслуживания покупателя с консультацией, отпуском, дополнительным предложением, 1С и кассой.', 'Контрольное обслуживание покупателей'],
    ['День 14. Итоговая аттестация', 'Итоговый тест и/или практический зачёт, оценка наставника, записи Дневника.', 'Решение о допуске к самостоятельной работе']
  ];
  const NEWB_DAYS5 = [
    ['День 1. Входная диагностика и стандарты «Вивафарм»', 'Обязательная входная оценка: тест, собеседование, ситуационные задачи, практические задания; стандарты обслуживания, проекты, акции, система «Кошелёк», бонусные препараты, планы продаж.', 'Лист входной оценки; темы для доработки'],
    ['День 2. Ассортимент, правила отпуска, хранение', 'Ассортимент подразделения, правила отпуска, хранение, сроки годности, неликвиды, приёмочный контроль, выкладка.', 'Проверка на практике'],
    ['День 3. 1С, касса и внутренние процессы', 'Операции в 1С, кассовые операции, внутренние процессы сети.', 'Самостоятельное выполнение операций под контролем'],
    ['День 4. Медтехника и работа с покупателем', 'Дополнительный ассортимент, медицинская техника, стандарты обслуживания, самостоятельная работа с покупателем.', 'Контрольное обслуживание покупателей'],
    ['День 5. Контрольная работа и итоговая аттестация', 'Контрольная работа, итоговая аттестация, решение о допуске.', 'Решение о допуске к самостоятельной работе']
  ];
  const NEWB_PLANS = { 22: NEWB_DAYS22, 14: NEWB_DAYS14, 5: NEWB_DAYS5 };
  // Лист входной оценки (Приложение № 7): блок → пункты [текст, курс для доработки]
  const NEWB_ENTRY = [
    ['Организация работы аптеки', [
      ['Понимает организацию работы аптеки/фармацевтического пункта', 'newb_internship'], ['Знает основные обязанности фармацевта/провизора', 'newb_internship'],
      ['Понимает распределение обязанностей между сотрудниками', 'newb_internship'], ['Знает требования внутреннего трудового распорядка', 'ethics'],
      ['Понимает требования охраны труда и техники безопасности', 'newb_internship'], ['Знает требования пожарной безопасности', 'newb_internship'],
      ['Знает санитарные требования к рабочему месту', 'quality']]],
    ['Ассортимент', [
      ['Ориентируется в основных фармакологических/товарных группах', 'consult'], ['Ориентируется в безрецептурном ассортименте', 'consult'],
      ['Понимает особенности работы с рецептурным ассортиментом', 'newb_operations'], ['Ориентируется в дополнительном ассортименте', 'newb_operations'],
      ['Может найти нужный товар в торговой зоне и местах хранения', 'newb_operations'], ['Понимает различия между аналогичными товарами в пределах компетенции', 'interactions']]],
    ['Основные группы препаратов', [
      ['Простудные заболевания/ОРВИ', 'cold'], ['Боль и жар', 'cold'], ['Аллергия', 'allergy'], ['Желудочно-кишечный тракт', 'digestion'],
      ['Диарея, регидратация, сорбенты', 'digestion'], ['Запор', 'digestion'], ['Изжога и диспепсические жалобы', 'digestion'],
      ['Наружные средства при боли в мышцах и суставах', 'cold'], ['Венотонические и сопутствующие категории', 'ortho_compression'],
      ['Витамины и минеральные комплексы', 'supplements'], ['Средства местного применения для носа и горла', 'cold'], ['Дерматологический ассортимент', 'derma']]],
    ['Хранение и контроль товара', [
      ['Знает основные принципы хранения', 'quality'], ['Понимает необходимость соблюдения температурных условий', 'quality'],
      ['Знает особенности работы с термолабильными товарами', 'newb_operations'], ['Контролирует сроки годности', 'newb_operations'],
      ['Понимает принцип ротации товара', 'newb_operations'], ['Знает действия при обнаружении товара с истёкшим сроком', 'newb_operations'],
      ['Понимает работу с неликвидным товаром', 'newb_operations']]],
    ['Работа с покупателем', [
      ['Устанавливает профессиональный контакт', 'service'], ['Выявляет потребность', 'consult'], ['Использует открытые вопросы', 'consult'],
      ['Использует уточняющие/закрытые вопросы', 'consult'], ['Выясняет, для кого приобретается товар', 'consult'],
      ['Уточняет значимые обстоятельства в пределах алгоритма консультации', 'consult'],
      ['Понимает ситуации, требующие направления к врачу', 'consult'], ['Может объяснить способ применения товара', 'consult']]],
    ['Комплексное предложение', [
      ['Понимает принцип комплексной продажи', 'solution_selling_vivafarm'], ['Отличает профессиональное дополнение от навязывания', 'service'],
      ['Может предложить логичный дополнительный товар', 'solution_selling_vivafarm'], ['Объясняет покупателю назначение дополнительного предложения', 'service'],
      ['Учитывает потребность и бюджет', 'service']]],
    ['Операционные навыки', [
      ['Работа с 1С', 'newb_operations'], ['Поиск товара и остатков', 'newb_operations'], ['Работа с кассой', 'newb_operations'],
      ['Наличный расчёт', 'newb_operations'], ['Безналичный расчёт', 'newb_operations'], ['Формирование и выдача чека', 'newb_operations'],
      ['Кассовая дисциплина', 'newb_operations']]]
  ];
  const NEWB_ITEMS = [];
  NEWB_ENTRY.forEach(([block, items], b) => items.forEach(([t, cid]) => NEWB_ITEMS.push({ t, cid, b, block })));
  const NEWB_MAX = NEWB_ITEMS.length * 3;
  const NEWB_DOCS = [
    ['reglament-stazhirovki-farmacevta.pdf', 'Регламент организации и прохождения стажировки специалистов', 'Категории стажёров, направления, входная оценка, Дневник, критерии, аттестация, обязанности'],
    ['programma-stazhirovki-22-dnya.pdf', 'Программа стажировки специалиста без опыта работы — 22 рабочих дня', 'Приложение № 1'],
    ['programma-stazhirovki-14-dney.pdf', 'Программа стажировки специалиста с опытом до 1 года — 14 рабочих дней', 'Приложение № 3'],
    ['programma-stazhirovki-5-dney.pdf', 'Программа стажировки специалиста с опытом более 1 года — 5 рабочих дней', 'Приложение № 5'],
    ['list-vhodnoy-ocenki.pdf', 'Лист входной оценки специалиста с опытом работы', 'Приложение № 7: 52 пункта по 0–3 балла, максимум 156']
  ];
  // Курсы общего каталога, которые особенно нужны новичку
  const NEWB_RECOMMENDED = ['consult', 'service', 'cold', 'digestion', 'allergy', 'quality', 'interactions', 'ethics'];
  const newbKey = (k) => `viva-newb-${k}-${user ? user.id : 0}`;
  const newbLoad = (k, def) => { try { const v = JSON.parse(localStorage.getItem(newbKey(k)) || 'null'); return v === null ? def : v; } catch (e) { return def; } };
  const newbSave = (k, v) => { try { localStorage.setItem(newbKey(k), JSON.stringify(v)); } catch (e) { /* без хранилища */ } };
  const newbPlan = () => { const p = Number(newbLoad('program', 22)); return NEWB_PLANS[p] ? p : 22; };
  const daysWord = (n) => plural(n, 'рабочий день', 'рабочих дня', 'рабочих дней');

  function viewNewbies() {
    const done = NEWB_COURSES.filter(isPassed).length;
    const docs = NEWB_DOCS.map(([f, t, d]) => `<li><a class="ortho-video ortho-video--doc" href="newbies/${f}?v=${window.APP_VERSION || ''}" target="_blank" rel="noopener"><span class="ortho-video__play" aria-hidden="true">PDF</span><span>${esc(t)}<small>${esc(d)}</small></span></a></li>`).join('');
    const rec = NEWB_RECOMMENDED.map(findCourse).filter(Boolean);
    const entry = NEWB_ENTRY.map(([block, items], b) => {
      const start = NEWB_ITEMS.findIndex((x) => x.b === b);
      return `<h3 class="newb-block">${b + 1}. ${esc(block)} <small class="muted" data-newb-sub="${b}"></small></h3>
        <div class="cons-entry">${items.map(([t], k) => { const i = start + k; return `<div class="cons-entry__row"><span>${i + 1}. ${esc(t)}</span><span class="cons-entry__btns" role="radiogroup" aria-label="${esc(t)}">${[0, 1, 2, 3].map((v) => `<button type="button" class="chip" data-newb-entry="${i}" data-v="${v}" aria-pressed="false">${v}</button>`).join('')}</span></div>`; }).join('')}</div>`;
    }).join('');
    return `
      <div class="wrap cons">
        <div class="crumbs"><a href="#/">Главная</a> / Для новых фармацевтов</div>
        <div class="section__head"><div><h1 style="margin:0">Для новых фармацевтов</h1>
          <p>Всё для стажировки фармацевта (провизора) «Вивафарм» по Регламенту стажировки: план по дням для программ на 22, 14 и 5 рабочих дней, курсы с тестами, самопроверка по листу входной оценки, критерии допуска и бланки.${canViewAdmin() ? '' : ` Курсы стажировки: сдано <b>${done}</b> из ${NEWB_COURSES.length}.`}</p></div></div>
        <div class="filters" role="group" aria-label="Разделы">
          <a class="chip" href="#newb-plan" data-cons-jump>План стажировки</a><a class="chip" href="#newb-courses" data-cons-jump>Курсы</a><a class="chip" href="#newb-entry" data-cons-jump>Самопроверка</a><a class="chip" href="#newb-rules" data-cons-jump>Критерии и допуск</a><a class="chip" href="#newb-docs" data-cons-jump>Документы</a>
        </div>

        <section class="panel cons-sec" id="newb-plan">
          <h2>Стажировка</h2>
          <div class="cons-programs">
            <div><b>22 рабочих дня</b><span>Категория I — специалист без опыта работы: первоначальное обучение и формирование навыков</span></div>
            <div><b>14 рабочих дней</b><span>Категория II — опыт до 1 года включительно: проверка знаний, устранение пробелов</span></div>
            <div><b>5 рабочих дней</b><span>Категория III — опыт более 1 года: входная оценка, стандарты сети, подтверждение готовности</span></div>
          </div>
          <p class="small muted">Допуск к самостоятельной работе дают результаты обучения, тестов, практической оценки и итоговой аттестации, а не число отработанных дней. Стаж сам по себе не даёт автоматического допуска.</p>
          <p class="small">Каждый день: <b>тема → практика → контроль наставника → запись в Дневник</b>. Результат отмечается как «Выполняет самостоятельно», «Выполняет с подсказкой» или «Не выполняет».</p>
          <div class="filters" role="group" aria-label="Программа" style="margin-top:14px">
            <button type="button" class="chip" data-newb-program="22">22 дня — без опыта</button><button type="button" class="chip" data-newb-program="14">14 дней — опыт до года</button><button type="button" class="chip" data-newb-program="5">5 дней — опыт более года</button>
          </div>
          <h3 style="margin-top:8px"><span id="newb-days-title"></span> <small class="muted" id="newb-days-count"></small></h3>
          <div id="newb-days-bar"></div>
          <ol class="cons-days" id="newb-days"></ol>
          <p class="small muted">Отметки сохраняются на этом устройстве. Официально прохождение фиксирует наставник в Дневнике стажировки.</p>
        </section>

        <section class="cons-sec" id="newb-courses">
          <h2 style="margin:28px 0 12px">Курсы стажировки</h2>
          <div class="grid">${NEWB_COURSES.map(courseCard).join('')}</div>
          ${rec.length ? `<h3 style="margin:22px 0 10px">Пройдите также в общем каталоге</h3>
          <div class="grid">${rec.map(courseCard).join('')}</div>` : ''}
          <p class="small" style="margin-top:12px">Правила отпуска, приёмочного контроля и санитарного режима — в разделе <a href="#/law">«Нормативная база»</a>.</p>
        </section>

        <section class="panel cons-sec" id="newb-entry" style="margin-top:28px">
          <h2>Самопроверка по листу входной оценки</h2>
          <p class="small">Оцените себя по каждому пункту: <b>0</b> — не знаю / не могу выполнить, <b>1</b> — знаю частично, <b>2</b> — выполняю с подсказкой, <b>3</b> — уверенно и самостоятельно. Сайт посчитает сумму из ${NEWB_MAX} и подскажет, какие курсы пройти в первую очередь.</p>
          ${entry}
          <div class="cons-entry__result" id="newb-entry-result" aria-live="polite"></div>
          <p class="small muted">Это самопроверка для подготовки. Официальную входную оценку проводит наставник и записывает в Лист входной оценки (Приложение № 7).</p>
        </section>

        <section class="panel cons-sec" id="newb-rules" style="margin-top:18px">
          <h2>Критерии и допуск</h2>
          <div class="cons-levels">
            <div><h3>Результат теста</h3><ul class="small">
              <li><b>80% и выше</b> — этап пройден.</li>
              <li><b>70–79%</b> — разбор ошибок, дополнительное обучение, повторная проверка.</li>
              <li><b>ниже 70%</b> — блок не освоен, повторная отработка.</li></ul>
              <p class="small muted">Практический навык нельзя полностью заменить письменным тестом.</p></div>
            <div><h3>Критические ошибки</h3><ul class="small">
              <li>Нарушение правил отпуска.</li><li>Нарушение условий хранения.</li>
              <li>Существенное нарушение кассовой дисциплины.</li><li>Неправильно выполненная критически значимая операция.</li>
              <li>Угроза безопасности покупателя, сотрудника или сохранности товара.</li></ul>
              <p class="small muted">Независимо от баллов — разбор, повторное обучение и повторная проверка.</p></div>
            <div><h3>Решение по итогам</h3><ol class="small">
              <li>Допустить к самостоятельной работе.</li><li>Допустить с дополнительной отработкой тем и контролем.</li>
              <li>Назначить дополнительное обучение и повторную оценку.</li><li>Не рекомендовать допуск.</li></ol>
              <p class="small muted">Оформляется в Итоговом листе оценки стажёра.</p></div>
            <div><h3>Стажёр обязан</h3><ul class="small">
              <li>Выполнять программу и задания наставника.</li><li>Проходить тесты и практические проверки.</li>
              <li>Соблюдать дисциплину, охрану труда, пожарную безопасность, санитарный режим и стандарты обслуживания.</li>
              <li>Сразу говорить наставнику о непонятном.</li><li><b>Не выполнять самостоятельно операции, к которым ещё не допущен.</b></li></ul></div>
            <div><h3>Наставник обязан</h3><ul class="small">
              <li>Каждый день ставить конкретные задачи, объяснять и показывать.</li><li>Давать отработать, проверять и разбирать ошибки.</li>
              <li>Ежедневно заполнять Дневник стажировки.</li><li>Не подтверждать навык, которым стажёр фактически не владеет.</li></ul>
              <p class="small muted">Заведующая обеспечивает условия для стажировки; региональный менеджер вправе выборочно её проверить.</p></div>
          </div>
        </section>

        <section class="panel cons-sec" id="newb-docs" style="margin:18px 0 48px">
          <h2>Документы стажировки</h2>
          <p class="small">Регламент, программы и лист входной оценки — откройте и распечатайте.</p>
          <ul class="ortho-videos">${docs}</ul>
        </section>
      </div>`;
  }

  function renderNewbDays() {
    const list = document.getElementById('newb-days');
    if (!list) return;
    const prog = newbPlan();
    const days = NEWB_PLANS[prog];
    const done = newbLoad('days' + prog, []);
    document.querySelectorAll('[data-newb-program]').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.newbProgram) === prog)));
    document.getElementById('newb-days-title').textContent = `План на ${prog} ${daysWord(prog)}`;
    list.innerHTML = days.map(([t, what, ctrl], i) => `<li><label class="check"><input type="checkbox" data-newb-day="${i}" ${done.includes(i) ? 'checked' : ''}> <b>${esc(t)}</b></label><p class="small">${esc(what)}</p><p class="small muted">Контроль: ${esc(ctrl)}</p></li>`).join('');
    document.getElementById('newb-days-count').textContent = `· отмечено ${done.length} из ${days.length}`;
    document.getElementById('newb-days-bar').innerHTML = progressBar(Math.round((done.length / days.length) * 100));
  }
  function renderNewbEntry() {
    const vals = newbLoad('entry', {});
    document.querySelectorAll('[data-newb-entry]').forEach((b) => b.setAttribute('aria-pressed', String(vals[b.dataset.newbEntry] === Number(b.dataset.v))));
    NEWB_ENTRY.forEach(([, items], b) => {
      const el = document.querySelector(`[data-newb-sub="${b}"]`);
      if (!el) return;
      const idx = NEWB_ITEMS.map((x, i) => (x.b === b ? i : -1)).filter((i) => i >= 0);
      const got = idx.filter((i) => vals[i] !== undefined);
      el.textContent = got.length ? `· ${got.reduce((a, i) => a + vals[i], 0)} из ${items.length * 3}` : `· до ${items.length * 3} баллов`;
    });
    const box = document.getElementById('newb-entry-result');
    if (!box) return;
    const answered = Object.keys(vals).length;
    if (!answered) { box.innerHTML = ''; return; }
    const sum = Object.values(vals).reduce((a, b) => a + b, 0);
    const share = sum / (answered * 3);
    const level = share >= 0.8 ? 'уровень соответствует опыту — останутся точечные темы' : share >= 0.7 ? 'есть отдельные пробелы, которые нужно доработать' : 'есть существенные пробелы — понадобится усиленная отработка';
    const weak = NEWB_ITEMS.map((x, i) => ({ ...x, v: vals[i] })).filter((x) => x.v !== undefined && x.v <= 1);
    const weakBlocks = Array.from(new Set(weak.map((x) => x.block)));
    const recIds = Array.from(new Set(weak.map((x) => x.cid)));
    box.innerHTML = `<p><b>${sum} из ${NEWB_MAX}</b>${answered < NEWB_ITEMS.length ? ` <span class="muted small">(оценено ${answered} из ${NEWB_ITEMS.length} пунктов)</span>` : ''} — ${Math.round(share * 100)}% от возможного: ${level}.</p>
      ${weak.length ? `<p class="small">Темы для усиленной отработки: ${weakBlocks.map(esc).join(', ')}.</p>
        <p class="small">Начните с курсов: ${recIds.map((id) => { const c = findCourse(id); return c ? `<a href="#/course/${id}">${esc(c.title)}</a>` : ''; }).filter(Boolean).join(' · ')}</p>` : '<p class="small">Пунктов с оценкой 0–1 нет — хорошая основа для стажировки.</p>'}
      <button type="button" class="btn btn--ghost btn--sm" data-newb-entry-reset>Сбросить самопроверку</button>`;
  }
  function initNewbies() { renderNewbDays(); renderNewbEntry(); }
  document.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-newb-day]');
    if (!cb) return;
    const i = Number(cb.dataset.newbDay);
    const prog = newbPlan();
    const done = newbLoad('days' + prog, []).filter((x) => x !== i);
    if (cb.checked) done.push(i);
    newbSave('days' + prog, done);
    renderNewbDays();
  });
  document.addEventListener('click', (e) => {
    const pr = e.target.closest('[data-newb-program]');
    if (pr) { newbSave('program', Number(pr.dataset.newbProgram)); renderNewbDays(); return; }
    const b = e.target.closest('[data-newb-entry]');
    if (b) { const vals = newbLoad('entry', {}); vals[b.dataset.newbEntry] = Number(b.dataset.v); newbSave('entry', vals); renderNewbEntry(); return; }
    if (e.target.closest('[data-newb-entry-reset]')) { newbSave('entry', {}); renderNewbEntry(); }
  });

  /* ───────────── Заведующая: «Информация для заведующих» и «Моя аптека» ───────────── */
  function viewHeads() {
    const done = HEAD_COURSES.filter(isPassed).length;
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Информация для заведующих</div>
        <div class="section__head"><div><h1 style="margin:0">Информация для заведующих</h1>
          <p>Обучение для заведующих аптеками по программе дисциплины «Управление и экономика фармации», адаптированное к практике Вивафарм: команда и менеджмент, экономика аптеки, ассортимент и запасы, маркетинг и мерчандайзинг, план и продажи, стандарты обслуживания, порядок в аптеке. В каждом курсе — уроки с формулами и примерами и итоговый тест на 20 вопросов, за сданный тест — сертификат.${isHead() ? ` Ваш прогресс: сдано <b>${done}</b> из ${HEAD_COURSES.length}.` : ''}</p></div>
          ${isHead() ? '<a class="btn btn--ghost btn--sm" href="#/mypharmacy">Моя аптека →</a>' : ''}</div>
        ${[['Люди и управление', ['heads_team', 'heads_management', 'heads_service']], ['Экономика и товар', ['heads_economics', 'heads_stock', 'heads_plan', 'heads_marketing', 'heads_order']]].map(([t, ids]) => {
          const list = ids.map((id) => HEAD_COURSES.find((c) => c.id === id)).filter(Boolean);
          return list.length ? `<h2 style="margin:28px 0 12px">${t}</h2><div class="grid">${list.map(courseCard).join('')}</div>` : '';
        }).join('')}
        ${HEAD_COURSES.filter((c) => !['heads_team', 'heads_management', 'heads_service', 'heads_economics', 'heads_stock', 'heads_plan', 'heads_marketing', 'heads_order'].includes(c.id)).map(courseCard).join('')}
        <div style="margin-bottom:48px"></div>
      </div>`;
  }

  let team = { users: null, branch: '', open: null, error: '', pharm: '' };
  // Аптеки из поля «Аптека»: у заведующей по совмещению — «Аптека №7; Аптека №14»
  function pharmLabels(b) {
    const out = [];
    String(b || '').replace(/(аптек\S*|ф\.?\s*п\.?|фармпункт\S*)\s*№?\s*(\d+)/gi, (m0, w, n) => { const l = /^апт/i.test(w) ? `Аптека №${+n}` : `ФП №${+n}`; if (!out.includes(l)) out.push(l); return m0; });
    if (!out.length && String(b || '').trim()) out.push(String(b).trim());
    return out;
  }
  const andList = (a) => (a.length > 1 ? a.slice(0, -1).join(', ') + ' и ' + a[a.length - 1] : a[0] || '');
  function viewMyPharmacy() {
    const ph = pharmLabels(user.branch);
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / ${ph.length > 1 ? 'Мои аптеки' : 'Моя аптека'}</div>
        <div class="section__head"><div><h1 style="margin:0">${ph.length > 1 ? 'Мои аптеки' : 'Моя аптека'}${ph.length ? ': ' + esc(andList(ph)) : ''}</h1>
          <p>Результаты обучения ваших фармацевтов и провизоров: прогресс, сданные и несданные тесты, когда заходили. Нажмите на имя — откроются все курсы и тесты сотрудника.</p></div>
          <div class="btn-row"><button class="btn btn--ghost btn--sm" data-team-xlsx>Скачать в Excel</button><a class="btn btn--ghost btn--sm" href="#/heads">Информация для заведующих</a><a class="btn btn--ghost btn--sm" href="#/sales">Рейтинги и продажи</a></div></div>
        ${isDemo() ? '<p class="note">Демо-доступ: так этот раздел видит заведующая. Имена сотрудников скрыты, изменить ничего нельзя.</p>' : ''}
        <div id="team-body"><p class="muted">Загружаем данные…</p></div>
      </div>`;
  }
  async function loadMyPharmacy() {
    try {
      const r = await call('head_team');
      team.users = r.users;
      team.branch = r.branch;
      admin.users = r.users; // общий квартальный отчёт работает по этому списку
      renderMyPharmacy();
    } catch (e) {
      const box = document.getElementById('team-body');
      if (box) box.innerHTML = formError(e.message);
    }
  }
  function teamList() {
    const mine = pharmLabels(team.branch);
    return team.users.map((u) => {
      const st = userStats(u);
      const missing = coursesFor(u).filter((c) => passTime(u, c) === null);
      return Object.assign({}, u, st, { missing, pharm: pharmLabels(u.branch).find((l) => mine.includes(l)) || mine[0] || '' });
    })
      .filter((u) => !team.pharm || u.pharm === team.pharm || u.id === user.id)
      .sort((a, b) => (b.id === user.id) - (a.id === user.id) || (a.pharm || '').localeCompare(b.pharm || '', 'ru', { numeric: true }) || b.missing.length - a.missing.length || a.name.localeCompare(b.name, 'ru'));
  }
  function renderMyPharmacy() {
    const box = document.getElementById('team-body');
    if (!box || !team.users) return;
    if (!team.branch) {
      box.innerHTML = '<div class="empty">В вашей карточке не указана аптека. Попросите руководителя указать её, например «Аптека №7» или «ФП №55» — тогда здесь появятся ваши сотрудники.</div>';
      return;
    }
    const mine = pharmLabels(team.branch);
    if (team.pharm && !mine.includes(team.pharm)) team.pharm = '';
    const multi = mine.length > 1;
    const list = teamList();
    const weekAgo = Date.now() - 7 * 864e5;
    const active = list.filter((u) => u.lastLogin && new Date(u.lastLogin.replace(' ', 'T') + 'Z') > weekAgo).length;
    const avg = list.length ? Math.round(list.reduce((s2, u) => s2 + u.progress, 0) / list.length) : 0;
    const allDone = list.filter((u) => !u.missing.length).length;
    const chips = multi ? `<div class="filters" role="group" aria-label="Аптеки">${[['', 'Все аптеки']].concat(mine.map((m) => [m, m])).map(([k, t]) => `<button class="chip" data-team-pharm="${esc(k)}" aria-pressed="${team.pharm === k}">${esc(t)} <span class="muted">${team.users.filter((u) => !k || pharmLabels(u.branch).includes(k)).length}</span></button>`).join('')}</div>` : '';
    const cols = multi ? 6 : 5;
    const rows = list.map((u) => `
      <tr class="${u.id === user.id ? 'is-me' : ''}">
        <td><button class="link-btn" data-team-open="${u.id}" aria-expanded="${team.open === u.id}"><b>${esc(u.name)}</b></button>${u.id === user.id ? ' <span class="badge badge--done">это вы</span>' : ''}<small>${esc(u.position || '')}${u.role === 'head' && !/завед/i.test(u.position || '') ? ' · заведующая' : ''}</small></td>
        ${multi ? `<td>${esc(u.pharm)}</td>` : ''}
        <td class="t-progress"><span>${u.progress}%</span>${progressBar(u.progress)}</td>
        <td class="t-num">${u.certs} из ${u.total}</td>
        <td class="t-num">${u.missing.length ? `<b class="pct-low">${u.missing.length}</b>` : '<span class="pct-ok">все ✓</span>'}</td>
        <td class="t-num">${formatDateTime(u.lastLogin)}</td>
      </tr>
      ${team.open === u.id ? `<tr class="detail-row"><td colspan="${cols}">${userDetail(u)}</td></tr>` : ''}`).join('');
    box.innerHTML = `
      ${chips}
      <div class="stats">
        <div class="stat"><b>${list.length}</b><span>${isDemo() ? 'сотрудников в аптеке' : 'сотрудников, включая вас'}</span></div>
        <div class="stat"><b>${allDone}</b><span>сдали все тесты</span></div>
        <div class="stat"><b>${avg}%</b><span>средний прогресс</span></div>
        <div class="stat"><b>${active}</b><span>заходили за 7 дней</span></div>
      </div>
      <section class="panel">
        <h2>Сотрудники${multi ? (team.pharm ? ': ' + esc(team.pharm) : ' аптек') : ' аптеки'}</h2>
        ${list.length > 1 ? '<p class="muted small">Сверху — у кого больше всего несданных тестов.</p>' : '<p class="muted small">Пока в аптеке найдены только вы. Сотрудники появятся здесь, когда у них в карточке будет указана та же аптека (например, «Аптека №7»).</p>'}
        <div class="table-wrap"><table class="table">
          <thead><tr><th>Сотрудник</th>${multi ? '<th>Аптека</th>' : ''}<th>Прогресс</th><th>Тесты сданы</th><th>Не сдано</th><th>Заходил(а)</th></tr></thead>
          <tbody>${rows}</tbody>
        </table></div>
        <p class="muted small">У заведующей в прогресс входят и курсы для заведующих. Добавить сотрудника, сменить аптеку или пароль может руководитель.</p>
      </section>
      <section class="panel quarter-report" id="quarter-report">${quarterHtml()}</section>`;
  }

  /* ───────────── Журнал посещений ───────────── */
  let vis = { days: 30, data: null, users: null, error: '', q: '', show: 'all', pharm: '', open: null, openList: null, recentN: 30 };
  const VIS_TZ = 'Europe/Chisinau';
  const visDate = (sql) => new Date(sql.replace(' ', 'T') + 'Z');
  const visDT = (sql) => visDate(sql).toLocaleString('ru-RU', { timeZone: VIS_TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const visMin = (m) => (m < 1 ? 'меньше минуты' : m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ' ' + (m % 60) + ' мин' : ''}`);
  const VIS_DEV = { phone: '📱 телефон', tablet: '📱 планшет', pc: '💻 компьютер' };
  const visDev = (list) => (list || []).map((k) => VIS_DEV[k] || '').filter(Boolean).join(', ') || '—';
  const visDur = (v) => Math.round((visDate(v.end) - visDate(v.start)) / 60000);

  function viewVisits() {
    return `
      <div class="wrap owner">
        <div class="crumbs"><a href="#/">Главная</a> / <a href="#/admin">Кабинет руководителя</a> / Журнал посещений</div>
        <div class="section__head"><div><h1 style="margin:0">Журнал посещений</h1>
          <p>Кто и когда заходил на сайт, сколько времени провёл и с какого устройства. Визит — это работа на сайте без перерыва больше 30 минут: если сотрудник вернулся через час, считается второй визит.</p></div></div>
        <div id="visits-body"><p class="muted">Собираем данные…</p></div>
      </div>`;
  }
  async function loadVisits() {
    vis.error = '';
    try {
      const [d, u] = await Promise.all([call('admin_visits&days=' + vis.days), call('admin_users')]);
      vis.data = d;
      vis.users = u.users;
    } catch (e) {
      vis.error = e.message;
    }
    renderVisits();
  }
  // Все сотрудники (кроме архива и демо) со своими цифрами за период
  function visPeople() {
    const byId = new Map(vis.data.users.map((x) => [x.id, x]));
    return vis.users.filter((u) => !u.archivedAt && u.role !== 'demo')
      .map((u) => ({ u, v: byId.get(u.id) || null, pharm: pharmGroup(u.branch), staff: isStaffRole(u.role) }));
  }
  function visFiltered(people) {
    const q = vis.q.trim().toLowerCase();
    return people
      .filter((p) => (vis.show === 'came' ? p.v : vis.show === 'none' ? !p.v : true))
      .filter((p) => !vis.pharm || p.pharm === vis.pharm)
      .filter((p) => !q || [p.u.name, p.u.branch, p.u.position, p.u.login].join(' ').toLowerCase().includes(q))
      .sort((a, b) => (a.v && b.v ? b.v.last.localeCompare(a.v.last) : a.v ? -1 : b.v ? 1 : a.u.name.localeCompare(b.u.name, 'ru')));
  }
  // Столбики: до 30 дней — по дням, 90 дней — по неделям, год — по месяцам (в среднем за день)
  function visBuckets(daily) {
    if (daily.length <= 31) {
      return daily.map((x) => ({ label: x.date.slice(8) + '.' + x.date.slice(5, 7), value: x.users, hint: `${x.users} сотр., визитов: ${x.visits}`, weekend: [0, 6].includes(new Date(x.date + 'T12:00:00Z').getUTCDay()) }));
    }
    const groups = [];
    daily.forEach((x, i) => {
      const key = daily.length > 100 ? x.date.slice(0, 7) : Math.floor(i / 7);
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key, days: [] }; groups.push(g); }
      g.days.push(x);
    });
    const MON = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
    return groups.map((g) => {
      const avg = Math.round((g.days.reduce((s, x) => s + x.users, 0) / g.days.length) * 10) / 10;
      const a = g.days[0].date;
      const label = daily.length > 100 ? MON[Number(a.slice(5, 7)) - 1] : a.slice(8) + '.' + a.slice(5, 7);
      return { label, value: avg, hint: `в среднем ${String(avg).replace('.', ',')} сотр. в день, визитов: ${g.days.reduce((s, x) => s + x.visits, 0)}` };
    });
  }
  function renderVisits() {
    const box = document.getElementById('visits-body');
    if (!box) return;
    if (vis.error) { box.innerHTML = formError(vis.error); return; }
    if (!vis.data || !vis.users) return;
    const d = vis.data;
    const people = visPeople();
    const staff = people.filter((p) => p.staff);
    const came = staff.filter((p) => p.v).length;
    const visits = d.users.reduce((s, x) => s + x.visits, 0);
    const mins = d.users.reduce((s, x) => s + x.minutes, 0);
    const perDay = Math.round(d.daily.reduce((s, x) => s + x.users, 0) / d.daily.length);
    const bars = visBuckets(d.daily);
    const maxB = Math.max(1, ...bars.map((b) => b.value));
    const step = bars.length > 14 ? Math.ceil(bars.length / 10) : 1;
    const from = d.daily[0].date.split('-').reverse().join('.');
    const to = d.daily[d.daily.length - 1].date.split('-').reverse().join('.');

    // Аптеки: сколько сотрудников заходило за период
    const ph = {};
    staff.forEach((p) => { (ph[p.pharm] = ph[p.pharm] || []).push(p); });
    const pharms = Object.keys(ph).map((name) => {
      const list = ph[name];
      const n = list.filter((p) => p.v).length;
      return { name, total: list.length, came: n, pct: Math.round((n / list.length) * 100), visits: list.reduce((s, p) => s + (p.v ? p.v.visits : 0), 0) };
    }).sort((a, b) => b.pct - a.pct || b.visits - a.visits || a.name.localeCompare(b.name, 'ru', { numeric: true }));

    const nameOf = new Map(vis.users.map((u) => [u.id, u]));
    const recent = d.recent.slice(0, vis.recentN);
    const sinceNote = d.since
      ? `Журнал ведётся с ${visDate(d.since).toLocaleDateString('ru-RU', { timeZone: VIS_TZ, day: 'numeric', month: 'long', year: 'numeric' })}; до этого сайт запоминал только дату последнего входа.`
      : 'Журнал только что включён: визиты появятся, как только сотрудники начнут заходить на сайт.';

    box.innerHTML = `
      <div class="filters" role="group" aria-label="Период">${[[7, '7 дней'], [30, '30 дней'], [90, '3 месяца'], [365, 'Год']].map(([k, t]) => `<button class="chip" data-vis-days="${k}" aria-pressed="${vis.days === k}">${t}</button>`).join('')}</div>
      <p class="small muted">${from} — ${to} · время тираспольское. ${sinceNote}</p>
      <div class="owner-kpis">
        <div class="owner-kpi"><b>${came}</b><span>заходили за период</span><small class="muted">из ${staff.length} сотрудников аптек · ${staff.length ? Math.round((came / staff.length) * 100) : 0}%</small></div>
        <div class="owner-kpi"><b>${staff.length - came}</b><span>не заходили ни разу</span><small class="muted"><button class="link-btn" data-vis-show="none">показать список</button></small></div>
        <div class="owner-kpi"><b>${perDay}</b><span>в среднем в день</span><small class="muted">сотрудников заходят на сайт</small></div>
        <div class="owner-kpi"><b>${visits}</b><span>визитов</span><small class="muted">средний визит — ${visMin(visits ? Math.round(mins / visits) : 0)}</small></div>
      </div>

      <section class="panel owner-sec">
        <h2>${d.days > 100 ? 'Сколько сотрудников заходит: по месяцам' : d.days > 31 ? 'Сколько сотрудников заходит: по неделям' : 'Сколько сотрудников заходило: по дням'}</h2>
        <p class="small muted">${d.days > 31 ? 'Среднее число сотрудников в день. ' : 'Выходные отмечены светлее. '}Наведите на столбик — покажет число визитов.</p>
        <div class="owner-bars${bars.length > 14 ? ' owner-bars--dense' : ''}">${bars.map((b, i) => `<div class="owner-bar is-on${b.weekend ? ' is-weekend' : ''}" title="${esc(b.label + ': ' + b.hint)}">${bars.length <= 14 ? `<b>${String(b.value).replace('.', ',')}</b>` : ''}<i style="height:${Math.round((b.value / maxB) * 100)}%"></i><span>${i % step === 0 || i === bars.length - 1 ? b.label : '&nbsp;'}</span></div>`).join('')}</div>
      </section>

      <section class="panel owner-sec">
        <h2>Аптеки</h2>
        <p class="small muted">Какая доля сотрудников аптеки заходила на сайт за период. Нажмите на аптеку — ниже останутся только её сотрудники.</p>
        <div class="table-wrap"><table class="table owner-table">
          <thead><tr><th>Аптека</th><th>Сотр.</th><th>Заходили</th><th>Визитов</th></tr></thead>
          <tbody>${pharms.map((p, i) => `<tr class="${pharms.length > 6 && i < 3 ? 'own-top' : pharms.length > 6 && i >= pharms.length - 3 ? 'own-low' : ''}"><td><button class="link-btn" data-vis-pharm="${esc(p.name)}"><b>${esc(p.name)}</b></button></td><td class="t-num">${p.total}</td><td class="t-progress"><span>${p.came} из ${p.total} · ${p.pct}%</span>${progressBar(p.pct)}</td><td class="t-num">${p.visits}</td></tr>`).join('')}</tbody>
        </table></div>
      </section>

      <section class="panel owner-sec" id="vis-people-sec">
        <div class="vis-head"><h2>Сотрудники</h2><button class="btn btn--ghost btn--sm" data-vis-xlsx>Скачать в Excel</button></div>
        <div class="toolbar">
          <div class="filters" role="group" aria-label="Кто заходил">${[['all', 'Все'], ['came', 'Заходили'], ['none', 'Не заходили']].map(([k, t]) => `<button class="chip" data-vis-show="${k}" aria-pressed="${vis.show === k}">${t}</button>`).join('')}</div>
          <select id="vis-pharm" aria-label="Аптека"><option value="">Все аптеки</option>${Object.keys(ph).sort((a, b) => a.localeCompare(b, 'ru', { numeric: true })).map((k) => `<option ${k === vis.pharm ? 'selected' : ''}>${esc(k)}</option>`).join('')}</select>
          <input class="search" id="vis-q" type="search" placeholder="Поиск: ФИО, аптека, должность" value="${esc(vis.q)}" aria-label="Поиск сотрудника" autocomplete="off">
        </div>
        <div id="vis-people"></div>
      </section>

      <section class="panel owner-sec">
        <h2>Последние визиты</h2>
        ${recent.length ? `<div class="table-wrap"><table class="table vis-feed">
          <thead><tr><th>Когда</th><th>Сотрудник</th><th>Длительность</th><th>Страниц</th><th>Устройство</th></tr></thead>
          <tbody>${recent.map((v) => { const u = nameOf.get(v.id); return `<tr><td class="t-num">${visDT(v.start)}</td><td><b>${esc(u ? u.name : 'Удалённый сотрудник')}</b><small>${esc(u ? pharmGroup(u.branch) : '')}</small></td><td class="t-num">${visMin(visDur(v))}</td><td class="t-num">${v.views}</td><td>${visDev([v.device])}</td></tr>`; }).join('')}</tbody>
        </table></div>
        ${d.recent.length > vis.recentN ? `<button class="btn btn--ghost btn--sm" data-vis-more>Показать ещё</button>` : ''}` : '<p class="muted">За этот период визитов нет.</p>'}
      </section>`;
    renderVisitsPeople();
  }
  function renderVisitsPeople() {
    const box = document.getElementById('vis-people');
    if (!box || !vis.data) return;
    const list = visFiltered(visPeople());
    const rows = list.map(({ u, v, pharm }) => `
      <tr class="${v ? '' : 'vis-none'}">
        <td><button class="link-btn" data-vis-open="${u.id}" aria-expanded="${vis.open === u.id}"><b>${esc(u.name)}</b></button><small>${esc(u.position || '')}</small></td>
        <td>${esc(pharm)}</td>
        <td class="t-num">${v ? v.visits : '—'}</td>
        <td class="t-num">${v ? v.days : '—'}</td>
        <td class="t-num">${v ? visMin(v.minutes) : '—'}</td>
        <td class="t-num">${v ? visDT(v.last) : u.lastLogin ? `<span class="muted">${formatDateTime(u.lastLogin)}</span>` : '<span class="pct-low">ни разу</span>'}</td>
        <td>${v ? visDev(v.devices) : '—'}</td>
      </tr>
      ${vis.open === u.id ? `<tr class="detail-row"><td colspan="7">${visUserHtml(u)}</td></tr>` : ''}`).join('');
    box.innerHTML = `
      <p class="muted small">Показано: ${list.length}. Серым — последний визит раньше выбранного периода.</p>
      <div class="table-wrap"><table class="table vis-table">
        <thead><tr><th>Сотрудник</th><th>Аптека</th><th>Визитов</th><th>Дней</th><th>На сайте</th><th>Последний визит</th><th>Устройство</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="7" class="muted">Никого не нашли.</td></tr>'}</tbody>
      </table></div>`;
  }
  function visUserHtml(u) {
    if (!vis.openList) return '<p class="muted small">Загружаем визиты…</p>';
    if (!vis.openList.length) return '<p class="muted small">Визитов в журнале нет.</p>';
    return `<p class="small"><b>${esc(u.name)}</b> — последние визиты (до 100):</p>
      <ul class="vis-list">${vis.openList.map((v) => `<li><b>${visDT(v.start)}</b> · ${visMin(visDur(v))} · страниц: ${v.views} · ${visDev([v.device])}</li>`).join('')}</ul>`;
  }
  async function visOpen(id) {
    vis.open = vis.open === id ? null : id;
    vis.openList = null;
    renderVisitsPeople();
    if (!vis.open) return;
    try {
      const r = await call('admin_visits&user=' + id);
      if (vis.open === id) { vis.openList = r.visits; renderVisitsPeople(); }
    } catch (e) {
      toast(e.message);
    }
  }
  async function visXlsx() {
    const list = visFiltered(visPeople());
    const d = vis.data;
    const from = d.daily[0].date.split('-').reverse().join('.');
    const to = d.daily[d.daily.length - 1].date.split('-').reverse().join('.');
    const came = list.filter((p) => p.v).length;
    await downloadXlsx(`viva-academy-poseshcheniya-${d.days}d.xlsx`, {
      title: `Журнал посещений${vis.pharm ? ': ' + vis.pharm : ''}`,
      subtitle: `${from} — ${to} · заходили ${came} из ${list.length} · оранжевым — не заходили за период`,
      head: ['Сотрудник', 'Должность', 'Аптека', 'Визитов', 'Дней с визитами', 'Минут на сайте', 'Страниц открыто', 'Последний визит', 'Устройство'],
      rows: list.map(({ u, v, pharm }) => [u.name, u.position || '', pharm, v ? v.visits : 0, v ? v.days : 0, v ? v.minutes : 0, v ? v.views : 0,
        v ? visDT(v.last) : u.lastLogin ? 'раньше: ' + formatDateTime(u.lastLogin) : 'ни разу', v ? visDev(v.devices).replace(/[📱💻]\s?/gu, '') : '']),
      mark: list.map((p) => !p.v),
      widths: [30, 20, 14, 9, 10, 10, 10, 16, 18], rowHeight: 22, landscape: true
    });
  }

  // Отметки для журнала: страница сообщает серверу, что сотрудник на сайте
  const visitTrack = { n: 0, timer: null, active: Date.now() };
  function visitFlush() {
    clearTimeout(visitTrack.timer);
    visitTrack.timer = null;
    if (mode !== 'server' || !user || !csrf) return;
    const n = visitTrack.n;
    visitTrack.n = 0;
    call('visit', { n }).catch(() => {});
  }
  function visitView() {
    if (mode !== 'server' || !user) return;
    visitTrack.n++;
    visitTrack.active = Date.now();
    if (!visitTrack.timer) visitTrack.timer = setTimeout(visitFlush, 20000);
  }
  ['click', 'keydown', 'scroll', 'touchstart'].forEach((ev) => window.addEventListener(ev, () => { visitTrack.active = Date.now(); }, { passive: true }));
  // Пока сотрудник читает урок, визит продолжается; вкладка, забытая открытой, — нет
  setInterval(() => {
    if (document.visibilityState === 'visible' && Date.now() - visitTrack.active < 5 * 60e3 && !visitTrack.timer) visitFlush();
  }, 3 * 60e3);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && visitTrack.timer) visitFlush(); });

  function viewAdmin() {
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Кабинет руководителя</div>
        <div class="section__head"><h1 style="margin:0">Кабинет руководителя</h1>
          <div class="btn-row">${isEditor() ? `
            <button class="btn btn--primary btn--sm" data-admin="new">+ Сотрудник</button>
            <button class="btn btn--ghost btn--sm" data-admin="import">Импорт списка</button>
            <button class="btn btn--ghost btn--sm" data-admin="staff">Заведующие и аптеки</button>
            <button class="btn btn--ghost btn--sm" data-admin="sheets">Логины по аптекам</button>
            ${isAdmin() ? '<button class="btn btn--ghost btn--sm" data-admin="results">Импорт результатов</button>' : ''}
            <button class="btn btn--ghost btn--sm" data-admin="sales">Импорт продаж</button>
            <button class="btn btn--ghost btn--sm" data-admin="planheads">Заведующие в рейтинге плана</button>` : ''}
            <a class="btn btn--ghost btn--sm" href="#/sales">Рейтинги</a>
            <a class="btn btn--ghost btn--sm" href="#/visits">Журнал посещений</a>
            ${isDemo() ? '' : `<a class="btn btn--ghost btn--sm" href="${API}?action=admin_export">Выгрузить в Excel</a>`}
          </div>
        </div>
        ${isEditor() ? '' : isDemo() ? '<p class="note">Демо-доступ: так выглядит кабинет руководителя. Имена и логины сотрудников скрыты, изменить ничего нельзя.</p>' : '<p class="muted small">Режим просмотра: вы видите результаты всех сотрудников и можете выгрузить их в Excel. Изменения вносит администратор.</p>'}
        <div id="admin-body"><p class="muted">Загружаем данные…</p></div>
      </div>`;
  }

  async function loadAdmin() {
    try {
      const r = await call('admin_users');
      admin.users = r.users;
      admin.inviteCode = r.inviteCode;
      admin.telegram = r.telegram;
      admin.headsFix = r.headsFix || '';
      admin.consFix = r.consFix || '';
      admin.top = null;
      renderAdmin();
      call('events').then((d) => {
        evs.data = d;
        const box = document.getElementById('admin-events');
        if (box) { box.innerHTML = adminEventsHtml(); box.hidden = false; }
      }).catch(() => {});
      call('top').then((t) => {
        admin.top = t;
        const box = document.getElementById('admin-top');
        if (box) box.innerHTML = topHtml(t, true);
      }).catch(() => {});
    } catch (e) {
      const body = document.getElementById('admin-body');
      if (body) body.innerHTML = formError(e.message);
    }
  }

  function renderAdmin() {
    const body = document.getElementById('admin-body');
    if (!body) return;
    const staff = admin.users.filter((u) => isStaffRole(u.role) && !u.archivedAt);
    const archivedN = admin.users.filter((u) => u.archivedAt).length;
    const withStats = staff.map((u) => Object.assign({}, u, userStats(u)));
    const weekAgo = Date.now() - 7 * 864e5;
    const activeWeek = staff.filter((u) => u.lastLogin && new Date(u.lastLogin.replace(' ', 'T') + 'Z') > weekAgo).length;
    const certs = withStats.reduce((s, u) => s + u.certs, 0);
    const avg = withStats.length ? Math.round(withStats.reduce((s, u) => s + u.progress, 0) / withStats.length) : 0;
    const branches = Array.from(new Set(staff.map((u) => u.branch).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'ru'));

    const q = admin.q.trim().toLowerCase();
    const list = admin.users
      .map((u) => Object.assign({}, u, userStats(u)))
      .filter((u) => (admin.status === 'archived' ? !!u.archivedAt : !u.archivedAt))
      .filter((u) => (!admin.branch || u.branch === admin.branch)
        && (!q || (u.name + ' ' + u.login + ' ' + u.position).toLowerCase().includes(q))
        && (admin.status === 'all' || admin.status === 'archived'
          || (admin.status === 'notstarted' && u.progress === 0)
          || (admin.status === 'progress' && u.progress > 0 && u.progress < 100)
          || (admin.status === 'done' && u.progress === 100)
          || (admin.status === 'blocked' && !u.active)));

    const byBranch = branches.map((b) => {
      const us = withStats.filter((u) => u.branch === b);
      return { b, n: us.length, avg: Math.round(us.reduce((s, u) => s + u.progress, 0) / us.length) };
    }).sort((x, y) => y.avg - x.avg);

    const rows = list.map((u) => `
      <tr class="${u.active ? '' : 'is-blocked'}">
        <td><button class="link-btn" data-user-open="${u.id}" aria-expanded="${admin.open === u.id}"><b>${esc(u.name)}</b></button><small>${esc(u.login)}${ROLE_LABEL[u.role] || ''}${u.archivedAt ? ` · ${u.archiveReason === 'декрет' ? 'декрет' : 'в архиве'} с ${formatDate(new Date(u.archivedAt.replace(' ', 'T') + 'Z').getTime())}` : u.active ? '' : ' · заблокирован'}</small></td>
        <td>${esc(u.branch) || '—'}<small>${esc(u.position)}</small></td>
        <td class="t-progress"><span>${u.progress}%</span>${progressBar(u.progress)}</td>
        <td class="t-num">${u.certs} / ${u.total}${u.ext ? `<small>в т. ч. до запуска Академии: ${u.ext}</small>` : ''}</td>
        <td class="t-num">${formatDateTime(u.lastLogin)}</td>
        <td class="t-actions">${isAdmin() || (isEditor() && ['user', 'head', 'consultant'].includes(u.role)) ? `<button class="btn btn--ghost btn--sm" data-user-edit="${u.id}">Изменить</button>` : ''}</td>
      </tr>
      ${admin.open === u.id ? `<tr class="detail-row"><td colspan="6">${userDetail(u, isAdmin())}</td></tr>` : ''}`).join('');

    const hf = /fixed (\d+), same (\d+), not found (\d+)/.exec(admin.headsFix || '');
    const cf = /fixed (\d+), same (\d+), not found (\d+)(?:, dup (\d+))?/.exec(admin.consFix || '');
    body.innerHTML = `
      ${hf && Date.now() < Date.UTC(2027, 0, 1) ? `<p class="note">Заведующие из штатного списка проверены автоматически: исправлено ${hf[1]}, уже было верно ${hf[2]}${+hf[3] ? `, не найдено в Академии ${hf[3]}${isEditor() ? ' — загрузите список через «Заведующие и аптеки», там видно, кого именно' : ' — их добавляет администратор через «Заведующие и аптеки»'}` : ''}.</p>` : ''}
      ${cf && Date.now() < Date.UTC(2027, 0, 1) ? `<p class="note">Консультанты из списка (отмечены зелёным): роль «консультант» поставлена ${cf[1]}, уже было верно ${cf[2]}${+cf[3] ? `, нет в Академии ${cf[3]}${isEditor() ? ' — загрузите список через «Заведующие и аптеки» и отметьте «Создать учётные записи»' : ' — учётные записи им создаёт администратор через «Заведующие и аптеки»'}` : ''}${+cf[4] ? `; у ${cf[4]} чел. две учётные записи — обе переведены в консультанты, лишнюю можно архивировать` : ''}.</p>` : ''}
      ${isAdmin() && !(admin.telegram && admin.telegram.bot) ? tgAdminPanel(staff, true) : ''}
      <div class="panel admin-events" id="admin-events"${evs.data ? '' : ' hidden'}>${evs.data ? adminEventsHtml() : ''}</div>
      <div class="stats">
        <div class="stat"><b>${staff.length}</b><span>сотрудников</span></div>
        <a class="stat" href="#/visits"><b>${activeWeek}</b><span>заходили за 7 дней · журнал →</span></a>
        <div class="stat"><b>${avg}%</b><span>средний прогресс</span></div>
        <div class="stat"><b>${certs}</b><span>сертификатов выдано</span></div>
      </div>
      <div class="admin-grid">
        <div class="panel">
          <div class="toolbar">
            <input class="search" id="admin-q" type="search" placeholder="Поиск по ФИО, логину, должности" value="${esc(admin.q)}" aria-label="Поиск сотрудников">
            <select id="admin-branch" aria-label="Аптека">
              <option value="">Все аптеки</option>
              ${branches.map((b) => `<option ${b === admin.branch ? 'selected' : ''}>${esc(b)}</option>`).join('')}
            </select>
            <select id="admin-status" aria-label="Статус">
              ${[['all', 'Все статусы'], ['notstarted', 'Не начинали'], ['progress', 'В процессе'], ['done', 'Прошли всё'], ['blocked', 'Заблокированы'], ['archived', `Архив (${archivedN})`]]
                .map(([v, t]) => `<option value="${v}" ${admin.status === v ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
          </div>
          <p class="muted small">Показано: ${list.length} из ${admin.status === 'archived' ? archivedN : admin.users.length - archivedN}${admin.status === 'archived' ? ' · в архиве уволенные сотрудники: вход закрыт, в рейтинги и отчёты не попадают, результаты сохранены' : ''}</p>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>Сотрудник</th><th>Аптека / должность</th><th>Прогресс</th><th>Сертификаты</th><th>Заходил(а)</th><th></th></tr></thead>
              <tbody>${rows || '<tr><td colspan="6" class="muted">Никого не найдено. Добавьте сотрудников кнопкой «+ Сотрудник» или «Импорт списка».</td></tr>'}</tbody>
            </table>
          </div>
        </div>
        <div class="admin-side">
          <div class="panel" id="admin-top">${admin.top ? topHtml(admin.top, true) : '<p class="muted small">Загружаем рейтинг…</p>'}</div>
          <div class="panel">
            <h3>Прогресс по аптекам</h3>
            ${byBranch.length ? `<ul class="branch-list">${byBranch.map((x) => `
              <li><button class="link-btn" data-branch="${esc(x.b)}">${esc(x.b)}</button><small>${x.n} ${plural(x.n, 'сотрудник', 'сотрудника', 'сотрудников')} · ${x.avg}%</small>${progressBar(x.avg)}</li>`).join('')}</ul>`
              : '<p class="muted small">Укажите сотрудникам аптеку — здесь появится сводка.</p>'}
          </div>
          ${isAdmin() && admin.telegram && admin.telegram.bot ? tgAdminPanel(staff) : ''}
          ${isAdmin() ? convAdminPanel() : ''}
          ${isAdmin() ? `<div class="panel">
            <h3>Самостоятельная регистрация</h3>
            <form id="invite-form">
              <div class="field"><label for="invite">Код приглашения</label><input id="invite" name="inviteCode" maxlength="60" value="${esc(admin.inviteCode)}" placeholder="Пусто — регистрация выключена"></div>
              <div class="form-msg"></div>
              <button class="btn btn--ghost btn--sm btn--block">Сохранить</button>
            </form>
            <p class="muted small">Сотрудник открывает «${esc(location.origin + location.pathname)}#/register» и вводит этот код.</p>
          </div>` : ''}
        </div>
      </div>
      <section class="panel quarter-report" id="quarter-report">${quarterHtml()}</section>`;
  }

  // Сводка записей на ближайшие мероприятия
  function adminEventsHtml() {
    const list = evs.data.upcoming.filter((e) => e.startsAt > Date.now() - 3 * 3600e3);
    return `<h3>Записи на мероприятия</h3>
      ${list.length ? `<ul class="admin-ev-list">${list.map((e) => `
        <li><div class="grow"><b>${esc(e.title)}</b><small>${evFull(e.startsAt)}</small></div>
          <span class="admin-ev-count"><b>${e.registered}</b>${e.capacity ? ` из ${e.capacity}` : ''} <small>${plural(e.registered, 'записался', 'записались', 'записались')}</small></span>
          <button class="btn btn--ghost btn--sm" data-ev-list="${e.id}">Список</button></li>`).join('')}</ul>`
        : '<p class="muted small">Ближайших мероприятий нет.</p>'}
      <p class="small" style="margin:12px 0 0"><a href="#/events">Вся афиша →</a></p>`;
  }

  // Настройка Telegram-бота. Пока бот не подключён — заметный блок над сводкой, потом — компактная панель сбоку.
  function tgAdminPanel(staff, top) {
    const t = admin.telegram || {};
    return `<div class="panel${top ? ' tg-setup' : ''}">
            <h3>${top ? '✈️ Подключите Telegram-бота' : 'Telegram-бот'}</h3>
            ${t.bot
              ? `<p class="small">Подключён: <b>@${esc(t.bot)}</b><br><span class="muted">Сотрудников с уведомлениями: ${t.linked} из ${staff.length}</span></p>`
              : '<p class="muted small">Бот присылает сотрудникам новые тесты, анонсы мероприятий и напоминания о записи. В Telegram откройте @BotFather, отправьте /newbot, придумайте имя и адрес бота (должен заканчиваться на bot) — BotFather пришлёт токен. Вставьте его сюда.</p>'}
            <form id="tg-form">
              <div class="field"><label for="tg-token">${t.bot ? 'Новый токен (если меняете бота)' : 'Токен бота'}</label><input id="tg-token" name="token" autocomplete="off" placeholder="123456789:AA…"></div>
              <div class="form-msg"></div>
              <button class="btn ${t.bot ? 'btn--ghost' : 'btn--primary'} btn--sm${top ? '' : ' btn--block'}">${t.bot ? 'Заменить бота' : 'Подключить бота'}</button>
            </form>
          </div>`;
  }

  // Мгновенный запуск конвертера PowerPoint → PDF: токен GitHub (право Actions: Read and write на один репозиторий)
  function convAdminPanel() {
    const on = !!admin.converter;
    return `<div class="panel">
            <h3>Презентации PowerPoint → PDF</h3>
            ${on ? '<p class="small">Подключено: PDF для просмотра появляется через 2–3 минуты после загрузки презентации.</p>'
              : `<p class="muted small">Без этой настройки PDF готовится по расписанию GitHub — иногда через несколько часов. Чтобы PDF появлялся за 2–3 минуты:</p>
            <ol class="small conv-steps">
              <li>Войдите в GitHub и откройте <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">создание токена ↗</a>.</li>
              <li>Token name — «ВИВААКАДЕМИЯ», Expiration — самый долгий срок.</li>
              <li>Repository access — <b>Only select repositories</b> → <b>CV-Inna-Shvets-</b>.</li>
              <li>Permissions → Repository permissions → <b>Actions</b> → <b>Read and write</b>.</li>
              <li>Generate token, скопируйте его (начинается с github_pat_) и вставьте сюда.</li>
            </ol>`}
            <form id="conv-form">
              <div class="field"><label for="conv-token">${on ? 'Новый токен (если прежний истёк)' : 'Токен GitHub'}</label><input id="conv-token" name="token" autocomplete="off" placeholder="github_pat_…"></div>
              <div class="form-msg"></div>
              <button class="btn ${on ? 'btn--ghost' : 'btn--primary'} btn--sm btn--block">${on ? 'Заменить токен' : 'Подключить'}</button>
            </form>
          </div>`;
  }

  // Названия тестов, сданных до запуска Академии: для подсказки при ручном добавлении
  const EXT_TESTS = ['Bioderma — продуктовый подбор и алгоритмы консультации', 'ICON SKIN', 'КРЕЙТ: ортопедические корсеты, бандажи и наколенники',
    'ARAVIA Professional — мочевина, Anti-Acne и Anti-Age', 'MIXIT', 'VOIS', 'Revyline — профессиональная консультация'];
  function userDetail(u, adm) {
    const ext = u.external || [];
    const extRow = (r) => `<li><span>${esc(r.test)}</span><span><span class="badge ${r.passed ? 'badge--done' : 'badge--warn'}">${r.passed ? 'сдан' : 'не сдан'} · ${Math.round(r.score)}%${r.attempts > 1 ? ` · попыток: ${r.attempts}` : ''}</span>${adm ? ` <button type="button" class="btn btn--ghost btn--sm" data-ext-del="${u.id}" data-test="${esc(r.test)}" title="Удалить результат">✕</button>` : ''}</span></li>`;
    const known = Array.from(new Set(EXT_TESTS.concat(admin.users ? admin.users.flatMap((x) => (x.external || []).map((r) => r.test)) : [])));
    const addForm = adm ? `
      <details class="ext-add"><summary class="small">+ Добавить тест, сданный до запуска Академии (по сертификату или скриншоту)</summary>
        <form class="ext-add-form" data-user="${u.id}">
          <div class="field-row">
            <div class="field"><label>Тест</label><input name="test" list="ext-tests-${u.id}" required maxlength="200" placeholder="Например, MIXIT"><datalist id="ext-tests-${u.id}">${known.map((t) => `<option value="${esc(t)}">`).join('')}</datalist></div>
            <div class="field"><label>Результат, %</label><input name="score" type="number" min="0" max="100" step="1" required value="100"></div>
          </div>
          <div class="field-row">
            <div class="field"><label>Дата (если известна)</label><input name="date" type="date"></div>
            <div class="field"><label>№ сертификата / подтверждение</label><input name="cert" maxlength="80" placeholder="VA-…"></div>
          </div>
          <div class="form-msg"></div>
          <button class="btn btn--primary btn--sm">Засчитать тест</button>
          <p class="muted small">Тест засчитается как сданный и сразу пойдёт в рейтинг по обучению. Если такой тест уже есть — результат заменится.</p>
        </form></details>` : '';
    return `<ul class="detail-list">${coursesFor(u).map((c) => {
      const lessons = u.lessons[c.id] || 0;
      const qr = u.quiz[c.id];
      const old = !(qr && qr.passed) && legacyResult(c, u.external);
      const status = old ? `<span class="badge badge--done">сдан до запуска · ${Math.round(old.score)}%</span>`
        : qr && qr.passed
        ? `<span class="badge badge--done">сдан · ${pct(qr.best)}%</span>`
        : qr ? `<span class="badge badge--warn">не сдан · ${pct(qr.best)}% · попыток: ${qr.attempts}</span>`
        : `<span class="badge">уроков ${lessons} из ${c.lessons.length}</span>`;
      return `<li><span>${c.icon} ${esc(c.title)}</span>${status}</li>`;
    }).join('')}</ul>${ext.length ? `
      <p class="small muted ext-admin-title">Тесты до запуска Академии (${ext.filter((r) => r.passed).length} сдано)</p>
      <ul class="detail-list">${ext.map(extRow).join('')}</ul>` : ''}${addForm}`;
  }


  function openUserForm(u) {
    const isNew = !u;
    u = u || { id: 0, name: '', login: '', branch: '', position: '', role: 'user', active: true };
    const branches = Array.from(new Set(admin.users.map((x) => x.branch).filter(Boolean)));
    modal.innerHTML = `
      <form id="user-form" class="modal__body">
        <h2>${isNew ? 'Новый сотрудник' : 'Сотрудник'}</h2>
        <input type="hidden" name="id" value="${u.id}">
        <div class="field"><label for="u-name">Имя и фамилия</label><input id="u-name" name="name" required maxlength="120" value="${esc(u.name)}"></div>
        <div class="field"><label for="u-login">Логин</label><input id="u-login" name="login" required maxlength="120" value="${esc(u.login)}" placeholder="например, ivanova.a или телефон"></div>
        <div class="field-row">
          <div class="field"><label for="u-branch">Аптека / филиал</label><input id="u-branch" name="branch" maxlength="120" list="branch-options" value="${esc(u.branch)}"></div>
          <div class="field"><label for="u-position">Должность</label><input id="u-position" name="position" maxlength="120" value="${esc(u.position)}"></div>
        </div>
        <datalist id="branch-options">${branches.map((b) => `<option value="${esc(b)}">`).join('')}</datalist>
        <div class="field"><label for="u-password">${isNew ? 'Пароль (от 8 символов)' : 'Новый пароль (оставьте пустым, чтобы не менять)'}</label>
          <div class="input-with-btn"><input id="u-password" name="password" type="text" autocomplete="off" ${isNew ? 'required minlength="8"' : ''}><button type="button" class="btn btn--ghost btn--sm" data-genpass>Сгенерировать</button></div></div>
        ${isNew ? '' : `<p class="small muted" style="margin:-6px 0 14px">${u.loginFails
          ? `Неудачных попыток входа: <b>${u.loginFails}</b>, последняя ${formatDateTime(u.lastFailAt)}. Сотрудник доходит до своей учётки, но вводит не тот пароль.`
          : 'Неудачных попыток входа нет. Если сотрудник жалуется, что не может войти, скорее всего, он вводит другой логин.'}${u.lastLogin ? ` Последний вход: ${formatDateTime(u.lastLogin)}.` : ' Ещё ни разу не входил.'}</p>`}
        <div class="field-row">
          <div class="field"><label for="u-role">Роль</label><select id="u-role" name="role">
            <option value="user" ${u.role === 'user' ? 'selected' : ''}>Сотрудник</option>
            <option value="consultant" ${u.role === 'consultant' ? 'selected' : ''}>Консультант — раздел «Для консультантов»: стажировка, бренды, продажи</option>
            <option value="head" ${u.role === 'head' ? 'selected' : ''}>Заведующая аптекой — видит прогресс своей аптеки и обучение для заведующих</option>
            ${isAdmin() ? `            <option value="owner" ${u.role === 'owner' ? 'selected' : ''}>Собственник — обзор всей сети и итоги по кварталам, всё только для просмотра</option>
            <option value="manager" ${u.role === 'manager' ? 'selected' : ''}>Руководитель — только просмотр результатов</option>
            <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Администратор — полный доступ</option>
            <option value="editor" ${u.role === 'editor' ? 'selected' : ''}>Помощник администратора — сотрудники, рейтинги, материалы, афиша; без настроек и удаления</option>
            <option value="demo" ${u.role === 'demo' ? 'selected' : ''}>Демо — показать сайт: интерфейс руководителя, ФИО скрыты, изменить ничего нельзя</option>
            <option value="demo_head" ${u.role === 'demo_head' ? 'selected' : ''}>Демо — заведующая: сайт глазами заведующей указанной аптеки, ФИО сотрудников скрыты, изменить ничего нельзя</option>` : ''}</select></div>
          <label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Доступ разрешён</label>
        </div>
        <div class="form-msg"></div>
        <div class="btn-row">
          <button class="btn btn--primary">Сохранить</button>
          <button type="button" class="btn btn--ghost" data-close>Отмена</button>
        </div>
        ${isNew ? '' : `<div class="danger-zone">
          ${u.archivedAt ? `<button type="button" class="btn btn--primary btn--sm" data-user-archive="${u.id}" data-on="0">Вернуть из архива</button>`
            : `<button type="button" class="btn btn--ghost btn--sm" data-user-archive="${u.id}" data-on="1" title="Сотрудник уволился: вход закроется, результаты сохранятся">В архив (уволен)</button><button type="button" class="btn btn--ghost btn--sm" data-user-archive="${u.id}" data-on="1" data-reason="декрет" title="Декретный отпуск: вход закроется, результаты сохранятся; вернётся — нажмите «Вернуть из архива»">В архив (декрет)</button>`}
          ${isAdmin() ? `<button type="button" class="btn btn--ghost btn--sm" data-user-reset="${u.id}">Сбросить прогресс</button>
          <button type="button" class="btn btn--danger btn--sm" data-user-delete="${u.id}">Удалить</button>` : ''}
        </div>`}
      </form>`;
    modal.showModal();
    modal.querySelector('input[name="name"]').focus();
  }

  function genPassword() {
    const chars = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const buf = new Uint32Array(10);
    crypto.getRandomValues(buf);
    return Array.from(buf, (n) => chars[n % chars.length]).join('');
  }

  function openImport() {
    modal.innerHTML = `
      <form id="import-form" class="modal__body">
        <h2>Импорт сотрудников</h2>
        <p class="muted small">Вставьте список из Excel или загрузите файл CSV. Колонки по порядку: <b>ФИО; логин; аптека; должность; пароль</b>. Пароль можно не указывать — он будет создан автоматически.</p>
        <div class="field"><label for="imp-file">Файл CSV</label><input id="imp-file" type="file" accept=".csv,.txt,text/csv"></div>
        <div class="field"><label for="imp-text">или вставьте строки</label>
          <textarea id="imp-text" name="text" rows="8" placeholder="Иванова Анна;ivanova.a;Аптека №1;Фармацевт&#10;Петров Игорь;petrov.i;Аптека №2;Провизор"></textarea></div>
        <div class="form-msg"></div>
        <div class="btn-row">
          <button class="btn btn--primary">Импортировать</button>
          <button type="button" class="btn btn--ghost" data-close>Отмена</button>
        </div>
      </form>`;
    modal.showModal();
  }

  function parseRows(text) {
    return text.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.replace(/^\uFEFF/, '').trim()).filter(Boolean)
      .map((line) => line.split(line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',').map((s) => s.trim().replace(/^"|"$/g, '')))
      .filter((cols) => !/^(фио|ф\.и\.о\.|имя|name|фамилия.*)$/i.test(cols[0]))
      .map(([name, login, branch, position, password]) => ({ name, login, branch, position, password }));
  }

  function showImportResult(r) {
    const rows = r.created.map((u) => `<li><b>${esc(u.name)}</b> — логин <code>${esc(u.login)}</code>, пароль <code>${esc(u.password)}</code></li>`).join('');
    const skipped = r.skipped.map((s) => `<li>${esc(s.login || '(пусто)')} — ${esc(s.reason)}</li>`).join('');
    modal.innerHTML = `
      <div class="modal__body">
        <h2>Импорт завершён</h2>
        <p>Добавлено: <b>${r.created.length}</b>${r.skipped.length ? `, пропущено: <b>${r.skipped.length}</b>` : ''}.</p>
        ${r.created.length ? `<p class="note">Сохраните логины и пароли сейчас — после закрытия окна пароли больше не будут показаны.</p><ul class="cred-list">${rows}</ul>` : ''}
        ${skipped ? `<details><summary>Пропущенные строки</summary><ul>${skipped}</ul></details>` : ''}
        <div class="btn-row" style="margin-top:16px">
          ${r.created.length ? '<button class="btn btn--primary" data-cred-download>Скачать логины и пароли</button><button class="btn btn--ghost" data-cred-print>Печать по аптекам</button>' : ''}
          <button class="btn btn--ghost" data-close>Закрыть</button>
        </div>
      </div>`;
    modal.lastImport = r.created;
  }

  /* Штатный список из Excel: кто в какой аптеке, должность и кто заведующая (с совмещением аптек) */
  // Заведующие, которые участвуют в рейтинге выполнения плана (консультанты не участвуют никогда)
  function openPlanHeads() {
    const heads = admin.users.filter((u) => u.role === 'head' && !u.archivedAt).sort((a, b) => (a.branch || '').localeCompare(b.branch || '', 'ru', { numeric: true }) || a.name.localeCompare(b.name, 'ru'));
    modal.innerHTML = `
      <form id="planheads-form" class="modal__body">
        <h2>Заведующие в рейтинге плана</h2>
        <p class="muted small">Отметьте заведующих, которые участвуют в рейтинге выполнения плана. Остальные заведующие и все консультанты пропускаются автоматически — даже если они есть в файле от маркетинга. Изменение сразу действует на все загруженные периоды.</p>
        <div class="btn-row" style="margin-bottom:8px"><button type="button" class="btn btn--ghost btn--sm" data-ph-all="1">Отметить всех</button><button type="button" class="btn btn--ghost btn--sm" data-ph-all="0">Снять все</button></div>
        <input class="search" id="ph-q" type="search" placeholder="Поиск по ФИО или аптеке" autocomplete="off" style="margin-bottom:8px">
        <div class="ph-list" style="max-height:50vh;overflow:auto">${heads.map((u) => `<label class="check" data-ph-row="${esc((u.name + ' ' + (u.branch || '')).toLowerCase())}"><input type="checkbox" name="ph" value="${u.id}" ${u.planRating ? 'checked' : ''}> ${esc(u.name)} <small class="muted">· ${esc(u.branch || '—')}</small></label>`).join('') || '<p class="muted">Заведующих пока нет — загрузите штатный список через «Заведующие и аптеки».</p>'}</div>
        <p class="small" id="ph-count"></p>
        <div class="form-msg"></div>
        <div class="btn-row"><button class="btn btn--primary">Сохранить</button><button type="button" class="btn btn--ghost" data-close>Отмена</button></div>
      </form>`;
    const count = () => { modal.querySelector('#ph-count').textContent = `Отмечено: ${modal.querySelectorAll('input[name=ph]:checked').length} из ${heads.length}`; };
    modal.querySelector('#ph-q').addEventListener('input', (e) => {
      const q = e.target.value.trim().toLowerCase();
      modal.querySelectorAll('[data-ph-row]').forEach((l) => { l.hidden = q && !l.dataset.phRow.includes(q); });
    });
    modal.querySelector('.ph-list').addEventListener('change', count);
    modal.querySelectorAll('[data-ph-all]').forEach((b) => b.addEventListener('click', () => {
      modal.querySelectorAll('[data-ph-row]:not([hidden]) input[name=ph]').forEach((c) => { c.checked = b.dataset.phAll === '1'; });
      count();
    }));
    count();
    modal.showModal();
  }

  let staffSync = null;
  function openStaffSync() {
    staffSync = null;
    modal.innerHTML = `
      <form id="staff-form" class="modal__body">
        <h2>Заведующие и аптеки</h2>
        <p class="muted small">Загрузите штатный список Excel: в строке — <b>аптека; должность; ФИО</b> (и примечание: «совмещение а14», «декрет», «уволилась», «была Иванова»). Можно и файл с шапкой: Аптека · Должность · ФИО · Статус · Прежнее ФИО · Роль. Сотрудники находятся по фамилии и имени. Заведующим ставится роль «заведующая» — они увидят результаты своей аптеки (при совмещении — обеих). Сначала покажем, что изменится; ничего не сохранится, пока вы не подтвердите.</p>
        <div class="field"><label for="staff-file">Файл Excel или CSV</label><input id="staff-file" type="file" accept=".xlsx,.xls,.csv,.txt" required></div>
        <div class="form-msg"></div>
        <div class="btn-row"><button class="btn btn--primary">Проверить список</button><button type="button" class="btn btn--ghost" data-close>Отмена</button></div>
      </form>`;
    modal.showModal();
  }
  const staffBranch = (v) => {
    const s0 = String(v || '').replace(/\s+/g, ' ').trim();
    let m = s0.match(/^апт[а-яё]*\s*№?\s*(\d+)/i) || s0.match(/^а\s*(\d+)$/i);
    if (m) return `Аптека №${m[1]}`;
    m = s0.match(/^(?:фп|ф\.\s*п\.?|фармпункт[а-яё]*)\s*№?\s*(\d+)/i);
    if (m) return `ФП №${m[1]}`;
    return s0 ? s0[0].toUpperCase() + s0.slice(1) : '';
  };
  const staffRole = (pos) => (/сет/i.test(pos) ? '' : /завед|^зав\.?\s/i.test(pos) ? 'head' : /консульт/i.test(pos) ? 'consultant' : 'user');
  async function parseStaffFile(file) {
    let rows;
    if (/\.(xlsx|xls)$/i.test(file.name)) {
      await loadXlsx();
      const wb = window.XLSX.read(await file.arrayBuffer(), { type: 'array' });
      rows = window.XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
    } else {
      rows = (await file.text()).replace(/^﻿/, '').split(/\r?\n/).map((l) => l.split(l.includes('\t') ? '\t' : ';'));
    }
    const statusOf = (t) => (/декрет/i.test(t) ? 'decree' : /уволи|уволен/i.test(t) ? 'fired' : '');
    const oldOf = (t, name) => { const m = String(t).match(/(?:был[аи]?|на сайте как)\s*:?\s*([А-ЯЁ][а-яё'-]+)/i); return m ? `${m[1]} ${name.split(' ')[1] || ''}`.trim() : ''; };
    // Режим с шапкой: «Аптека | Должность | ФИО | Статус | Прежнее ФИО | Роль»
    const hi = rows.findIndex((r) => r.some((c) => /^\s*фио\s*$/i.test(String(c))));
    if (hi >= 0) {
      const h = rows[hi].map((c) => String(c).toLowerCase());
      const col = (re) => h.findIndex((c) => re.test(c));
      const C = { br: col(/аптек|подраздел|филиал/), pos: col(/должн/), name: col(/^\s*фио\s*$/), st: col(/статус|примеч/), old: col(/прежн|на сайте/), role: col(/^\s*роль/) };
      const ROLE_IN = { 'заведующая': 'head', 'заведующий': 'head', 'сотрудник': 'user', 'консультант': 'consultant' };
      const v = (r, i) => (i >= 0 ? String(r[i] ?? '').replace(/\s+/g, ' ').trim() : '');
      return rows.slice(hi + 1).map((r) => {
        const name = v(r, C.name).replace(/\s*\/.*$/, '');
        if (!name) return null;
        const pos = v(r, C.pos);
        const position = pos ? pos[0].toUpperCase() + pos.slice(1).toLowerCase() : '';
        const note = v(r, C.st);
        const branch = v(r, C.br).split(/\s*[;,]\s*/).filter(Boolean).map(staffBranch).join('; ');
        return { name, branch, position, role: ROLE_IN[v(r, C.role).toLowerCase()] || staffRole(position), status: statusOf(note), oldName: v(r, C.old) || oldOf(note, name) };
      }).filter(Boolean).reduce((acc, x) => {
        // Один человек в двух строках (заведует одной аптекой, провизор в другой): строка заведующей главнее
        const k = x.name.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я]+/).filter(Boolean).slice(0, 2).join(' ');
        const p = acc.map.get(k);
        if (!p) { acc.map.set(k, x); acc.list.push(x); return acc; }
        const union = () => Array.from(new Set((p.branch + '; ' + x.branch).split('; ').filter(Boolean))).join('; ');
        if (x.role === 'head' && p.role !== 'head') Object.assign(p, { branch: x.branch, position: x.position, role: 'head' });
        else if (x.role === p.role) p.branch = union();
        p.status = p.status || x.status;
        p.oldName = p.oldName || x.oldName;
        return acc;
      }, { map: new Map(), list: [] }).list;
    }
    const POS = /завед|^зав\.?\s|фармацевт|провизор|консульт|помощник|кассир|оператор|санитар|стажер|стажёр/i;
    const BR = /^(апт|фп\s*№?\s*\d|ф\.\s*п|фармпункт|справочн|склад|офис|магазин)/i;
    const people = new Map();
    rows.forEach((r) => {
      const cells = r.map((c) => String(c ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean);
      const pos = cells.find((c) => POS.test(c) && c.split(' ').length <= 5) || '';
      const br = cells.find((c) => c !== pos && BR.test(c)) || '';
      const name = cells.find((c) => c !== pos && c !== br && !/совмещ/i.test(c) && /^[А-ЯЁA-Z][а-яёa-z'-]+\s+[А-ЯЁA-Z]/.test(c)) || '';
      if (!name || !br) return;
      const key = name.toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я]+/).filter(Boolean).slice(0, 2).join(' ');
      const branches = [staffBranch(br)];
      const note = cells.find((c) => /совмещ/i.test(c));
      const extra = cells.filter((c) => c !== name && c !== br && c !== pos).join(' ');
      if (note) { const m = note.match(/совмещ\w*\s+(а|фп)\s*№?\s*(\d+)/i); if (m) branches.push(m[1].toLowerCase() === 'а' ? `Аптека №${m[2]}` : `ФП №${m[2]}`); }
      const position = pos ? pos[0].toUpperCase() + pos.slice(1).toLowerCase() : '';
      const p = people.get(key) || { name: name.replace(/\s*\/.*$/, ''), branches: [], head: [], position: '', role: 'user', status: '', oldName: '' };
      p.status = p.status || statusOf(extra);
      p.oldName = p.oldName || oldOf(extra, p.name);
      const role = staffRole(position);
      branches.forEach((b) => {
        if (!p.branches.includes(b)) p.branches.push(b);
        if (role === 'head' && !p.head.includes(b)) p.head.push(b);
      });
      if (role === 'head' || p.role !== 'head') { p.position = position || p.position; p.role = role; }
      people.set(key, p);
    });
    // Заведующей — только аптеки, которыми она заведует (и совмещение), а не те, где она числится провизором
    return Array.from(people.values()).map((p) => ({ name: p.name, branch: (p.role === 'head' && p.head.length ? p.head : p.branches).join('; '), position: p.position, role: p.role, status: p.status, oldName: p.oldName }));
  }
  const ROLE_RU = { head: 'заведующая', user: 'сотрудник', consultant: 'консультант' };
  function staffChange(c) {
    const f = { name: 'ФИО', branch: 'аптека', position: 'должность', role: 'роль' };
    return Object.keys(c.after).map((k) => `${f[k]}: <s>${esc((k === 'role' ? ROLE_RU[c.before[k]] : c.before[k]) || '—')}</s> → <b>${esc(k === 'role' ? ROLE_RU[c.after[k]] : c.after[k])}</b>`).join(' · ');
  }
  function renderStaffSync(r, done) {
    const heads = staffSync.rows.filter((x) => x.role === 'head');
    const multi = heads.filter((x) => x.branch.includes(';'));
    const toHead = r.changes.filter((c) => c.after.role === 'head').length;
    const li = (arr, fn) => `<ul class="staff-list">${arr.map(fn).join('')}</ul>`;
    modal.innerHTML = `
      <div class="modal__body staff-sync">
        <h2>${done ? 'Список применён' : 'Что изменится'}</h2>
        <p>В файле: <b>${staffSync.rows.length}</b> сотрудников, из них заведующих — <b>${heads.length}</b>${multi.length ? ` (по совмещению две аптеки у ${multi.length})` : ''}.</p>
        <ul class="small">
          <li>${done ? 'Обновлено' : 'Обновить'}: <b>${r.changes.length}</b>${toHead ? ` — в том числе роль «заведующая» получат ${toHead}` : ''}</li>
          <li>Уже всё верно: <b>${r.same}</b></li>
          <li>${done ? 'Создано новых' : 'Нет в Академии'}: <b>${r.created.length}</b></li>
          ${(r.archived || []).length ? `<li>${done ? 'Отправлено в архив' : 'В архив'} (декрет, уволены): <b>${r.archived.length}</b></li>` : ''}
          ${(r.restored || []).length ? `<li>${done ? 'Вернулись' : 'Вернуть'} из декрета: <b>${r.restored.length}</b></li>` : ''}
          ${r.ambiguous.length ? `<li>Не удалось однозначно найти: <b>${r.ambiguous.length}</b></li>` : ''}
          ${r.skipped.length ? `<li>Пропущено: <b>${r.skipped.length}</b></li>` : ''}
        </ul>
        ${multi.length ? `<details open><summary>Заведующие по совмещению</summary>${li(multi, (x) => `<li><b>${esc(x.name)}</b> — ${esc(x.branch)}</li>`)}</details>` : ''}
        ${r.changes.length ? `<details${done ? '' : ' open'}><summary>Изменения (${r.changes.length})</summary>${li(r.changes, (c) => `<li><b>${esc(c.name)}</b><br><small>${staffChange(c)}</small></li>`)}</details>` : ''}
        ${(r.archived || []).length ? `<details${done ? '' : ' open'}><summary>В архив (${r.archived.length}) — вход закроется, результаты сохранятся</summary>${li(r.archived, (c) => `<li><b>${esc(c.name)}</b> — ${esc(c.reason)}${Object.keys(c.after).length ? `<br><small>${staffChange(c)}</small>` : ''}</li>`)}</details>` : ''}
        ${(r.restored || []).length ? `<details${done ? '' : ' open'}><summary>Вернуть из декрета (${r.restored.length}) — вход откроется</summary>${li(r.restored, (c) => `<li><b>${esc(c.name)}</b>${Object.keys(c.after).length ? `<br><small>${staffChange(c)}</small>` : ''}</li>`)}</details>` : ''}
        ${r.created.length ? `<details><summary>${done ? 'Созданы учётные записи' : 'Нет в Академии'} (${r.created.length})</summary>${li(r.created, (c) => `<li><b>${esc(c.name)}</b> · ${esc(c.branch)}${c.role === 'head' ? ' · заведующая' : ''}${c.password ? ` — логин <code>${esc(c.login)}</code>, пароль <code>${esc(c.password)}</code>` : ''}</li>`)}</details>` : ''}
        ${r.ambiguous.length ? `<details><summary>Не удалось однозначно найти (${r.ambiguous.length}) — поправьте вручную</summary>${li(r.ambiguous, (c) => `<li><b>${esc(c.name)}</b> (${esc(c.branch)}): ${c.candidates.map(esc).join('; ')}</li>`)}</details>` : ''}
        ${r.skipped.length ? `<details><summary>Пропущено (${r.skipped.length})</summary>${li(r.skipped, (c) => `<li>${esc(c.name || '(пусто)')} — ${esc(c.reason)}</li>`)}</details>` : ''}
        ${r.missing.length ? `<details><summary>Есть в Академии, но нет в списке (${r.missing.length})</summary><p class="muted small">Их не меняем. Если человек уволился — отправьте в архив в его карточке.</p>${li(r.missing, (c) => `<li>${esc(c.name)} · ${esc(c.branch || '—')}${c.role === 'head' ? ' · заведующая' : ''}</li>`)}</details>` : ''}
        ${done && r.created.length ? '<p class="note">Сохраните логины и пароли сейчас — после закрытия окна пароли больше не будут показаны.</p>' : ''}
        ${done ? '' : `${r.created.length ? '<label class="check"><input type="checkbox" id="staff-create"> Создать учётные записи тем, кого нет в Академии (логин и пароль покажем один раз)</label>' : ''}`}
        <div class="form-msg"></div>
        <div class="btn-row" style="margin-top:16px">
          ${done ? (r.created.length ? '<button class="btn btn--primary" data-cred-download>Скачать логины и пароли</button><button class="btn btn--ghost" data-cred-print>Печать по аптекам</button>' : '')
            : (r.changes.length || r.created.length || (r.archived || []).length || (r.restored || []).length ? '<button class="btn btn--primary" data-staff-apply>Применить</button>' : '')}
          <button class="btn btn--ghost" data-close>${done ? 'Закрыть' : 'Отмена'}</button>
        </div>
      </div>`;
    if (done) modal.lastImport = r.created;
  }

  /* Импорт результатов тестов со старого сайта тестирования */
  function openResultsImport() {
    modal.innerHTML = `
      <form id="results-form" class="modal__body">
        <h2>Импорт результатов тестов</h2>
        <p class="muted small">Файл с результатами тестов, пройденных до запуска Академии. Колонки: <b>логин; тест; результат; верных; всего; статус; дата; попыток; сертификат</b>. Вместо логина можно колонку <b>фио</b> — сотрудник найдётся по фамилии и имени в любом порядке, а рейтинг пересчитается сам. Повторный импорт ничего не дублирует, более высокий балл заменяет прежний.</p>
        <div class="field"><label for="res-file">Файл CSV</label><input id="res-file" type="file" accept=".csv,.txt,text/csv" required></div>
        <div class="form-msg"></div>
        <div class="btn-row"><button class="btn btn--primary">Импортировать</button><button type="button" class="btn btn--ghost" data-close>Отмена</button></div>
      </form>`;
    modal.showModal();
  }

  function parseResults(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
    const head = (lines.shift() || '').toLowerCase().split(';').map((h) => h.trim().replace(/^"|"$/g, ''));
    const at = (name) => head.indexOf(name);
    if ((at('логин') < 0 && at('фио') < 0) || at('тест') < 0 || at('результат') < 0) return null;
    return lines.map((l) => {
      const c = l.split(';').map((v) => v.trim().replace(/^"|"$/g, ''));
      const get = (n) => (at(n) >= 0 ? c[at(n)] || '' : '');
      return {
        login: get('логин'), name: get('фио'), test: get('тест'), score: parseFloat(get('результат').replace('%', '').replace(',', '.')) || 0,
        correct: parseInt(get('верных'), 10) || 0, total: parseInt(get('всего'), 10) || 0,
        passed: /^сдан/i.test(get('статус')), date: get('дата'), attempts: parseInt(get('попыток'), 10) || 1, cert: get('сертификат')
      };
    }).filter((r) => (r.login || r.name) && r.test);
  }

  async function importResults(rows, form) {
    const sum = { added: 0, updated: 0, unchanged: 0, unknown: new Set(), names: new Set(), amb: new Set() };
    for (let i = 0; i < rows.length; i += 400) {
      showFormMsg(form, '');
      form.querySelector('.form-msg').innerHTML = `<p class="muted small">Загружено ${i} из ${rows.length}…</p>`;
      const r = await call('admin_import_results', { rows: rows.slice(i, i + 400) });
      sum.added += r.added; sum.updated += r.updated; sum.unchanged += r.unchanged;
      r.unknownLogins.forEach((l) => sum.unknown.add(l));
      (r.unknownNames || []).forEach((l) => sum.names.add(l));
      (r.ambiguousNames || []).forEach((l) => sum.amb.add(l));
    }
    modal.innerHTML = `
      <div class="modal__body">
        <h2>Результаты загружены</h2>
        <p>Строк в файле: <b>${rows.length}</b>. Добавлено: <b>${sum.added}</b>, обновлено (балл выше прежнего): <b>${sum.updated}</b>, без изменений: <b>${sum.unchanged}</b>.</p>
        ${sum.names.size ? `<details class="note warn"><summary>Не найдены в Академии по ФИО (${sum.names.size}) — строки пропущены</summary><p class="small">${esc(Array.from(sum.names).sort().join('; '))}</p><p class="small muted">Проверьте написание ФИО в карточке сотрудника и загрузите файл ещё раз: уже загруженное не задвоится.</p></details>` : ''}
        ${sum.amb.size ? `<details class="note warn"><summary>Несколько сотрудников с таким ФИО (${sum.amb.size}) — строки пропущены</summary><p class="small">${esc(Array.from(sum.amb).sort().join('; '))}</p></details>` : ''}
        ${sum.unknown.size ? `<p class="note warn">Не найдены на платформе логины (${sum.unknown.size}): ${esc(Array.from(sum.unknown).join(', '))}. Эти строки пропущены.</p>` : ''}
        <p class="muted small">Сотрудники увидят результаты в личном кабинете в блоке «Тесты, пройденные до запуска Академии».</p>
        <div class="btn-row"><button class="btn btn--primary" data-close>Готово</button></div>
      </div>`;
  }

  /* Листы доступа по аптекам: файл с паролями обрабатывается только в браузере */
  let sheets = null;

  function parseCreds(text) {
    const rows = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim())
      .map((line) => line.split(line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',')
        .map((v) => v.trim().replace(/^"|"$/g, '').replace(/""/g, '"')));
    if (!rows.length) return [];
    const head = rows[0].map((h) => h.toLowerCase());
    const col = (re, def) => { const i = head.findIndex((h) => re.test(h)); return i === -1 ? def : i; };
    const hasHead = head.some((h) => /логин|login|пароль|password/.test(h));
    const iName = col(/фио|имя|name/, 0);
    const iLogin = col(/логин|login/, hasHead ? -1 : 1);
    const iPass = col(/пароль|password/, hasHead ? -1 : rows[0].length - 1);
    const iBranch = col(/аптек|филиал|подразд|branch/, -1);
    if (iLogin < 0 || iPass < 0) return [];
    return rows.slice(hasHead ? 1 : 0).map((c) => ({
      name: c[iName] || '', login: (c[iLogin] || '').toLowerCase(), password: c[iPass] || '', branch: iBranch >= 0 ? c[iBranch] || '' : ''
    })).filter((r) => r.login && r.password);
  }

  // Имя файла латиницей: браузеры не всегда принимают кириллицу в имени загрузки
  function translit(text) {
    const map = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
    return text.toLowerCase().split('').map((ch) => (ch in map ? map[ch] : ch)).join('')
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'apteka';
  }

  function groupCreds(list) {
    const byLogin = new Map(admin.users.map((u) => [u.login, u]));
    const groups = new Map();
    list.forEach((r) => {
      const u = byLogin.get(r.login);
      const branch = (u && u.branch) || r.branch || 'Без аптеки';
      if (!groups.has(branch)) groups.set(branch, []);
      groups.get(branch).push({ name: (u && u.name) || r.name, login: r.login, password: r.password });
    });
    return new Map(Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0], 'ru', { numeric: true })));
  }

  function openSheets() {
    modal.innerHTML = `
      <div class="modal__body">
        <h2>Логины по аптекам</h2>
        <p class="muted small">Выберите файл с логинами и паролями, который вы скачали после импорта. Файл обрабатывается только в этом браузере и никуда не отправляется.</p>
        <div class="field"><label for="cred-file">Файл с логинами и паролями (CSV)</label><input id="cred-file" type="file" accept=".csv,.txt,text/csv"></div>
        <div id="sheet-panel"></div>
        <div class="btn-row" style="margin-top:8px"><button class="btn btn--ghost" data-close>Закрыть</button></div>
      </div>`;
    modal.showModal();
  }

  function renderSheetPanel() {
    const panel = document.getElementById('sheet-panel');
    if (!panel) return;
    if (!sheets || !sheets.size) {
      panel.innerHTML = formError('В файле не найдены логины и пароли. Нужен файл, скачанный кнопкой «Скачать логины и пароли» после импорта.');
      return;
    }
    const total = Array.from(sheets.values()).reduce((n, g) => n + g.length, 0);
    panel.innerHTML = `
      <p>Найдено сотрудников: <b>${total}</b>, аптек и подразделений: <b>${sheets.size}</b>.</p>
      <div class="btn-row" style="margin-bottom:14px"><button class="btn btn--primary" data-sheet-print="">Печать / PDF — все аптеки</button></div>
      <ul class="sheet-list">${Array.from(sheets.entries()).map(([b, list], i) => `
        <li><span><b>${esc(b)}</b><small>${list.length} ${plural(list.length, 'сотрудник', 'сотрудника', 'сотрудников')}</small></span>
          <span class="btn-row"><button class="btn btn--ghost btn--sm" data-sheet-print="${i + 1}">Печать</button><button class="btn btn--ghost btn--sm" data-sheet-csv="${i + 1}">CSV</button></span></li>`).join('')}
      </ul>`;
  }

  function sheetHtml(branch, list) {
    const site = location.origin.replace(/^https?:\/\//, '');
    return `
      <section class="sheet">
        <header class="sheet__head">
          <img src="img/logo-vivafarm.svg" alt="" width="92" height="40">
          <div><b>ВИВААКАДЕМИЯ — доступ к обучению</b><span>${esc(branch)} · ${new Date().toLocaleDateString('ru-RU')}</span></div>
        </header>
        <ol class="sheet__steps">
          <li>Откройте сайт <b>${esc(site)}</b> на телефоне или компьютере.</li>
          <li>Введите свой логин и пароль из таблицы ниже.</li>
          <li>Храните пароль в тайне и никому не передавайте. Забыли — обратитесь к руководителю, он задаст новый.</li>
          <li>Откройте <b>Курсы</b>, пройдите уроки и итоговый тест — сертификат появится в личном кабинете.</li>
        </ol>
        <table class="sheet__table">
          <thead><tr><th>№</th><th>ФИО</th><th>Логин</th><th>Пароль</th></tr></thead>
          <tbody>${list.map((u, i) => `<tr><td>${i + 1}</td><td>${esc(u.name)}</td><td>${esc(u.login)}</td><td>${esc(u.password)}</td></tr>`).join('')}</tbody>
        </table>
        <p class="sheet__note">Логин и пароль личные — не передавайте их другим. Вопросы по доступу — к руководителю аптеки.</p>
      </section>`;
  }

  function printSheets(which) {
    const entries = Array.from(sheets.entries());
    const chosen = which ? [entries[Number(which) - 1]] : entries;
    let box = document.getElementById('print-sheets');
    if (!box) { box = document.createElement('div'); box.id = 'print-sheets'; document.body.appendChild(box); }
    box.innerHTML = chosen.map(([b, list]) => sheetHtml(b, list)).join('');
    if (modal.open) modal.close();
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); box.innerHTML = ''; window.removeEventListener('afterprint', done); };
    window.addEventListener('afterprint', done);
    const imgs = Array.from(box.querySelectorAll('img'));
    Promise.all(imgs.map((im) => (im.complete ? 1 : new Promise((r) => { im.onload = im.onerror = r; })))).then(() => window.print());
  }

  /* ───────────── Роутер ───────────── */
  const PUBLIC = ['login', 'register', 'verify'];

  function route() {
    applyRoleCatalog();
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    const [page, id, n] = parts;

    if (mode === 'error') {
      app.innerHTML = `<div class="wrap narrow"><div class="quiz result" style="margin-top:32px"><h2>Платформа временно недоступна</h2><p class="muted">${esc(bootError)}</p></div></div>`;
      document.querySelectorAll('[data-nav]').forEach((a) => { a.hidden = true; });
      return;
    }
    if (mode === 'server' && !user && !PUBLIC.includes(page)) {
      location.replace('#/login');
      return;
    }
    if (mode === 'server' && user && (page === 'login' || page === 'register')) {
      location.replace('#/');
      return;
    }

    const c = id ? findCourse(id) : null;
    let html, nav = page || 'home';

    if (!page) html = viewHome();
    else if (page === 'login' && mode === 'server') html = viewLogin();
    else if (page === 'register' && mode === 'server' && selfRegister) html = viewRegister();
    else if (page === 'courses') html = viewCourses();
    else if (page === 'sales' && mode === 'server') html = viewSales();
    else if (page === 'ortho' && id === 'note') html = viewOrthoNote(decodeURIComponent(n || ''));
    else if (page === 'ortho') html = viewOrtho();
    else if (page === 'revyline' && id === 'garantiya') html = viewRvWarranty();
    else if (page === 'optics') html = viewOptics();
    else if (isShowcase(page)) { html = viewShowcase(page); if (page === 'kreit') nav = 'ortho'; }
    else if (page === 'law') { html = viewLaw({ buh: 'acc', pharm: 'pharm', local: 'local' }[id] || null); }
    else if (page === 'team' && teamReady()) html = viewTeam();
    else if (page === 'profile') html = viewProfile();
    else if (page === 'materials' && mode === 'server') html = viewMaterials();
    else if (page === 'events' && mode === 'server') html = viewEvents();
    else if (page === 'help') html = viewHelp();
    else if (page === 'drugs' && isConsultant()) html = viewNotFound();
    else if (c && isConsultant() && !c.cons && !consOk(c) && ['course', 'lesson', 'quiz', 'certificate'].includes(page)) html = viewNotFound();
    else if (page === 'drugs') html = viewDrugs(id === 'check' ? 'check' : 'search');
    else if (page === 'admin' && canViewAdmin()) html = viewAdmin();
    else if (page === 'owner' && canViewAdmin()) html = viewOwner();
    else if (page === 'visits' && canViewAdmin()) { html = viewVisits(); nav = 'admin'; }
    else if (page === 'verify' && id) html = viewVerify(decodeURIComponent(id));
    else if (page === 'xcert' && id) { html = viewExtCertificate(decodeURIComponent(id)); nav = 'profile'; }
    else if (page === 'heads' && canSeeHeads()) html = viewHeads();
    else if (page === 'mypharmacy' && isHead()) html = viewMyPharmacy();
    else if (page === 'consultants' && canSeeCons()) html = viewConsultants();
    else if (page === 'newbies' && canSeeNewb()) html = viewNewbies();
    else if (c && c.heads && !canSeeHeads() && ['course', 'lesson', 'quiz', 'certificate'].includes(page)) html = viewNotFound();
    else if (c && c.cons && !canSeeCons() && ['course', 'lesson', 'quiz', 'certificate'].includes(page)) html = viewNotFound();
    else if (c && c.newb && !canSeeNewb() && ['course', 'lesson', 'quiz', 'certificate'].includes(page)) html = viewNotFound();
    else if (c && page === 'course') { html = viewCourse(c); nav = c.heads ? 'heads' : c.cons ? 'consultants' : c.newb ? 'newbies' : isOrtho(c) ? 'ortho' : isRevyline(c) ? 'revyline' : isBioderma(c) ? 'bioderma' : isOptics(c) ? 'optics' : 'courses'; }
    else if (c && page === 'lesson') { html = viewLesson(c, parseInt(n, 10)); nav = c.heads ? 'heads' : c.cons ? 'consultants' : c.newb ? 'newbies' : isOrtho(c) ? 'ortho' : isRevyline(c) ? 'revyline' : isBioderma(c) ? 'bioderma' : isOptics(c) ? 'optics' : 'courses'; }
    else if (c && page === 'quiz') { html = viewQuiz(c); nav = c.heads ? 'heads' : c.cons ? 'consultants' : c.newb ? 'newbies' : isOrtho(c) ? 'ortho' : isRevyline(c) ? 'revyline' : isBioderma(c) ? 'bioderma' : isOptics(c) ? 'optics' : 'courses'; }
    else if (c && page === 'certificate') { html = viewCertificate(c); nav = 'profile'; }
    else html = viewNotFound();

    if (page !== 'quiz') quiz = null;
    stopPillars();
    app.innerHTML = html;
    if (!page) { startPillars(); if (mode === 'server' && user) loadTodayExtras(); }
    if (page === 'law') renderLaw();
    if (page === 'courses') renderCourseGrid();
    if (isShowcase(page)) renderShowcase(page);
    // Новогоднее: Дед Мороз выглядывает в «Личном кабинете» (js/winter.js, 15.12–15.01)
    if (window.Winter) { if (page === 'profile') window.Winter.peek(); else window.Winter.hide && window.Winter.hide(); }
    if (page === 'ortho' || (page === 'course' && c)) loadOrthoVideos();
    if (page === 'lesson' || (page === 'ortho' && id === 'note')) labelLessonTables();
    if (page === 'materials' && mode === 'server') { if (mats.list) renderMaterials(); loadMaterials(); }
    if (page === 'sales' && mode === 'server') loadSales(Number(id) || 0);
    if (page === 'mypharmacy' && isHead()) { team.open = null; loadMyPharmacy(); }
    if (page === 'consultants' && canSeeCons()) initConsultants();
    if (page === 'newbies' && canSeeNewb()) initNewbies();
    if (page === 'profile' && mode === 'server') loadProfileSales();
    if (page === 'events' && mode === 'server') { if (evs.data) renderEvents(); loadEvents(); }
    if (page === 'profile' && mode === 'server') renderTgPanel();
    if (page === 'drugs' && !isConsultant()) { if (id === 'check') initCheck(); else initDrugs(); }
    if (page === 'admin' && canViewAdmin()) loadAdmin();
    if (page === 'owner' && canViewAdmin()) loadOwner();
    if (page === 'visits' && canViewAdmin()) { vis.open = null; vis.recentN = 30; loadVisits(); }
    if (page === 'verify' && id) loadVerify(decodeURIComponent(id));

    updateNav(nav);
    visitView();
    const title = app.querySelector('h1');
    document.title = (title && page ? title.textContent + ' — ' : '') + 'ВИВААКАДЕМИЯ — обучение сотрудников Вивафарм';
    window.scrollTo(0, 0);
    app.focus({ preventScroll: true });
  }

  function updateNav(active) {
    const loggedOut = mode === 'server' && !user;
    document.body.classList.toggle('logged-in', !!user && mode !== 'error');
    document.querySelectorAll('[data-nav]').forEach((a) => {
      a.classList.toggle('active', a.dataset.nav === active);
      a.hidden = loggedOut || ((a.dataset.nav === 'admin' || a.dataset.nav === 'owner') && !canViewAdmin()) || (['materials', 'events', 'sales'].includes(a.dataset.nav) && mode !== 'server')
        || (a.dataset.nav === 'drugs' && isConsultant())
        || (a.dataset.nav === 'mypharmacy' && !isHead()) || (a.dataset.nav === 'heads' && !canSeeHeads()) || (a.dataset.nav === 'consultants' && !canSeeCons()) || (a.dataset.nav === 'newbies' && !canSeeNewb());
    });
    document.querySelector('.nav-logout').hidden = !(mode === 'server' && user);
    document.getElementById('nav').classList.remove('open');
    document.querySelector('.menu-btn').setAttribute('aria-expanded', 'false');
  }

  /* ───────────── События ───────────── */
  function setBusy(form, busy) {
    form.querySelectorAll('button').forEach((b) => { b.disabled = busy; });
  }
  function showFormMsg(form, msg) {
    const box = form.querySelector('.form-msg');
    if (box) box.innerHTML = msg ? formError(msg) : '';
  }

  app.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;

    if (t.dataset.pillarBtn) {
      stopPillars();
      activatePillar(Number(t.dataset.pillarBtn));
      return;
    }
    if (t.dataset.lawSec) {
      law.sec = t.dataset.lawSec; law.cat = null;
      if (!t.dataset.keepQ) law.q = '';
      app.innerHTML = viewLaw(); renderLaw();
      return;
    }
    if (t.dataset.lawCat !== undefined) { law.cat = t.dataset.lawCat || null; renderLaw(); return; }
    if (t.dataset.lawHint) {
      law.q = t.dataset.lawHint;
      const box = document.getElementById('law-q'); box.value = law.q; renderLaw(); box.focus();
      return;
    }
    if (t.dataset.teamTopic) {
      teamTopic = teamTopic === t.dataset.teamTopic ? null : t.dataset.teamTopic;
      app.innerHTML = viewTeam();
      return;
    }
    if (t.dataset.drugForm !== undefined) { drugs.form = t.dataset.drugForm; renderDrugs(); return; }
    if (t.dataset.ixAdd) { ixAdd(t.dataset.ixAdd); return; }
    if (t.dataset.ixDel !== undefined) { ix.items.splice(Number(t.dataset.ixDel), 1); renderCheck(); return; }
    if (t.hasAttribute('data-ix-clear')) { ix.items = []; renderCheck(); return; }
    if (t.hasAttribute('data-ev-new')) { openEventForm(null); return; }
    if (t.dataset.evEdit) { openEventForm(evs.data.upcoming.concat(evs.data.past).find((x) => x.id === Number(t.dataset.evEdit))); return; }
    if (t.dataset.evList) { openEventList(Number(t.dataset.evList)); return; }
    if (t.dataset.evDelete) {
      const e = evs.data.upcoming.concat(evs.data.past).find((x) => x.id === Number(t.dataset.evDelete));
      if (!e || !confirm(`Удалить «${e.title}» вместе со списком записавшихся?`)) return;
      try { await call('admin_event_delete', { id: e.id }); toast('Мероприятие удалено'); await loadEvents(); } catch (err) { toast(err.message); }
      return;
    }
    if (t.dataset.evReg) {
      t.disabled = true;
      try {
        const on = t.dataset.on === '1';
        const r = await call('event_register', { id: Number(t.dataset.evReg), on });
        if (on) {
          const ev = (evs.data ? evs.data.upcoming : []).find((x) => x.id === Number(t.dataset.evReg));
          modal.innerHTML = `<div class="modal__body"><h2>Вы записаны ✓</h2>
            ${ev ? `<p><b>${esc(ev.title)}</b><br><span class="muted">${evFull(ev.startsAt)}${ev.place ? ' · ' + esc(ev.place) : ''}</span></p>` : ''}
            <p class="note"><b>${EVENT_CANCEL_NOTE}</b></p>
            ${r.telegram ? '<p class="muted small">Подтверждение пришло в Telegram, накануне бот напомнит о мероприятии.</p>' : ''}
            <div class="btn-row"><button type="button" class="btn btn--primary" data-close>Понятно</button></div></div>`;
          modal.showModal();
        } else toast(r.telegram ? 'Запись отменена. Сообщение пришло в Telegram' : 'Запись отменена');
        if (document.getElementById('home-event')) await loadHomeEvent(); else await loadEvents();
      } catch (err) { toast(err.message); t.disabled = false; }
      return;
    }
    if (t.hasAttribute('data-tg-link')) { connectTelegram(); return; }
    if (t.hasAttribute('data-install') && installPrompt) {
      installPrompt.prompt();
      try { await installPrompt.userChoice; } catch (err) { /* закрыли окно */ }
      installPrompt = null;
      renderInstallCard();
      return;
    }
    if (t.hasAttribute('data-install-dismiss')) {
      try { localStorage.setItem('viva-install-dismissed', '1'); } catch (err) { /* без хранилища */ }
      renderInstallCard();
      return;
    }
    if (t.hasAttribute('data-tg-unlink')) {
      try { await call('tg_unlink', {}); toast('Уведомления отключены'); renderTgPanel(); } catch (err) { toast(err.message); }
      return;
    }
    if (t.dataset.matCat) {
      mats.cat = t.dataset.matCat;
      renderMaterials();
      return;
    }
    if (t.hasAttribute('data-mat-new')) { openMaterialForm(null); return; }
    if (t.dataset.teamPharm !== undefined) {
      team.pharm = t.dataset.teamPharm;
      team.open = null;
      renderMyPharmacy();
      return;
    }
    if (t.hasAttribute('data-team-xlsx')) {
      if (!team.users) return;
      const list = teamList();
      const ph = pharmLabels(team.branch);
      await downloadXlsx(`viva-academy-${translit(team.pharm || ph.join('-'))}.xlsx`, {
        title: `Обучение: ${team.pharm || andList(ph)}`, subtitle: `на ${new Date().toLocaleDateString('ru-RU')} · сотрудников: ${list.length}`,
        head: ['Сотрудник', 'Должность', 'Аптека', 'Прогресс, %', 'Тесты сданы', 'Не сдано', 'Несданные тесты', 'Последний визит'],
        rows: list.map((u) => [u.name, u.position || '', u.pharm, u.progress, `${u.certs} из ${u.total}`, u.missing.length, u.missing.map((c) => c.title).join('; '), formatDateTime(u.lastLogin)]),
        widths: [30, 18, 14, 11, 11, 9, 60, 16], rowHeight: 30, landscape: true
      });
      return;
    }
    if (t.dataset.visDays) { vis.days = Number(t.dataset.visDays); vis.open = null; vis.recentN = 30; loadVisits(); return; }
    if (t.dataset.visShow) {
      vis.show = t.dataset.visShow;
      app.querySelectorAll('[data-vis-show]').forEach((b) => { if (b.closest('.filters')) b.setAttribute('aria-pressed', String(b.dataset.visShow === vis.show)); });
      renderVisitsPeople();
      if (!t.closest('.filters')) document.getElementById('vis-people-sec').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (t.dataset.visPharm) {
      vis.pharm = t.dataset.visPharm;
      const sel = document.getElementById('vis-pharm');
      if (sel) sel.value = vis.pharm;
      renderVisitsPeople();
      document.getElementById('vis-people-sec').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (t.dataset.visOpen) { visOpen(Number(t.dataset.visOpen)); return; }
    if (t.hasAttribute('data-vis-more')) { vis.recentN += 50; renderVisits(); return; }
    if (t.hasAttribute('data-vis-xlsx')) { if (vis.data) await visXlsx(); return; }
    if (t.dataset.teamOpen) {
      const id = Number(t.dataset.teamOpen);
      team.open = team.open === id ? null : id;
      renderMyPharmacy();
      return;
    }
    if (t.hasAttribute('data-q-csv')) {
      const rows = quarterRows(admin.qtr);
      downloadCsv(`viva-academy-kvartal-${admin.qtr}.csv`, [['ФИО', 'Логин', 'Аптека / филиал', 'Должность', 'Квартал', 'Сдано за квартал', 'Не сдано', 'Всего тестов', 'Непройденные тесты']]
        .concat(rows.map(({ u, missing, passedQ, total }) => [u.name, u.login, u.branch, u.position, quarterLabel(admin.qtr), passedQ, missing.length, total, missing.map((c) => c.title).join('; ')])));
      return;
    }
    if (t.dataset.salesTab) { sales.tab = t.dataset.salesTab; renderSales(); return; }
    if (t.dataset.salesPeriod) { loadSales(Number(t.dataset.salesPeriod)); return; }
    if (t.dataset.salesCsv === 'sellers' && sales.data && sales.data.sellers) {
      const r = sales.data;
      const all = r.sellers.all;
      const lost = all.filter((x) => x.linked === false).length;
      const isPct = r.period.kind === 'pct';
      try {
        await downloadXlsx(`viva-academy-prodavcy-${translit(r.period.title).slice(0, 40)}.xlsx`, {
          title: `Рейтинг выполнения плана · ${r.period.title}`,
          subtitle: `Сотрудников: ${all.length}${lost ? ` · не найдены в Академии: ${lost} (выделены цветом — ФИО в файле не совпало с ФИО в Академии, продажи в личном кабинете они не видят)` : ' · все найдены в Академии'}`,
          head: isPct ? ['Место', 'Сотрудник', 'Отметка', 'Аптека', 'Выполнение плана'] : ['Место', 'Сотрудник', 'Отметка', 'Аптека', 'План, уп.', 'Факт, уп.', '% по количеству', 'Итоговый %', 'Выполнено групп'],
          rows: all.map((x) => (isPct ? [x.place, x.name, x.linked === false ? 'не найден' : '', x.branch, pct1(x.pctAvg)] : [x.place, x.name, x.linked === false ? 'не найден' : '', x.branch, x.plan, x.fact, pct1(x.pctQty), pct1(x.pctAvg), x.done])),
          mark: all.map((x) => x.linked === false),
          widths: isPct ? [7, 34, 12, 50, 16] : [7, 34, 12, 44, 10, 10, 13, 11, 11], rowHeight: 30, landscape: true,
        });
      } catch (err) { toast('Не удалось подготовить файл. Проверьте интернет и попробуйте ещё раз.'); }
      return;
    }
    if (t.dataset.salesCsv === 'pharmsum' && sales.data && sales.data.pharmBoard) {
      const r = sales.data;
      downloadCsv(`viva-academy-apteki-${translit(r.period.title).slice(0, 40)}.csv`, [['Место', 'Аптека', 'Сотрудников', 'Количество, шт.', 'Сумма, руб.', 'Период']]
        .concat(r.pharmBoard.map((x) => [x.place, x.name, x.people, x.qty, x.amount, r.period.title])));
      return;
    }
    if (t.dataset.salesCsv === 'pharm' && sales.data && sales.data.pharmacies) {
      const r = sales.data;
      if (r.period.kind === 'pct') {
        downloadCsv(`viva-academy-apteki-${translit(r.period.title).slice(0, 40)}.csv`, [['Место', 'Аптека', 'Адрес', 'Выполнение плана', 'Период']]
          .concat(r.pharmacies.map((x) => [x.place, x.short, x.address, pct1(x.pctAvg), r.period.title])));
        return;
      }
      downloadCsv(`viva-academy-apteki-${translit(r.period.title).slice(0, 40)}.csv`, [['Место', 'Аптека', 'Адрес', 'Фармацевтов', 'План, уп.', 'Факт, уп.', '% с перевыполнением', '% по количеству', 'Итоговый %', 'Период']]
        .concat(r.pharmacies.map((x) => [x.place, x.short, x.address, x.pharmacists, x.plan, x.fact, pct1(x.pctOver), pct1(x.pctQty), pct1(x.pctAvg), r.period.title])));
      return;
    }
    if (t.dataset.salesCsv === 'people' && sales.data && sales.data.all) {
      const r = sales.data;
      const lost = r.all.filter((x) => x.linked === false).length;
      try {
        await downloadXlsx(`viva-academy-prodazhi-${translit(r.period.title).slice(0, 40)}.xlsx`, {
          title: `Продажи сотрудников · ${r.period.title}`,
          subtitle: `Сотрудников: ${r.all.length}${lost ? ` · не найдены в Академии: ${lost} (выделены цветом — ФИО в файле не совпало с ФИО в Академии)` : ' · все найдены в Академии'}`,
          head: ['Место', 'Сотрудник', 'Отметка', 'Аптека', 'Акций', 'Количество, шт.', 'Сумма, руб.'],
          rows: r.all.map((x) => [x.place, x.name, x.linked === false ? 'не найден' : '', x.branch, x.promoCount, x.qty, x.amount]),
          mark: r.all.map((x) => x.linked === false),
          widths: [7, 34, 12, 44, 8, 14, 14], rowHeight: 30, landscape: true,
        });
      } catch (err) { toast('Не удалось подготовить файл. Проверьте интернет и попробуйте ещё раз.'); }
      return;
    }
    if (t.dataset.salesDelete) {
      if (!confirm(`Удалить итоги выполнения плана за «${sales.data.period.title}»?`)) return;
      try { await call('admin_sales_delete', { id: Number(t.dataset.salesDelete) }); toast('Период удалён'); await loadSales(0); } catch (err) { toast(err.message); }
      return;
    }
    if (t.hasAttribute('data-conv-kick')) {
      t.disabled = true;
      try { await call('admin_conv_kick', {}); toast('Конвертер запущен — PDF будет готов через 2–3 минуты. Обновите страницу.'); }
      catch (err) { toast(err.message); t.disabled = false; }
      return;
    }
    if (t.hasAttribute('data-ortho-new')) { openMaterialForm(null, { category: 'ortho', brand: 'Крейт' }); return; }
    if (t.dataset.matEdit) { openMaterialForm(mats.list.find((m) => m.id === Number(t.dataset.matEdit))); return; }
    if (t.dataset.matDelete) {
      const m = mats.list.find((x) => x.id === Number(t.dataset.matDelete));
      if (!m || !confirm(`Удалить «${m.title}»? Файл будет удалён с сервера.`)) return;
      try {
        await call('admin_material_delete', { id: m.id });
        toast('Материал удалён');
        await loadMaterials();
      } catch (err) { toast(err.message); }
      return;
    }
    if (t.dataset.rv) {
      const [key, g] = t.dataset.rv.split(':');
      showState[key] = g;
      renderShowcase(key);
      if (t.closest('.rvs')) { const f = document.querySelector('.rv-filters'); if (f) f.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      return;
    }
    if (t.dataset.cat) {
      filter.cat = t.dataset.cat;
      document.querySelectorAll('.chip').forEach((ch) => ch.setAttribute('aria-pressed', ch.dataset.cat === filter.cat));
      renderCourseGrid();
    } else if (t.dataset.complete) {
      const [cid, i] = t.dataset.complete.split(':');
      t.disabled = true;
      try {
        await markLesson(findCourse(cid), parseInt(i, 10));
        location.hash = t.dataset.next;
      } catch (err) {
        t.disabled = false;
        toast(err.message);
      }
    } else if (t.dataset.answer !== undefined) {
      answer(findCourse(quiz.id), parseInt(t.dataset.answer, 10));
    } else if (t.hasAttribute('data-qnext')) {
      const c = findCourse(quiz.id);
      quiz.i++;
      quiz.answered = false;
      if (quiz.i >= c.quiz.length) {
        await finishQuiz(c);
      } else {
        app.innerHTML = viewQuiz(c);
        app.querySelector('.option').focus();
      }
    } else if (t.dataset.retry) {
      startQuiz(findCourse(t.dataset.retry));
      app.innerHTML = viewQuiz(findCourse(t.dataset.retry));
    } else if (t.hasAttribute('data-talon-print')) {
      const form = document.getElementById(t.getAttribute('data-talon-print'));
      if (form) form.classList.add('talon--print');
      document.body.classList.add('print-talon');
      window.print();
      setTimeout(() => { document.body.classList.remove('print-talon'); if (form) form.classList.remove('talon--print'); }, 500);
    } else if (t.hasAttribute('data-print')) {
      window.print();
    } else if (t.id === 'reset') {
      if (confirm('Удалить весь прогресс, результаты тестов и сертификаты в этом браузере?')) {
        state = { lessons: {}, quiz: {} };
        saveLocal();
        route();
        toast('Прогресс сброшен');
      }
    } else if (t.dataset.admin === 'new') {
      openUserForm(null);
    } else if (t.dataset.admin === 'import') {
      openImport();
    } else if (t.dataset.admin === 'planheads') {
      openPlanHeads();
    } else if (t.dataset.admin === 'staff') {
      openStaffSync();
    } else if (t.dataset.admin === 'results') {
      openResultsImport();
    } else if (t.dataset.admin === 'sales') {
      openSalesImport();
    } else if (t.dataset.admin === 'sheets') {
      sheets = null;
      openSheets();
    } else if (t.dataset.userEdit) {
      openUserForm(admin.users.find((u) => u.id === Number(t.dataset.userEdit)));
    } else if (t.dataset.extDel) {
      if (!confirm(`Удалить результат «${t.dataset.test}»? Он перестанет учитываться в рейтинге.`)) return;
      call('admin_ext_result', { id: Number(t.dataset.extDel), test: t.dataset.test, del: true })
        .then(() => { toast('Результат удалён'); return loadAdmin(); }).catch((err) => toast(err.message));
    } else if (t.dataset.userOpen) {
      const uid = Number(t.dataset.userOpen);
      admin.open = admin.open === uid ? null : uid;
      renderAdmin();
    } else if (t.dataset.branch !== undefined) {
      admin.branch = admin.branch === t.dataset.branch ? '' : t.dataset.branch;
      renderAdmin();
    }
  });

  app.addEventListener('mouseover', (e) => {
    const g = e.target.closest && e.target.closest('.pl-g');
    if (g) { stopPillars(); activatePillar(Number(g.dataset.pillar)); }
  });

  app.addEventListener('input', (e) => {
    if (e.target.id === 'law-q') {
      law.q = e.target.value;
      clearTimeout(renderLaw.timer);
      renderLaw.timer = setTimeout(renderLaw, 150);
      return;
    }
    if (e.target.id === 'drug-q') {
      drugs.q = e.target.value;
      clearTimeout(drugs.timer);
      drugs.timer = setTimeout(renderDrugs, 200);
      return;
    }
    if (e.target.id === 'mat-q') {
      mats.q = e.target.value;
      renderMaterials();
      return;
    }
    if (e.target.id === 'vis-q') {
      vis.q = e.target.value;
      clearTimeout(renderVisitsPeople.timer);
      renderVisitsPeople.timer = setTimeout(renderVisitsPeople, 150);
      return;
    }
    if (e.target.classList.contains('search') && e.target.id !== 'admin-q') {
      filter.q = e.target.value;
      renderCourseGrid();
    } else if (e.target.id === 'admin-q') {
      admin.q = e.target.value;
      renderAdmin();
      const box = document.getElementById('admin-q');
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
  });

  // «Глазок» в полях пароля: показать введённые символы вместо точек и снова скрыть
  const EYE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.8 10.8 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7c1.9 0 3.5-.6 4.9-1.4"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
  function addPwToggles(root) {
    root.querySelectorAll('input[type="password"]:not([data-pw])').forEach((inp) => {
      inp.setAttribute('data-pw', '');
      const wrap = document.createElement('span');
      wrap.className = 'pw-wrap';
      inp.parentNode.insertBefore(wrap, inp);
      wrap.appendChild(inp);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pw-eye';
      btn.setAttribute('aria-label', 'Показать пароль');
      btn.setAttribute('aria-pressed', 'false');
      btn.innerHTML = EYE;
      btn.addEventListener('click', () => {
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        btn.innerHTML = show ? EYE_OFF : EYE;
        btn.setAttribute('aria-label', show ? 'Скрыть пароль' : 'Показать пароль');
        btn.setAttribute('aria-pressed', String(show));
        inp.focus();
      });
      wrap.appendChild(btn);
    });
  }
  new MutationObserver(() => addPwToggles(document)).observe(document.body, { childList: true, subtree: true });
  addPwToggles(document);

  // Форма мероприятия: настройки рассылки видны, когда отмечено «Разослать в Telegram»
  modal.addEventListener('change', (e) => {
    if (!e.target.hasAttribute('data-ev-announce')) return;
    const fs = modal.querySelector('.ev-send');
    if (fs) fs.hidden = !e.target.checked;
  });

  app.addEventListener('change', (e) => {
    if (e.target.dataset && e.target.dataset.ixForm !== undefined) {
      const it = ix.items[Number(e.target.dataset.ixForm)];
      if (it) { it.form = e.target.value; renderCheck(); }
      return;
    }
    if (e.target.id === 'vis-pharm') { vis.pharm = e.target.value; renderVisitsPeople(); return; }
    if (e.target.id === 'admin-branch') { admin.branch = e.target.value; renderAdmin(); }
    if (e.target.id === 'admin-status') { admin.status = e.target.value; renderAdmin(); }
    if (e.target.id === 'q-period' || e.target.id === 'q-branch') {
      if (e.target.id === 'q-period') admin.qtr = e.target.value; else admin.qBranch = e.target.value;
      const box = document.getElementById('quarter-report');
      if (box) box.innerHTML = quarterHtml();
    }
  });

  async function handleSubmit(e) {
    const form = e.target;
    const f = form.elements;
    // form.id перекрывается полем name="id", поэтому читаем атрибут
    const formId = form.getAttribute('id');
    e.preventDefault();
    if (form.classList.contains('ext-add-form')) {
      setBusy(form, true);
      try {
        await call('admin_ext_result', { id: Number(form.dataset.user), test: f.test.value, score: Number(f.score.value), date: f.date.value, cert: f.cert.value });
        toast('Тест засчитан, рейтинг пересчитан');
        await loadAdmin();
      } catch (err) { showFormMsg(form, err.message); }
      setBusy(form, false);
      return;
    }
    showFormMsg(form, '');
    setBusy(form, true);
    try {
      if (formId === 'login-form') {
        const r = await call('login', { login: f.login.value, password: f.password.value });
        user = r.user;
        applyProgress(r.progress);
        await refreshStats();
        location.hash = '#/';
        return;
      }
      if (formId === 'register-form') {
        const r = await call('register', {
          code: f.code.value, name: f.name.value, branch: f.branch.value,
          position: f.position.value, login: f.login.value, password: f.password.value
        });
        user = r.user;
        applyProgress(r.progress);
        await refreshStats();
        toast('Кабинет создан. Добро пожаловать!');
        location.hash = '#/';
        return;
      }
      if (formId === 'name-form') {
        const name = f.name.value.trim().slice(0, 80);
        if (!name) throw new Error('Укажите имя и фамилию.');
        if (mode === 'server') {
          const r = await call('profile', {
            name,
            branch: f.branch ? f.branch.value : user.branch,
            position: f.position ? f.position.value : user.position
          });
          user = r.user;
        } else {
          user.name = name;
          saveLocal();
        }
        if (/^#\/(certificate|xcert)/.test(location.hash)) route();
        toast('Данные сохранены');
      }
      if (formId === 'password-form') {
        await call('password', { old: f.old.value, new: f.new.value });
        form.reset();
        toast('Пароль изменён');
      }
      if (formId === 'invite-form') {
        await call('admin_settings', { inviteCode: f.inviteCode.value.trim() });
        admin.inviteCode = f.inviteCode.value.trim();
        toast(admin.inviteCode ? 'Регистрация по коду включена' : 'Самостоятельная регистрация выключена');
      }
      if (formId === 'planheads-form') {
        const ids = Array.from(form.querySelectorAll('input[name=ph]:checked')).map((c) => Number(c.value));
        await call('admin_plan_heads', { ids });
        modal.close();
        toast(`Сохранено: в рейтинге плана ${ids.length} ${plural(ids.length, 'заведующая', 'заведующие', 'заведующих')}`);
        await loadAdmin();
        return;
      }
      if (formId === 'user-form') {
        await call('admin_user_save', {
          id: Number(f.namedItem('id').value), name: f.name.value, login: f.login.value, branch: f.branch.value,
          position: f.position.value, password: f.password.value,
          role: f.role.value, active: f.active.checked
        });
        modal.close();
        toast('Сохранено');
        await loadAdmin();
      }
      if (formId === 'results-form') {
        const file = document.getElementById('res-file').files[0];
        const rows = file ? parseResults(await file.text()) : null;
        if (!rows || !rows.length) throw new Error('В файле не найдены колонки «логин», «тест», «результат» или строки с результатами.');
        await importResults(rows, form);
        await loadAdmin();
        return;
      }
      if (formId === 'ix-form') {
        ixAdd(f[0].value);
        f[0].value = '';
        f[0].focus();
        return;
      }
      if (formId === 'event-form') {
        const r = await call('admin_event_save', {
          id: Number(f.id.value) || 0, title: f.title.value, speaker: f.speaker.value, local: f.local.value,
          duration: Number(f.duration.value) || 0, place: f.place.value, capacity: Number(f.capacity.value) || 0,
          link: f.link.value.trim(), description: f.description.value, announce: f.announce.checked,
          note: f.note.value.trim(), withLink: f.withLink.checked, audience: f.audience.value
        });
        if (r.noLink) toast('Сохранено. Ссылка не вставлена: поле «Ссылка для подключения» пустое');
        modal.close();
        if (!r.noLink) toast(r.sent ? `Сохранено. Сообщение отправлено: ${r.sent}` : f.announce.checked ? 'Сохранено. Отправлять некому: никто из получателей не подключил Telegram' : 'Сохранено');
        await loadEvents();
        return;
      }
      if (formId === 'sales-form' && modal.sales && (modal.sales.pct || (modal.sales.pharm && modal.sales.pharm.people))) {
        const report = modal.sales.pct ? { pct: true, pharmacies: modal.sales.pct.pharmacies, people: modal.sales.pct.people } : { people: modal.sales.pharm.people, groups: modal.sales.pharm.groups };
        const r = await call('admin_sales_import', { title: f.title.value.trim(), report, all: !!(f.all && f.all.checked), replace: !!f.replace.checked, announce: !!f.announce.checked });
        modal.innerHTML = `<div class="modal__body"><h2>Итоги выполнения плана загружены</h2>
          <p>Сотрудников: <b>${r.people}</b>, найдено в Академии: <b>${r.matched}</b>.${r.groups ? ` Товарных групп: <b>${r.groups}</b>.` : ''} Аптек в рейтинге: <b>${r.pharmacies}</b>.</p>
          ${r.unmatchedCount ? `<p class="note">Не найдены среди сотрудников: <b>${r.unmatchedCount}</b>. Они есть в рейтинге, но не увидят свои продажи в личном кабинете. Проверьте, совпадают ли ФИО в файле и в Академии.</p>
            <details><summary>Кто не найден</summary><ul class="small">${r.unmatched.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : '<p class="muted small">Все сотрудники из файла найдены.</p>'}
          ${(r.excluded || []).length ? `<p class="note">Не участвуют в рейтинге: <b>${r.excluded.length}</b> — консультанты и заведующие, не отмеченные в «Заведующие в рейтинге плана», пропущены автоматически.</p>
            <details><summary>Кто пропущен</summary><ul class="small">${r.excluded.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}
          ${r.noBranch ? `<p class="note">У ${r.noBranch} ${plural(r.noBranch, 'сотрудника', 'сотрудников', 'сотрудников')} не удалось определить аптеку — они есть в рейтинге выполнения плана, но не входят в рейтинг аптек.</p>` : ''}
          <div class="btn-row" style="margin-top:16px"><a class="btn btn--primary" href="#/sales" data-close>Открыть рейтинг</a><button class="btn btn--ghost" data-close>Закрыть</button></div></div>`;
        if (location.hash.startsWith('#/sales')) loadSales(r.id);
        return;
      }
      if (formId === 'sales-form' && modal.sales && modal.sales.pharm) {
        const { pharmacies, groups } = modal.sales.pharm;
        const r = await call('admin_sales_import', { title: f.title.value.trim(), report: { pharmacies, groups }, replace: !!f.replace.checked, announce: !!f.announce.checked });
        modal.innerHTML = `<div class="modal__body"><h2>Рейтинг аптек загружен</h2>
          <p>Аптек: <b>${r.pharmacies}</b>, товарных групп: <b>${r.groups}</b>. Аптек, где в Академии есть сотрудники с указанной аптекой: <b>${r.withStaff}</b>.</p>
          ${r.withStaff < r.pharmacies ? '<p class="note">Сотрудник видит результат своей аптеки, если в профиле в поле «Аптека» указано, например, «Аптека №7» или «ФП №55». Остальным будет подсказка, как это исправить.</p>' : ''}
          <div class="btn-row" style="margin-top:16px"><a class="btn btn--primary" href="#/sales" data-close>Открыть рейтинг</a><button class="btn btn--ghost" data-close>Закрыть</button></div></div>`;
        if (location.hash.startsWith('#/sales')) loadSales(r.id);
        return;
      }
      if (formId === 'sales-form') {
        const rows = salesRows();
        if (!modal.sales) throw new Error('Выберите файл Excel.');
        if (!rows.length) throw new Error('Не найдено строк с продажами: проверьте, какие колонки выбраны.');
        const r = await call('admin_sales_import', { title: f.title.value.trim(), rows, replace: !!f.replace.checked, announce: !!f.announce.checked });
        showSalesResult(r);
        if (location.hash.startsWith('#/sales')) loadSales(r.id);
        return;
      }
      if (formId === 'conv-form') {
        const token = f.token.value.trim();
        if (!token) throw new Error('Вставьте токен GitHub (начинается с github_pat_).');
        await call('admin_conv_setup', { token });
        toast('Конвертер подключён — PDF будут готовиться за 2–3 минуты');
        await loadAdmin();
        return;
      }
      if (formId === 'tg-form') {
        const token = f.token.value.trim();
        if (!token) throw new Error('Вставьте токен от @BotFather.');
        const r = await call('admin_tg_setup', { token });
        toast(`Бот @${r.bot} подключён`);
        await loadAdmin();
        return;
      }
      if (formId === 'material-form') {
        const data = {
          id: Number(f.id.value) || 0, title: f.title.value, brand: f.brand.value,
          category: f.category.value, description: f.description.value, course: f.course.value, link: f.link ? f.link.value.trim() : '',
          announce: !!(f.announce && f.announce.checked)
        };
        if (!data.id && !data.link) {
          const file = f.file.files[0];
          if (!file) throw new Error('Выберите файл (PDF, PowerPoint, видео) или вставьте ссылку на видео.');
          const pr = form.querySelector('#mat-progress');
          data.upload = await uploadPdf(file, (p) => { pr.textContent = `Загружено ${p}% из ${fileSize(file.size)}…`; });
          data.name = file.name;
          pr.textContent = 'Сохраняем…';
        }
        await call('admin_material_save', data);
        modal.close();
        toast(data.id ? 'Изменения сохранены' : data.link || /\.(mp4|m4v|mov|webm)$/i.test(data.name || '') ? 'Видео добавлено' : 'Материал загружен');
        await loadMaterials();
        return;
      }
      if (formId === 'staff-form') {
        const rows = await parseStaffFile(document.getElementById('staff-file').files[0]);
        if (!rows.length) throw new Error('В файле не найдено строк «аптека; должность; ФИО».');
        staffSync = { rows };
        renderStaffSync(await call('admin_staff_sync', { rows, dry: true }), false);
        return;
      }
      if (formId === 'import-form') {
        const file = document.getElementById('imp-file').files[0];
        const text = (file ? await file.text() : '') + '\n' + f.text.value;
        const rows = parseRows(text);
        if (!rows.length) throw new Error('Список пуст.');
        const r = await call('admin_import', { rows });
        showImportResult(r);
        await loadAdmin();
      }
    } catch (err) {
      showFormMsg(form, err.message);
    } finally {
      setBusy(form, false);
    }
  }

  app.addEventListener('submit', handleSubmit);
  modal.addEventListener('submit', handleSubmit);

  modal.addEventListener('change', async (e) => {
    if (e.target.id !== 'cred-file' || !e.target.files[0]) return;
    sheets = groupCreds(parseCreds(await e.target.files[0].text()));
    renderSheetPanel();
  });

  modal.addEventListener('click', async (e) => {
    if (e.target === modal) { modal.close(); return; }
    const t = e.target.closest('button');
    if (!t) return;
    if (t.hasAttribute('data-close')) {
      modal.close();
    } else if (t.dataset.sheetPrint !== undefined) {
      printSheets(t.dataset.sheetPrint);
    } else if (t.dataset.sheetCsv) {
      const [b, list] = Array.from(sheets.entries())[Number(t.dataset.sheetCsv) - 1];
      downloadCsv(`viva-academy-${translit(b)}.csv`, [['ФИО', 'Логин', 'Пароль']].concat(list.map((u) => [u.name, u.login, u.password])));
    } else if (t.dataset.evCsv) {
      // Список для распечатки: рамки, широкая колонка «Подпись», альбомный лист, шапка таблицы на каждой странице
      const base = `viva-academy-zapis-${translit(modal.eventName || '').slice(0, 50).replace(/-+$/, '')}`;
      const head = ['№', 'ФИО', 'Аптека', 'Мероприятие', 'Подпись'];
      const rows = modal.peopleList.map((p, i) => [i + 1, p.name, p.branch || '', modal.eventTitle || '', '']);
      t.disabled = true;
      try {
        await downloadXlsx(base + '.xlsx', { title: modal.eventName || 'Мероприятие', subtitle: `${modal.eventWhen || ''} · записались: ${rows.length}`, head, rows, widths: [5, 34, 30, 34, 30], rowHeight: 32, landscape: true });
      } catch (err) {
        downloadCsv(base + '.csv', [head].concat(rows)); // нет связи с библиотекой — хотя бы CSV
      }
      t.disabled = false;
    } else if (t.hasAttribute('data-staff-apply')) {
      const create = !!(modal.querySelector('#staff-create') || {}).checked;
      t.disabled = true;
      try {
        renderStaffSync(await call('admin_staff_sync', { rows: staffSync.rows, create }), true);
        await loadAdmin();
      } catch (err) {
        showFormMsg(modal.querySelector('.modal__body'), err.message);
        t.disabled = false;
      }
    } else if (t.hasAttribute('data-genpass')) {
      modal.querySelector('#u-password').value = genPassword();
    } else if (t.hasAttribute('data-cred-download')) {
      downloadCsv('viva-academy-logins.csv', [['ФИО', 'Аптека', 'Логин', 'Пароль']].concat(modal.lastImport.map((u) => [u.name, u.branch || '', u.login, u.password])));
    } else if (t.hasAttribute('data-cred-print')) {
      sheets = groupCreds(modal.lastImport.map((u) => ({ name: u.name, login: u.login, password: u.password, branch: u.branch || '' })));
      printSheets('');
    } else if (t.dataset.userArchive) {
      const on = t.dataset.on === '1';
      if (on && !confirm(`Отправить сотрудника в архив${t.dataset.reason ? ' (декрет)' : ''}? Вход для него закроется, из рейтингов и отчётов он пропадёт, а все результаты и сертификаты сохранятся. Вернуть можно в любой момент.`)) return;
      try {
        await call('admin_user_archive', { id: Number(t.dataset.userArchive), on, reason: t.dataset.reason || '' });
        modal.close();
        toast(on ? 'Сотрудник в архиве' : 'Сотрудник возвращён из архива');
        await loadAdmin();
      } catch (err) { toast(err.message); }
    } else if (t.dataset.userReset) {
      if (!confirm('Сбросить весь прогресс и сертификаты этого сотрудника?')) return;
      try {
        await call('admin_reset_progress', { id: Number(t.dataset.userReset) });
        modal.close();
        toast('Прогресс сброшен');
        await loadAdmin();
      } catch (err) { toast(err.message); }
    } else if (t.dataset.userDelete) {
      if (!confirm('Удалить сотрудника и все его результаты? Это действие нельзя отменить.')) return;
      try {
        await call('admin_delete', { id: Number(t.dataset.userDelete) });
        modal.close();
        toast('Сотрудник удалён');
        await loadAdmin();
      } catch (err) { toast(err.message); }
    }
  });

  document.addEventListener('click', (e) => { if (e.target.closest('.prof-logout')) document.querySelector('.nav-logout').click(); });
  document.querySelector('.nav-logout').addEventListener('click', async () => {
    try {
      const r = await call('logout', {});
      csrf = r.csrf;
    } catch (e) { /* всё равно выходим */ }
    user = null;
    state = { lessons: {}, quiz: {} };
    location.hash = '#/login';
  });

  /* Меню на мобильных */
  const menuBtn = document.querySelector('.menu-btn');
  menuBtn.addEventListener('click', () => {
    const open = document.getElementById('nav').classList.toggle('open');
    menuBtn.setAttribute('aria-expanded', open);
  });

  /* Тема */
  const root = document.documentElement;
  try {
    const saved = localStorage.getItem('viva-theme');
    if (saved) root.dataset.theme = saved;
  } catch (e) { /* нет доступа к хранилищу */ }
  document.querySelector('.theme-btn').addEventListener('click', () => {
    const dark = root.dataset.theme
      ? root.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    root.dataset.theme = dark ? 'light' : 'dark';
    try { localStorage.setItem('viva-theme', root.dataset.theme); } catch (e) { /* ignore */ }
  });

  /* ───────────── Инструкция по сайту: слайды, при первом заходе и по кнопке «?» ───────────── */
  const GUIDE_STAFF = [
    { t: "Добро пожаловать в ВИВААКАДЕМИЮ", x: "Учебная платформа для фармацевтов и провизоров Вивафарм: курсы и тесты, сертификаты, ортопедия, витрины брендов, справочники, афиша и рейтинги. За несколько минут покажем, как всем этим пользоваться." },
    { t: "Вход в личный кабинет", x: "Логин и пароль выдаёт Анна Гольша. Введите их и нажмите «Войти». Сохраните пароль: новый без необходимости не выдаётся, сами пароли сотрудники не меняют." },
    { t: "Главная страница", x: "После входа — ваш прогресс и курс, который стоит продолжить, место в рейтинге, ближайшее мероприятие и новинки сайта. Все разделы — в меню слева, на телефоне — внизу экрана и под кнопкой меню." },
    { t: "Курсы и уроки", x: "В «Курсах» — все программы по направлениям и поиск. Откройте курс и проходите уроки по порядку: пройденные отмечаются сами. В уроках — таблицы, схемы и иллюстрированные кейсы из жизни аптеки." },
    { t: "Итоговый тест", x: "В конце курса — тест из 20 вопросов. Чтобы сдать, нужно от 80% правильных ответов. Не получилось — повторите уроки и пройдите снова: количество попыток не ограничено." },
    { t: "Сертификат", x: "За сданный тест — именной сертификат. Распечатайте его или сохраните в PDF. У каждого сертификата есть номер для проверки подлинности. Все ваши сертификаты — в личном кабинете." },
    { t: "Для новых фармацевтов", x: "Если вы только пришли в Вивафарм — начните отсюда: план стажировки по дням, курсы с тестами, самопроверка и бланки. Официально стажировку отмечает наставник." },
    { t: "Ортопедия и витрина Крейт", x: "Раздел «Ортопедия»: пять блоков с уроками и тестами, конспекты видео и презентации Крейт. Под шапкой — витрина Крейт: фото изделий, отличия моделей, ссылка на урок и пять правил продажи ортопедии." },
    { t: "Витрины брендов", x: "Bioderma, Revyline, MIXIT, VOIS и Крейт — с фотографиями товаров, подсказками для консультации и кнопкой «В уроке». Покажите фото покупателю и выберите вместе. Фильтры сверху — по группам товаров." },
    { t: "Гарантия Revyline", x: "В витрине Revyline — страница «Гарантия и брак»: как отличить заводской брак от ошибки эксплуатации, куда звонить за консультацией, гарантийный талон Вивафарм и акт приёма прибора — всё печатается." },
    { t: "Материалы и нормативная база", x: "«Материалы» — презентации и видео брендов и тренингов, открываются прямо на сайте. «Нормативная база» — законы и приказы ПМР: напишите вопрос своими словами, и сайт покажет, где искать ответ." },
    { t: "Справочник МНН", x: "Введите действующее вещество или название препарата — покажем, что о нём сказано в курсах, какие препараты есть в каталоге Вивафарм, и откроем инструкцию. Во второй вкладке — проверка взаимодействий." },
    { t: "Афиша: записывайтесь на мероприятия", x: "Все тренинги, вебинары и встречи анонсируются в «Афише». Увидели анонс — нажмите «Записаться». Записались, но не сможете прийти — нажмите «Отменить запись» и обязательно сообщите Анне Гольше." },
    { t: "Подключите Telegram-бот", x: "Бот сразу сообщит о новом мероприятии, напомнит о записи накануне и перед началом, расскажет о новых курсах, материалах и итогах рейтингов. Личный кабинет → «Подключить Telegram» → в боте «Старт»." },
    { t: "Рейтинги", x: "Три вкладки: «Обучение» — по результатам тестов, «Рейтинг выполнения плана» и «Аптеки» — по выполнению плана акций. Рейтинг продаж обновляется два раза в месяц." },
    { t: "Личный кабинет", x: "Ваш прогресс, сертификаты, продажи по акциям и Telegram. Проверьте ФИО и аптеку (например, «Аптека №7»): по ним заведующая видит ваши результаты, а сайт находит ваши продажи. Что-то неверно — сообщите Анне Гольше." },
    { t: "На телефоне и помощь", x: "Сайт можно установить на телефон как приложение — подсказка есть на главной. Инструкция всегда под кнопкой «?» в правом нижнем углу и в меню «Инструкция». Успешного обучения!" },
  ];
  const GUIDE_HEAD = [
    { t: "Инструкция для заведующих", x: "У заведующей всё то же, что у фармацевта, и ещё два раздела: «Моя аптека» — результаты обучения ваших сотрудников, и «Информация для заведующих» — ваши курсы с тестами." },
    { t: "Моя аптека", x: "Откройте «Моя аптека» в меню. Сверху — сводка: сколько сотрудников, сколько сдали все тесты, средний прогресс и кто заходил на сайт за последние 7 дней." },
    { t: "Сотрудники аптеки", x: "В таблице — все фармацевты и провизоры вашей аптеки: прогресс, сколько тестов сдано, сколько не сдано и когда человек заходил. Сверху — те, у кого больше всего несданных тестов." },
    { t: "Курсы сотрудника", x: "Нажмите на имя — откроются все курсы сотрудника: какие тесты сданы и на сколько процентов, какие не сданы и сколько было попыток, сколько уроков пройдено. Видны и тесты, сданные до запуска Академии." },
    { t: "Если у вас две аптеки", x: "Если вы заведуете двумя аптеками по совмещению, раздел называется «Мои аптеки». Кнопками сверху смотрите обе аптеки вместе или каждую отдельно; в таблице есть колонка «Аптека»." },
    { t: "Отчёт в Excel", x: "«Скачать в Excel» — файл по вашим сотрудникам: должность, прогресс, сколько тестов сдано и полный список несданных тестов у каждого. Удобно для планёрки и плана обучения." },
    { t: "Отчёт по итогам квартала", x: "Внизу страницы — отчёт за квартал: кто какие тесты не сдал к концу квартала. Выберите квартал, раскройте список несданных тестов или скачайте отчёт в Excel." },
    { t: "Информация для заведующих", x: "Ваши курсы по управлению аптекой: команда и менеджмент, экономика, ассортимент и запасы, маркетинг, план и продажи, стандарты обслуживания, порядок в аптеке. В каждом — уроки и тест; они входят в ваш прогресс." },
    { t: "Рейтинги и продажи", x: "В «Рейтингах» — место вашей аптеки и ваших сотрудников по выполнению плана акций и по обучению. Данные о продажах обновляются два раза в месяц." },
    { t: "Если кого-то нет в списке", x: "Сотрудник попадает в «Мою аптеку», когда в его карточке указана ваша аптека. Нет человека, ошибка в аптеке или забыт пароль — напишите Анне Гольше: она добавит сотрудника или поправит карточку." },
  ];
  const GUIDE_ADMIN = [
    { t: "Кабинет руководителя", x: "В разделе «Руководителю» — вся картина обучения: сотрудники, кто заходил за неделю, средний прогресс и сертификаты. Руководство видит всё и выгружает отчёты, администратор ещё и вносит изменения." },
    { t: "Обзор сети", x: "«Обзор сети» — вся академия на одной странице: обучение по кварталам, аптеки, сильные и слабые темы, продажи и мероприятия. Цифры считаются по всем аптекам." },
    { t: "Сотрудники и их прогресс", x: "Ищите по ФИО или логину, фильтруйте по аптеке и статусу: не начинали, в процессе, прошли всё. Нажмите на имя — откроются уроки, результаты тестов и сертификаты сотрудника." },
    { t: "Аптеки и топ-10", x: "Справа — топ-10 фармацевтов по результатам тестов и прогресс каждой аптеки. Нажмите на аптеку, чтобы оставить в таблице только её сотрудников." },
    { t: "Новый сотрудник и архив", x: "«+ Сотрудник»: ФИО, логин, аптека (например, «Аптека №7»), должность и роль. Пароль — кнопкой «Сгенерировать». Уволился — «В архив»: вход закроется, результаты сохранятся." },
    { t: "Импорт списка и логины по аптекам", x: "«Импорт списка» добавляет сразу многих: ФИО; логин; аптека; должность; пароль. Сразу после импорта скачайте логины и пароли и распечатайте листы по аптекам." },
    { t: "Заведующие и аптеки", x: "«Заведующие и аптеки»: загрузите штатный список Excel (аптека, должность, ФИО). Сайт покажет, что изменится — аптека, должность, роль «заведующая» — и сохранит только после «Применить». Совмещение двух аптек учитывается." },
    { t: "Что видит заведующая", x: "После этого у заведующих появляется «Моя аптека»: прогресс каждого фармацевта и провизора, сданные и несданные тесты, Excel и отчёт за квартал. Чтобы человек попал в список, в его карточке должна быть указана аптека." },
    { t: "Мероприятия и записи", x: "В «Афише» — «+ Мероприятие»: тема, спикер, дата, место или ссылка, число мест. Кто записался — видно в кабинете; список выгружается в Excel для печати." },
    { t: "Материалы", x: "«+ Загрузить презентацию»: PDF, PowerPoint или видео, либо ссылка на Google Диск или YouTube. PowerPoint сайт сам превращает в PDF, чтобы он открывался на любом телефоне." },
    { t: "Telegram-бот", x: "Подключите бота в кабинете руководителя: токен выдаёт @BotFather. Бот сообщает о новых тестах и мероприятиях и напоминает о записи." },
    { t: "Рейтинг выполнения плана", x: "«Рейтинги» → «+ Загрузить продажи» и выберите бланк руководства. Сайт сам распознает аптеки или сотрудников, посчитает выполнение плана и покажет, кого не нашёл." },
    { t: "Отчёты и демо-доступ", x: "«Журнал посещений» — кто и когда заходил на сайт, сколько времени провёл, кто не заходил ни разу (по аптекам, с выгрузкой в Excel). «Выгрузить в Excel» — полный отчёт по сотрудникам. Внизу кабинета — отчёт за квартал. Чтобы показать сайт посторонним, создайте пользователя с ролью «Демо»: ФИО скрыты, изменить ничего нельзя." },
    { t: "Где найти инструкции", x: "Три инструкции — для фармацевтов, для заведующих и для руководства — в меню «Инструкция», у каждой есть видео. Отправьте сотрудникам и заведующим их видео: так они быстрее освоятся." }
  ];
  // Три инструкции: для фармацевтов (guide/), для заведующих (guide/head/) и для руководства (guide/admin/)
  const GUIDES = {
    staff: { slides: GUIDE_STAFF, dir: 'guide/', video: 'guide/vivaacademy-instrukciya.mp4', pdf: 'guide/vivaacademy-instrukciya.pdf', label: 'для фармацевтов', done: 'Начать обучение', minutes: 5 },
    head: { slides: GUIDE_HEAD, dir: 'guide/head/', video: 'guide/head/vivaacademy-zaveduyushchim.mp4', pdf: 'guide/head/vivaacademy-zaveduyushchim.pdf', label: 'для заведующих', done: 'Готово', minutes: 3 },
    admin: { slides: GUIDE_ADMIN, dir: 'guide/admin/', video: 'guide/admin/vivaacademy-rukovoditelyu.mp4', pdf: 'guide/admin/vivaacademy-rukovoditelyu.pdf', label: 'для руководства', done: 'Готово', minutes: 4 }
  };
  const guideSrc = (i, ext) => `${GUIDES[guide.deck].dir}s${String(i + 1).padStart(2, '0')}.${ext}?v=${window.APP_VERSION || ''}`;
  const guide = { i: 0, deck: 'staff' };
  const GUIDE = () => GUIDES[guide.deck].slides;
  function guideRender() {
    const s = GUIDE()[guide.i];
    const last = guide.i === GUIDE().length - 1;
    modal.innerHTML = `
      <div class="modal__body guide" role="group" aria-roledescription="слайд" aria-label="Инструкция ${GUIDES[guide.deck].label}">
        <div class="guide__media"><img src="${guideSrc(guide.i, 'jpg')}" alt="${esc(s.t)} — экран сайта" width="1440" height="900"></div>
        <div class="guide__text">
          <small class="muted">Инструкция ${GUIDES[guide.deck].label} · шаг ${guide.i + 1} из ${GUIDE().length}</small>
          <h2>${esc(s.t)}</h2>
          <p>${esc(s.x)}</p>
        </div>
        <div class="guide__dots" aria-hidden="true">${GUIDE().map((_, k) => `<button type="button" tabindex="-1" class="${k === guide.i ? 'is-on' : ''}" data-guide-go="${k}"></button>`).join('')}</div>
        <div class="guide__nav">
          <button type="button" class="btn btn--ghost btn--sm" data-guide-prev ${guide.i ? '' : 'disabled'}>← Назад</button>
          ${last ? `<button type="button" class="btn btn--primary btn--sm" data-guide-close autofocus>${GUIDES[guide.deck].done}</button>` : '<button type="button" class="btn btn--primary btn--sm" data-guide-next autofocus>Далее →</button>'}
        </div>
        <p class="guide__foot small"><span><a href="${GUIDES[guide.deck].video}" target="_blank" rel="noopener">Видео (mp4)</a> · <a href="${GUIDES[guide.deck].pdf}" target="_blank" rel="noopener" download>PDF</a></span><button type="button" class="link-btn" data-guide-close>Закрыть</button></p>
      </div>`;
    const f = modal.querySelector('[autofocus]'); if (f && modal.open) f.focus({ preventScroll: true });
  }
  function openGuide(start, deck) {
    guide.deck = GUIDES[deck] ? deck : 'staff';
    guide.i = start || 0;
    guideRender();
    modal.classList.add('modal--guide');
    modal.addEventListener('close', () => { modal.classList.remove('modal--guide'); }, { once: true });
    if (!modal.open) modal.showModal();
    try { localStorage.setItem('viva-guide-seen', '1'); } catch (e) { /* нет хранилища */ }
  }
  // Страница «Инструкция»: презентация для фармацевтов, для руководителей — вторая
  function viewHelp() {
    const card = (k, title, text) => {
      const g = GUIDES[k];
      return `<section class="panel help-card">
        <img src="${g.dir}s01.jpg?v=${window.APP_VERSION || ''}" alt="" width="1440" height="900" loading="lazy">
        <div><h2>${title}</h2><p class="muted">${text}</p>
          <div class="btn-row"><button class="btn btn--primary btn--sm" data-guide-open="${k}">▶ Смотреть презентацию</button><a class="btn btn--ghost btn--sm" href="${g.video}" target="_blank" rel="noopener">Видео (mp4)</a><a class="btn btn--ghost btn--sm" href="${g.pdf}" target="_blank" rel="noopener" download>PDF для печати</a></div>
          <details class="small"><summary>${g.slides.length} шагов · около ${g.minutes} минут</summary><ol class="help-steps">${g.slides.map((s, i) => `<li><button class="link-btn" data-guide-open="${k}" data-guide-start="${i}">${esc(s.t)}</button></li>`).join('')}</ol></details>
        </div></section>`;
    };
    return `
      <div class="wrap">
        <div class="crumbs"><a href="#/">Главная</a> / Инструкция</div>
        <div class="section__head"><div><h1 style="margin:0">Как пользоваться сайтом</h1>
          <p>Короткие презентации с экранами сайта: листайте кнопкой «Далее» или стрелками на клавиатуре. У каждой инструкции есть видео и PDF — их удобно отправить в общий чат или распечатать. Инструкция для фармацевтов всегда открывается и по кнопке «?» в правом нижнем углу.</p></div></div>
        <div class="help-grid">
          ${card('staff', 'Для фармацевтов и провизоров', 'Вход, курсы и тесты, сертификаты, раздел для новых фармацевтов, «Ортопедия» и витрины брендов Revyline, MIXIT, VOIS и Крейт, гарантия Revyline, материалы, справочник МНН, афиша и Telegram-бот, рейтинги и личный кабинет.')}
          ${isHead() || canViewAdmin() ? card('head', 'Для заведующих', '«Моя аптека»: прогресс каждого фармацевта и провизора, сданные и несданные тесты, две аптеки по совмещению, выгрузка в Excel, отчёт за квартал, курсы для заведующих и рейтинги.') : ''}
          ${canViewAdmin() ? card('admin', 'Для руководства', 'Кабинет руководителя и обзор сети, сотрудники и аптеки, импорт и архив, «Заведующие и аптеки» из штатного списка, мероприятия, материалы, Telegram-бот, рейтинг продаж, отчёты и демо-доступ.') : ''}
        </div>
      </div>`;
  }

  modal.addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t || !modal.classList.contains('modal--guide')) return;
    const go = (k) => { guide.i = Math.max(0, Math.min(GUIDE().length - 1, k)); guideRender(); };
    if (t.hasAttribute('data-guide-next')) go(guide.i + 1);
    else if (t.hasAttribute('data-guide-prev')) go(guide.i - 1);
    else if (t.dataset.guideGo) go(Number(t.dataset.guideGo));
    else if (t.hasAttribute('data-guide-close')) modal.close();
  });
  document.addEventListener('keydown', (e) => {
    if (!modal.open || !modal.classList.contains('modal--guide') || e.target.closest('input, textarea')) return;
    if (e.key === 'ArrowRight' && guide.i < GUIDE().length - 1) { e.preventDefault(); modal.querySelector('[data-guide-next]').click(); }
    if (e.key === 'ArrowLeft' && guide.i > 0) { e.preventDefault(); modal.querySelector('[data-guide-prev]').click(); }
  });
  document.addEventListener('click', (e) => { const g = e.target.closest('[data-guide-open]'); if (g) { e.preventDefault(); openGuide(Number(g.dataset.guideStart) || 0, g.dataset.guideOpen || 'staff'); } });
  // Первый заход в этом браузере — показываем инструкцию сами (не поверх сертификата и проверки подлинности)
  function maybeFirstGuide() {
    let seen = false;
    try { seen = !!localStorage.getItem('viva-guide-seen'); } catch (e) { seen = true; }
    const page = location.hash.replace(/^#\/?/, '').split('/')[0];
    if (seen || modal.open || ['verify', 'certificate', 'xcert'].includes(page) || mode === 'error') return;
    setTimeout(() => { if (!modal.open) openGuide(0); }, 700);
  }

  window.addEventListener('hashchange', route);
  boot().then(route).then(maybeFirstGuide);
  // Установка на телефон как приложение (нужен service worker; он ничего не кэширует)
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
