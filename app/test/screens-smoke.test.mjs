import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeWindow } from './helpers/browser.mjs';

// Прогон всех экранов на живых данных. Поднимаем сервер с демо-базой в памяти и
// отрисовываем каждый раздел — в десктопной ширине и в телефонной. Падение любого
// шаблона роняет тест: именно так нашлась телефонная «Сегодня», которая обрывалась
// на первой же задаче со сроком «сегодня» и жила так четыре месяца.

const PORT = 7900 + (process.pid % 90);
const BASE = `http://127.0.0.1:${PORT}`;
const SERVER = fileURLToPath(new URL('../server.js', import.meta.url));

let srv;
before(async () => {
  srv = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(PORT), PIPBOY_DB: ':memory:' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const until = Date.now() + 20000;
  for (;;) {
    try { if ((await fetch(BASE + '/api/today')).ok) return; } catch { /* ещё не поднялся */ }
    if (Date.now() > until) throw new Error('сервер не поднялся за 20 с');
    await new Promise(r => setTimeout(r, 150));
  }
});
after(() => srv?.kill());

// экран → загрузчик (как в SCREENS внутри app.js) и ожидаемый кусок разметки
const SCREENS = [
  ['today', 'loadToday', 'Сегодня'],
  ['spheres', 'loadSpheres', 'Сферы жизни'],
  ['fin', 'loadFin', 'ratesbar'],
  ['cal', 'loadCal', 'calhead'],
  ['track', 'loadTrack', 'Трекинг'],
  ['psy', 'loadPsy', 'Психология'],
  ['notes', 'loadNotes', 'notes-wrap'],
  ['people', 'loadPeople', 'Люди'],
  ['routines', 'loadRoutines', 'Рутины'],
  ['settings', 'loadSettings', 'Настройки'],
];

for (const mobile of [false, true]) {
  const where = mobile ? 'телефон' : 'десктоп';
  test(`${where}: все разделы отрисовываются на живых данных`, async () => {
    const win = makeWindow({ base: BASE, mobile });
    for (const [id, loader, must] of SCREENS) {
      assert.equal(typeof win[loader], 'function', `нет загрузчика ${loader}`);
      await win[loader]();                                  // падение шаблона → падение теста
      const html = win.__screenHtml(id);
      assert.ok(html.length > 50, `экран «${id}» отрисовался пустым (${html.length} символов)`);
      assert.ok(!/Ошибка отрисовки|не удалось загрузить/i.test(html),
        `экран «${id}» показал ошибку вместо содержимого: ${html.slice(0, 200)}`);
      if (must) assert.ok(html.includes(must), `на экране «${id}» нет «${must}»`);
    }
  });
}

test('дерево целей отрисовывается, и выпадашек в строках нет', async () => {
  const win = makeWindow({ base: BASE });
  await win.load();                                   // «Цели» рисуются не загрузчиком экрана, а load()
  const html = win.__elHtml('board');
  assert.ok(html.includes('Инбокс'), 'дерево целей пустое');
  // Привязка к сфере — метка, выпадашка разворачивается по клику. Нативный <select>
  // в каждой строке был самой заметной деталью экрана, хотя трогают его редко.
  assert.ok(!html.includes('sphsel'), 'в строках снова висят выпадашки сферы');
  assert.ok(html.includes('sphpick'), 'метки сферы пропали — привязку не выбрать');
});

test('карточки практик: категория — метка, а не выпадашка в каждой карточке', async () => {
  const win = makeWindow({ base: BASE });
  await win.loadPsy();
  const html = win.__screenHtml('psy');
  assert.ok(html.includes('psmeta'), 'служебная строка практики не собрана');
  // <select> остаётся только в форме создания практики внизу экрана — это нормально
  assert.ok(!html.includes('pscatsel'), 'выпадашка категории снова в разметке карточки');
});

test('повестка сгруппирована по дням, дата не повторяется в каждой строке', async () => {
  const win = makeWindow({ base: BASE });
  await win.loadCal();
  const agenda = win.__screenHtml('cal').split('Повестка').pop();
  assert.ok(agenda.includes('agrow'), 'повестка снова плоским списком');
  const days = (agenda.match(/class="agdate"/g) || []).length;
  assert.ok(days >= 2, `заголовков дней ${days} — группировки нет`);
  // в строках под заголовком дня остаётся только время: дат вида «12-15» быть не должно
  const rows = agenda.split('<div class="task"').slice(1).map(r => r.split('</div>')[0]);
  assert.ok(rows.length, 'в повестке нет строк');
  const withDate = rows.filter(r => /\d\d-\d\d/.test(r));
  assert.deepEqual(withDate, [], 'дата снова повторяется в каждой строке');
});

test('дневник трекинга прокручивается со своей шапкой', async () => {
  const win = makeWindow({ base: BASE });
  await win.loadTrack();
  const html = win.__screenHtml('track');
  assert.ok(html.includes('diarywrap'), 'нет обёртки прокрутки — шапка и даты уедут');
  const wrap = html.slice(html.indexOf('diarywrap'));
  assert.match(wrap.slice(0, 120), /<table class="diary"/, 'таблица не внутри обёртки');
});

test('демо-база наполнена: экраны проверяются не на пустоте', async () => {
  const d = await fetch(BASE + '/api/today').then(r => r.json());
  assert.ok((d.routines || []).length, 'в демо-базе нет рутин');
  assert.ok((d.dueToday || []).length + (d.overdue || []).length,
    'в демо-базе нет задач со сроком — телефонная строка задачи осталась бы непроверенной');
});
