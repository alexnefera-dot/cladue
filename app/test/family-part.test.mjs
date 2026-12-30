import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// «Семья» — портфели близких (Мама, Наталья): собираются в той же таблице, но это не мои
// деньги. Часть считается отдельно и не входит никуда: ни в капитал, ни в «весь объём»,
// ни в его цель, ни в доли. Проверяем ровно это: что она есть — и что её нигде нет.

const SRC = fileURLToPath(new URL('../public/fin.js', import.meta.url));

function loadFin() {
  const made = [], calls = [];
  let hooks = [], byId = {};
  let listResp = {};
  const node = () => { const n = { addEventListener(ev, fn) { n['_' + ev] = fn; }, appendChild() {},
    classList: { add() {}, remove() {} }, dataset: {}, style: {}, innerHTML: '', value: '',
    textContent: '', focus() {}, select() {}, replaceWith() {} }; made.push(n); return n; };
  const ctx = {
    document: {
      querySelectorAll: sel => hooks.filter(h => ('[data-' + Object.keys(h.dataset)[0].toLowerCase() + ']') === sel.toLowerCase()),
      getElementById: id => byId[id] ?? null, addEventListener() {}, createElement: node,
    },
    console, localStorage: {},
    fetch: async (url, opt) => {
      calls.push({ method: opt?.method || 'GET', url, body: opt?.body && JSON.parse(opt.body) });
      return { ok: true, status: 200, json: async () => listResp };
    },
    alert() {}, confirm: () => false, prompt: () => null,
    matchMedia: () => ({ matches: false }), setTimeout, clearTimeout,
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  ctx.loadFin = () => {};
  vm.createContext(ctx);
  vm.runInContext(readFileSync(SRC, 'utf8'), ctx, { filename: 'fin.js' });
  ctx.__calls = calls;
  ctx.__setList = r => { listResp = r; };
  // клик по кнопке добавления блока: поднимаем живой элемент и биндим обработчики
  ctx.__clickAdd = async (tgtadd, name) => {
    byId.tgt_block = { value: name };
    const el = { dataset: { tgtadd }, addEventListener(ev, fn) { el['_' + ev] = fn; } };
    hooks = [el];
    ctx.bindFin();
    await el._click();
    return calls;
  };
  return ctx;
}

const asset = (id, name, value, target) => ({ id, name, kind: 'asset', children: [],
  value, eur: value, currency: '€', target_value: target });
const block = (id, name, side, eur, target) => ({ id, name, kind: 'block', side, eur,
  usdPart: 0, eurPart: eur, children: [asset(id + 1, name + ' · счёт', eur, target)] });

// инвестиции 1 000 (цель 1 000) + вещи 300 (цель 300) = объём 1 300
// семья: Мама 500 (цель 600) и Наталья 200 (цель 200) — отдельно от всего
const DATA = {
  summary: { portfolioTotal: 1000, portfolioTotalUsd: 1080, rate: 1.08 },
  portfolio: [], targetMoves: [],
  targetPortfolio: [
    block(1, 'Рост', 'act', 1000, 1000),
    block(10, 'Вещи', 'use', 300, 300),
    block(20, 'Мама', 'fam', 500, 600),
    block(30, 'Наталья', 'fam', 200, 200),
  ],
  targetByType: [], targetByTypeBlocks: {}, byType: [], byRegion: [], byTypeBlocks: {}, byRegionBlocks: {},
  blockEur: {}, rates: [{ symbol: 'EURUSD', price: 1.08 }], saveGoals: [], historyRows: [], history: [],
};

const head = (html, title) => html.split('<tr class="parthead').slice(1)
  .map(r => r.split('</tr>')[0].replace(/\u00a0/g, ' ')).find(r => r.includes(title)) || '';
const allRow = html => ((html.match(/<tr class="partall"[\s\S]*?<\/tr>/) || [''])[0])
  .replace(/\u00a0/g, ' ');
const rowOf = (html, name) => html.split('<tr ').slice(1).map(r => r.split('</tr>')[0])
  .find(r => new RegExp(`:name:text"[^>]*>${name}</span>`).test(r)) || '';
const subs = row => [...row.matchAll(/<span class="sub"[^>]*>([\s\S]*?)<\/span>/g)]
  .map(m => m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').replace(/ /g, ' ').trim());

test('семья — своя часть таблицы, с обоими портфелями', () => {
  const html = loadFin().secPortfolio(DATA, DATA.summary);
  assert.ok(head(html, 'СЕМЬЯ'), 'части «Семья» нет в таблице');
  assert.match(head(html, 'СЕМЬЯ'), /700/, 'в шапке части не сумма обоих портфелей');
  assert.ok(rowOf(html, 'Мама') && rowOf(html, 'Наталья'), 'портфели близких не отрисовались');
  // блок заводится сразу в нужную часть: у кнопок стоит сторона, которую знает бэкенд
  assert.match(html, /data-tgtadd="block::fam"/, 'нет кнопки «＋ в семью»');
  assert.match(html, /data-tgtadd="block::use"/, 'кнопка «＋ в пассивы» не называет сторону');
  assert.ok(!html.includes('blockp:'), 'осталась кнопка, отправляющая сторону «pas» — её бэкенд не знает');
});

test('семья не входит в объём: ни в сумму, ни в цель', () => {
  const html = loadFin().secPortfolio(DATA, DATA.summary);
  const all = allRow(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.match(all, /1 300 €/, 'итог по объёму посчитан с семейными деньгами');
  assert.ok(!/2 000|1 800/.test(all), 'в итог затесалась семья');
  assert.match(all, /вне итога: семья 700 €/, 'про семью в итоге ничего не сказано');
  // цель объёма: 1 000 + 300, без семейных 800
  assert.match(allRow(html), /1 300 €<\/td>/, 'цель объёма считает семью');
});

test('у семьи нет долей — ни своей в объёме, ни в цели', () => {
  const html = loadFin().secPortfolio(DATA, DATA.summary);
  assert.ok(!head(html, 'СЕМЬЯ').includes('%'), 'у семьи появилась доля, хотя она вне объёма');
  assert.match(head(html, 'ПОЛЬЗОВАТЕЛЬСКИЕ'), /23.1% всего/, 'доли остальных частей сбились');
  // Строка внутри семьи считает доли только от своей части: 500 из 700 сейчас и 600 из 800
  // в цели. Третьей рамки — «во всём портфеле» — у неё быть не может: объёма у семьи нет.
  const mama = subs(rowOf(html, 'Мама')).filter(x => x.includes('%'));
  assert.deepEqual(mama, ['71.4%', '75.0%'], 'доли строки семьи считаются не от своей части');
  assert.ok(!rowOf(html, 'Мама').includes('Infinity'),
    'доля делится на ноль: у части вне объёма «всего» пустое');
});

test('капитал и объём семью не видят', () => {
  const ctx = loadFin();
  const c = ctx.capitalSplit(DATA.targetPortfolio, 1.08);
  assert.equal(c.capital, 1000, 'капитал посчитан не по инвестициям и резерву');
  assert.equal(c.fam, 700, 'семейное не посчитано отдельно');
  assert.equal(c.all, 1300, 'семья попала в весь объём');
  assert.equal(c.net, 1300, 'семья попала в «чистыми»');
});

test('⇄ ведёт из обязательств в семью, из семьи — обратно в инвестиции', () => {
  const ctx = loadFin();
  const next = vm.runInContext('SIDE_NEXT', ctx);
  assert.equal(next.debt[0], 'fam', 'из обязательств не попасть в семью');
  assert.equal(next.fam[0], 'act', 'из семьи некуда вернуться');
  // старое значение «fam» означало обязательства; миграция переписала его в базе
  assert.equal(vm.runInContext('SIDE_OLD.fam', ctx), undefined,
    'сторона «fam» всё ещё читается как обязательства — семья туда и уедет');
});

test('кнопка «＋ в семью» создаёт блок в семье и на старой сборке', async () => {
  const ctx = loadFin();
  // старый бэкенд не знает стороны и кладёт блок в инвестиции — читаем, что получилось
  ctx.__setList({ targetPortfolio: [{ id: 77, name: 'Мама', kind: 'block', side: 'act', children: [] }] });
  const calls = await ctx.__clickAdd('block::fam', 'Мама');
  const post = calls.find(c => c.method === 'POST');
  assert.ok(post, 'блок не создаётся');
  assert.equal(post.body.side, 'fam', 'блок создаётся не в семье');
  const patch = calls.find(c => c.method === 'PATCH');
  assert.ok(patch, 'сторона не дописана — на старой сборке блок молча остался в инвестициях');
  assert.deepEqual(patch.body, { side: 'fam' }, 'патч чинит не сторону');
  assert.match(patch.url, /\/api\/fin\/tgt\/77$/, 'патч ушёл не тому блоку');
});

test('на свежей сборке лишнего патча нет', async () => {
  const ctx = loadFin();
  ctx.__setList({ targetPortfolio: [{ id: 77, name: 'Мама', kind: 'block', side: 'fam', children: [] }] });
  const calls = await ctx.__clickAdd('block::fam', 'Мама');
  assert.ok(!calls.some(c => c.method === 'PATCH'), 'сторона дописывается, хотя она уже верная');
});

test('«＋ в пассивы» отправляет сторону, которую знает бэкенд', async () => {
  const ctx = loadFin();
  ctx.__setList({ targetPortfolio: [{ id: 5, name: 'Вещи', kind: 'block', side: 'use', children: [] }] });
  const calls = await ctx.__clickAdd('block::use', 'Вещи');
  assert.equal(calls.find(c => c.method === 'POST').body.side, 'use',
    'кнопка снова шлёт «pas» — такой стороны в бэкенде нет, блок уедет в инвестиции');
});
