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
