import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// У телефонной главной своей проверки не было, и она падала целиком, как только
// на сегодня появлялась хоть одна задача: строка задачи читала необъявленную hideDate.
// Экран на телефоне — основной, поэтому рендерим его целиком и ловим любой ReferenceError.

const SRC = fileURLToPath(new URL('../public/today.js', import.meta.url));

const DATA = {
  date: '2026-12-15',
  progress: { typed: 7, total: 10 }, inbox: 2,
  weekGoals: { done: 1, total: 3 }, activityMonth: 'падл',
  dueToday: [{ id: 5, title: 'Позвонить юристу', kind: 'task', priority: 'p1', due_date: '2026-12-15', due_time: '12:00' }],
  obToday: [], overdue: [], obOverdue: [], waiting: [], obWaiting: [],
  routines: [{ id: 1, name: 'Таблетка', days: '', time: '08:00', done: 0, streak: 3 }],
  events: [{ id: 2, title: 'Падл-корт', date: '2026-12-15', time: '19:00' }],
  people: { birthdays: [], overdueContacts: [] },
  checkin: null, spheres: [], milestones: [], metricsDue: [], practices: [],
  rest: { items: [], week: [], kinds: [] }, finance: {}, skills: [],
};

function renderMobile(data) {
  const screen = { innerHTML: '' };
  const ctx = {
    document: { querySelectorAll: () => [], getElementById: id => (id === 'screen-today' ? screen : null),
      addEventListener() {}, head: { appendChild() {} },
      createElement: () => ({ style: {}, textContent: '', classList: { add() {}, remove() {} } }) },
    console, localStorage: { getItem: () => null, setItem() {} },
    fetch: async () => ({ json: async () => ({}) }),
    alert() {}, confirm: () => false, prompt: () => null,
    matchMedia: () => ({ matches: true }), setTimeout, clearTimeout, Date, showScreen() {},
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(SRC, 'utf8'), ctx, { filename: 'today.js' });
  ctx.__d = data;
  vm.runInContext('tdData = __d; window.tdWeek = [];', ctx);
  ctx.renderTodayMobile();
  return screen.innerHTML;
}

test('телефон: главная рисуется, когда на сегодня есть задача', () => {
  const html = renderMobile(DATA);
  assert.ok(html.includes('Позвонить юристу'), 'задачи на сегодня нет на экране');
  assert.ok(html.includes('data-tdtoggle="5"'), 'задачу нельзя отметить');
  // срок у сегодняшней строки не рисуем и не даём править: он и есть сегодня
  assert.ok(!html.includes('data-tddate="5"'), 'в строке на сегодня показан и правится срок');
  assert.ok(html.includes('12:00'), 'время задачи потерялось');
});

test('телефон: главная рисуется и на пустом дне', () => {
  const html = renderMobile({ ...DATA, dueToday: [], events: [], routines: [] });
  assert.ok(html.includes('сроков на сегодня нет'), 'пустой день не объяснён');
});

// Сводка дня: один ряд плиток вместо чисел, размазанных по четырём карточкам внизу.
// Главное требование — плитка и доска дня считают одно и то же: если они разойдутся,
// экран начнёт спорить сам с собой («0 дел на сегодня» над списком из трёх дел).
function renderDesktop(data, week = []) {
  const screen = { innerHTML: '' };
  const ctx = {
    document: { querySelectorAll: () => [], getElementById: id => (id === 'screen-today' ? screen : null),
      addEventListener() {}, head: { appendChild() {} },
      createElement: () => ({ style: {}, textContent: '', classList: { add() {}, remove() {} } }) },
    console, localStorage: { getItem: () => null, setItem() {} },
    fetch: async () => ({ json: async () => ({}) }),
    alert() {}, confirm: () => false, prompt: () => null,
    matchMedia: () => ({ matches: false }), setTimeout, clearTimeout, Date, showScreen() {},
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(SRC, 'utf8'), ctx, { filename: 'today.js' });
  ctx.__d = data; ctx.__w = week;
  vm.runInContext('tdData = __d; window.tdWeek = __w;', ctx);
  ctx.renderToday();
  return { html: screen.innerHTML, ctx };
}

// кусок разметки одной плитки; split съедает префикс, поэтому модификатор ищем в начале
const tile = (html, label) => (html.split('<div class="tdstat').find(t => t.includes(label)) || '');
const tileBad = (html, label) => /^\s*bad/.test(tile(html, label));
const isoToday = () => { const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('сводка дня: плитка «дел на сегодня» считает то же, что доска', () => {
  const today = isoToday();            // доска считает по настоящему «сегодня», а не по дате из фикстуры
  const week = [{ date: today, type: 'event', title: 'Падл-корт' }, { date: today, type: 'step', title: 'Докупить ETF' },
    { date: today, type: 'task', title: 'Позвонить юристу' }];
  const { html } = renderDesktop({ ...DATA, date: today }, week);
  // задача 1 + событие + шаг = 3; задачу из ленты второй раз не считаем
  assert.match(tile(html, 'на сегодня'), />3</, 'плитка считает дела не так, как доска');
  assert.match(html, /3 дела/, 'доска дня показывает другое число');
  // число пишется по-русски: 1 дело, 3 дела, 5 дел
  assert.match(tile(html, 'на сегодня'), /дела на сегодня/, 'в плитке «3 дел» вместо «3 дела»');
  const one = renderDesktop({ ...DATA, date: today, dueToday: [] }, [{ date: today, type: 'event', title: 'Падл' }]).html;
  assert.match(tile(one, 'на сегодня'), /дело на сегодня/, 'одно дело названо «дел»');
});

test('сводка дня: просроченное видно числом, а не только списком', () => {
  const { html } = renderDesktop({ ...DATA, overdue: [{ id: 9, title: 'Штраф', kind: 'task', due_date: '2026-12-01' }] });
  const t = tile(html, 'на сегодня');
  assert.match(t, /просрочено: 1/, 'в плитке нет просроченного');
  assert.ok(tileBad(html, 'на сегодня'), 'плитка с просроченным не выделена');
  assert.ok(!tileBad(renderDesktop(DATA).html, 'на сегодня'),
    'плитка красная, когда просроченного нет');
});

test('главная открывается планом дня, а не кайфом', () => {
  const { html } = renderDesktop({ ...DATA, rest: { items: [{ id: 1, title: 'Падл', kind: 'спорт' }], week: [], kinds: [] } });
  const posStats = html.indexOf('tdstats'), posBoard = html.indexOf('План недели'), posRest = html.indexOf('Кайф');
  assert.ok(posStats >= 0 && posStats < posBoard, 'сводка не наверху');
  assert.ok(posBoard > 0, 'доски дня нет');
  assert.ok(posRest < 0 || posRest > posBoard, 'кайф снова стоит выше плана дня');
});
