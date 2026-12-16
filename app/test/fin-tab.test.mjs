import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Финансы открываются на том разделе, где закончили в прошлый раз. «Всё» — это оглавление
// из десятка свёрнутых блоков, поэтому каждый заход начинался с лишнего клика по вкладке.

const SRC = fileURLToPath(new URL('../public/fin.js', import.meta.url));

function loadFin(store = {}) {
  let hooks = [];
  const ctx = {
    document: {
      // харнесс отдаёт заранее подготовленные элементы по селектору вида [data-fsec]
      querySelectorAll: sel => hooks.filter(h => `[data-${Object.keys(h.dataset)[0].toLowerCase()}]` === sel.toLowerCase()),
      getElementById: () => null, addEventListener() {}, createElement: () => ({ style: {}, dataset: {} }),
    },
    console, localStorage: store,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({}) }),
    alert() {}, confirm: () => false, prompt: () => null,
    matchMedia: () => ({ matches: false }), setTimeout, clearTimeout,
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.loadFin = () => {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(SRC, 'utf8'), ctx, { filename: 'fin.js' });
  ctx.renderFin = () => {};                      // перерисовка нам тут не нужна — проверяем состояние
  // finSection объявлена через let: в песочнице это не свойство контекста, читаем выражением
  ctx.__sec = () => vm.runInContext('finSection', ctx);
  ctx.__click = sec => {
    const el = { dataset: { fsec: sec }, addEventListener(ev, fn) { el['_' + ev] = fn; } };
    hooks = [el];
    ctx.bindFin();
    el._click();
  };
  return ctx;
}

test('экран открывается на сохранённом разделе', () => {
  assert.equal(loadFin({ finSection: 'port' }).__sec(), 'port', 'выбор раздела не пережил перезаход');
  assert.equal(loadFin({}).__sec(), 'all', 'без сохранённого выбора должно быть «Всё»');
});

test('исчезнувшая вкладка не оставляет экран пустым', () => {
  // раздел могли убрать, а выбор остался в памяти устройства — тогда возвращаемся к «Всё»
  assert.equal(loadFin({ finSection: 'нет-такого' }).__sec(), 'all', 'мусор в памяти принят за раздел');
});

test('клик по вкладке запоминает выбор', () => {
  const store = {};
  const ctx = loadFin(store);
  ctx.__click('debts');
  assert.equal(ctx.__sec(), 'debts', 'вкладка не переключилась');
  assert.equal(store.finSection, 'debts', 'выбор не записан — следующий заход снова начнётся с «Всё»');
});

test('приватный режим не ломает экран', () => {
  const store = {};
  Object.defineProperty(store, 'finSection', { get() { throw new Error('denied'); }, set() { throw new Error('denied'); } });
  assert.equal(loadFin(store).__sec(), 'all', 'без доступа к памяти экран должен просто открыться на «Всё»');
  const ctx = loadFin(store);
  ctx.__click('fire');
  assert.equal(ctx.__sec(), 'fire', 'вкладка не переключилась, когда память недоступна');
});
