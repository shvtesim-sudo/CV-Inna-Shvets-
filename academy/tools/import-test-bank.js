// Превращает пакет тестов Вивафарм (tools/test-bank.json) в курсы Академии: js/data-viva.js.
// Запуск:  node tools/import-test-bank.js && node tools/build-answers.js
// В test-bank.json номер правильного варианта — с 1 (correctOption), в курсах — с 0.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const bank = JSON.parse(fs.readFileSync(path.join(__dirname, 'test-bank.json'), 'utf8'));

// id теста → название в Академии (совпадает с названием в импорте прежних результатов) и иконка
const META = {
  revyline_25: ['Revyline — профессиональная консультация', '🪥'],
  solution_selling_vivafarm: ['Solution Selling и архитектура решений VivaFarm', '💼'],
  seborrhea: ['Себорея, себорейный дерматит, кетоконазол 2% и триаж выпадения волос', '🧴'],
  hair_length: ['Активы и формулы для длины волос', '💇'],
  hair_consultation: ['Себорея, перхоть и выпадение волос: консультация за первым столом', '💆'],
  tylol_anzibel: ['Один день из жизни фармацевта: Tylol и Anzibel', '🤒'],
  siddhayu_natures_only: ['Siddhayu и Natures Only', '🌿'],
  orvi_first_table: ['Сезон ОРВИ у первого стола ВиваФарм', '🤧'],
  melatonin: ['Мелатонин в аптечной практике', '🌙'],
  retinol: ['Ретинол: от состава до грамотной консультации', '✨'],
  autumn_blues: ['Осенняя хандра у первого стола', '🍂']
};

// Иллюстрированные кейсы (случаи у первого стола в картинках) (картинки в academy/comics/): показываются в начале урока курса
const COMICS = {
  melatonin: {
    title: 'Иллюстрированный кейс: почему мелатонин переводит часы, а не усыпляет',
    minutes: 4,
    pages: [
      'Покупатель Артём, 24 года, просит мелатонин посильнее: не может уснуть в 23:00 уже несколько месяцев. Провизор Елена Викторовна сначала спрашивает, как он спит в выходные без будильника. В выходные он засыпает в три ночи и спит до одиннадцати, в будни встаёт в семь. Вывод: сон не сломан, внутренние часы (циркадные ритмы) идут позже, а мелатонин — не кнопка выключения.',
      'Миф: мелатонин принудительно отключает мозг. Реальность: он работает как переводчик стрелок. С темнотой мозг шлёт сигнал биологической ночи и через рецепторы MT1 (снижает бодрость) и MT2 (сдвигает часы) переводит ритм. Яркий свет экрана перебивает сигнал темноты. Мелатонин, выпитый в три ночи, может сдвинуть часы ещё дальше назад.',
      'Почему одним помогает, а другим почти нет — зависит от задачи. Обычная бессонница (Ferracioli-Oda, 2013): засыпание быстрее на 7 минут, общий сон плюс 8 минут — в жизни эффект почти незаметен. Задержка фазы сна (Sletten, 2018): 0,5 мг за 1 час до сна плюс режим — начало сна на 34 минуты раньше. Это перенос старта сна, а не скорость засыпания.',
      'Можно ли сразу выпить 10 мг? Высокие дозы чаще дают утреннюю разбитость, головную боль и головокружение; без режима и света часы возвращаются обратно. В исследовании Sletten мелатонин работал только вместе с чётким расписанием сна. По одному ответу у прилавка диагноз не ставят — схему сдвига часов подбирает врач.',
      'Покупатель понимает: покупать наугад самый сильный мелатонин нет смысла. Провизор даёт дневник сна на 1–2 недели — будни и выходные, свет и кофеин, — чтобы помочь врачу. Итог: мелатонин не выключает свет в голове, а подаёт сигнал ночи для перевода часов. Сначала узнай, куда идут внутренние часы, потом настраивай время.'
    ]
  }
};

const comicHtml = (id) => {
  const c = COMICS[id];
  if (!c) return '';
  const n = c.pages.length;
  return `
<h3>${esc(c.title)}</h3>
<p>Случай у первого стола в ${n} иллюстрациях. Нажмите на страницу, чтобы открыть её крупно.</p>
${c.pages.map((alt, i) => `<figure class="comic"><a href="comics/${id}-${i + 1}.webp" target="_blank" rel="noopener"><img src="comics/${id}-${i + 1}.webp" alt="${esc(alt)}" width="1600" height="900" loading="lazy"></a><figcaption>Страница ${i + 1} из ${n}</figcaption></figure>`).join('\n')}
<h3>Конспект</h3>`;
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const courses = bank.tests.map((t) => {
  const meta = META[t.id];
  if (!meta) throw new Error('Нет названия для теста ' + t.id + ' — добавьте его в META');
  const [title, icon] = meta;
  // Конспект: пояснения к вопросам, сгруппированные по темам в порядке появления
  const topics = new Map();
  t.questions.forEach((q) => {
    const k = q.topic || 'Ключевые положения';
    if (!topics.has(k)) topics.set(k, []);
    if (q.explanation) topics.get(k).push(q.explanation);
  });
  const html = `${comicHtml(t.id)}
<p>Ключевые положения тренинга «${esc(title)}». Прочитайте конспект перед итоговым тестом: для сертификата нужно ответить верно не меньше чем на ${t.passingPercentage}% вопросов.</p>
${Array.from(topics).map(([k, items]) => `<h3>${esc(k)}</h3>
<ul>${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`).join('\n')}`;
  const takeaways = Array.from(topics.values()).map((items) => items[0]).filter(Boolean).slice(0, 3);
  return {
    id: t.id,
    title,
    short: t.description,
    category: 'viva',
    level: 'Базовый',
    icon,
    legacy: title,
    lessons: [{ title: COMICS[t.id] ? 'Иллюстрированный кейс и конспект перед тестом' : 'Конспект перед тестом', minutes: Math.max(5, Math.round(t.questions.length * 0.6)) + (COMICS[t.id] ? COMICS[t.id].minutes : 0), html, takeaways }],
    quiz: t.questions.map((q) => {
      if (q.options.length < 2 || q.correctOption < 1 || q.correctOption > q.options.length) {
        throw new Error(`${t.id}, вопрос ${q.number}: неверный номер правильного ответа`);
      }
      return { q: q.text, options: q.options, correct: q.correctOption - 1, explain: q.explanation || '' };
    })
  };
});

const out = `// Сгенерировано tools/import-test-bank.js из tools/test-bank.json — не редактируйте вручную.
// Тренинги Вивафарм: тесты, которые сотрудники проходили до запуска Академии.
window.CATEGORIES.viva = 'Тренинги Вивафарм';
window.COURSES.push(...${JSON.stringify(courses, null, 1)});
`;
fs.writeFileSync(path.join(root, 'js/data-viva.js'), out);
console.log('js/data-viva.js: ' + courses.length + ' курсов, ' + courses.reduce((n, c) => n + c.quiz.length, 0) + ' вопросов');
