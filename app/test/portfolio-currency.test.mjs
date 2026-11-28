import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

// Валюта сводок. Позиции живут каждая в своей валюте, а итоги раньше всегда считались
// в евро — половину портфеля приходилось пересчитывать в уме. Проверяем: переключатель
// меняет итоги, не трогая сами позиции, и валютный состав стал разрезом с целью.

const SRC = fileURLToPath(new URL('../public/fin.js', import.meta.url));

function loadFin(mode) {
  const store = mode ? { finCur: mode } : {};
  const calls = [];
  let hooks = [];
  const ctx = {
    document: { querySelectorAll: sel => hooks.filter(h => sel.includes(Object.keys(h.dataset)[0])),
      getElementById: () => null, addEventListener() {},
      createElement: () => ({ addEventListener() {}, appendChild() {}, classList: { add() {}, remove() {} },
        dataset: {}, style: {}, innerHTML: '', value: '', focus() {}, replaceWith() {} }) },
    console, localStorage: store,
    fetch: async (url, o) => { calls.push({ method: o?.method || 'GET', url }); return { ok: true, json: async () => ({}) }; },
    alert() {}, confirm: () => false, prompt: () => null,
    matchMedia: () => ({ matches: false }), setTimeout, clearTimeout,
  };
  ctx.window = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(readFileSync(SRC, 'utf8'), ctx, { filename: 'fin.js' });
  ctx.renderFin = () => {};     // перерисовку глушим после загрузки: иначе файл перекроет заглушку
  // курс берётся из загруженных данных, а не из аргумента: так же, как на экране
  ctx.__d = { rates: [{ symbol: 'EURUSD', price: 1.2 }] };
  vm.runInContext('finData = __d', ctx);
  const click = attr => {
    const el = { dataset: { [attr]: 'usd' }, addEventListener(ev, fn) { el['_' + ev] = fn; } };
    hooks = [el]; ctx.bindFin(); el._click();
    return store;
  };
  return { ctx, click, store };
}

const leaf = (id, name, o = {}) => ({ id, name, kind: 'asset', children: [], currency: '€',
  value: o.eur ?? 1000, eur: o.eur ?? 1000, ...o });
// 10 000 € в евро + 12 000 $ (= 10 000 € по курсу 1,2) — ровно половина капитала в долларах
const DATA = {
  summary: { portfolioTotal: 20000, rate: 1.2 }, rate: 1.2, portfolio: [], targetMoves: [],
  rates: [{ symbol: 'EURUSD', price: 1.2 }],
  targetPortfolio: [
    { id: 1, name: 'Евровое', kind: 'block', side: 'act', eur: 10000, eurPart: 10000, usdPart: 0,
      children: [leaf(11, 'Кэш', { eur: 10000, eurPart: 10000, usdPart: 0, target_value: 10000 })] },
    { id: 2, name: 'Долларовое', kind: 'block', side: 'act', eur: 10000, eurPart: 0, usdPart: 12000,
      children: [leaf(21, 'ETF', { eur: 10000, currency: '$', value: 12000, eurPart: 0, usdPart: 12000 })] },
    // часть вне капитала нужна, чтобы портфель считался разделённым: без неё шапок частей нет
    { id: 3, name: 'Вещи', kind: 'block', side: 'use', eur: 5000,
      children: [leaf(31, 'Машина', { eur: 5000 })] },
  ],
  targetByType: [], targetByTypeBlocks: {}, byType: [], byRegion: [], byTypeBlocks: {}, byRegionBlocks: {},
  blockEur: {}, saveGoals: [], historyRows: [], history: [], bets: [],
};
const txt = h => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/ /g, ' ');

test('итоги частей переключаются в доллары, а позиции остаются в своей валюте', () => {
  const eur = txt(loadFin('eur').ctx.secPortfolio(DATA, DATA.summary));
  assert.match(eur, /ИНВЕСТИЦИИ[\s\S]*?20 000 €/, 'в режиме евро часть считается не в евро');

  const usd = txt(loadFin('usd').ctx.secPortfolio(DATA, DATA.summary));
  assert.match(usd, /ИНВЕСТИЦИИ[\s\S]*?24 000 \$/, 'в режиме доллара итог части не пересчитан по курсу');
  assert.ok(!/ИНВЕСТИЦИИ[\s\S]{0,80}20 000 €/.test(usd), 'рядом остался старый евровый итог');
  // строка позиции — всегда в своей валюте, её переключатель не трогает
  assert.match(usd, /ETF[\s\S]*?12 000/, 'позиция в долларах потеряла свою сумму');
  assert.match(usd, /Кэш[\s\S]*?10 000/, 'евровая позиция пересчиталась, хотя не должна');
});

test('режим «обе» показывает пару там, где есть место', () => {
  const both = txt(loadFin('both').ctx.secPortfolio(DATA, DATA.summary));
  assert.match(both, /ИНВЕСТИЦИИ[\s\S]*?20 000 € · 24 000 \$/, 'пара валют не показана в шапке части');
  assert.match(both, /ВСЕГО[\s\S]*?25 000 € · 30 000 \$/, 'в итоговой строке нет второй валюты');
});

test('по умолчанию — обе валюты, выбор запоминается', () => {
  const f = loadFin();                       // пустое хранилище
  assert.match(txt(f.ctx.secPortfolio(DATA, DATA.summary)), /20 000 € · 24 000 \$/,
    'по умолчанию показана одна валюта');
  assert.equal(f.click('fincur').finCur, 'usd', 'выбор валюты не сохранился');
});

test('переключатель виден и помечает текущий режим', () => {
  const html = loadFin('usd').ctx.secPortfolio(DATA, DATA.summary);
  assert.match(html, /data-fincur="both"/, 'нет режима «обе»');
  assert.match(html, /class="pill btn ok" data-fincur="usd"/, 'текущий режим не отмечен');
});

test('валютный состав стал разрезом с целью, а не только карточкой', () => {
  const raw = loadFin('eur').ctx.secPortfolio(DATA, DATA.summary);
  assert.match(raw, /data-moncut="cur"[^>]*>по валютам</, 'кнопки разреза по валютам нет или она ведёт не туда');

  const ctx = loadFin('eur').ctx;
  vm.runInContext("monCut = 'cur'", ctx);
  const cut = txt(ctx.secPortfolio(DATA, DATA.summary));
  // половина капитала в долларах — это и есть валютный риск, он должен считаться
  assert.match(cut, /\$[\s\S]*?10 000[\s\S]*?50.0%/, 'доллар не выделен в отдельную строку разреза');
  assert.match(cut, /€[\s\S]*?10 000[\s\S]*?50.0%/, 'евро не выделено в отдельную строку разреза');
  assert.match(cut, /валюта/, 'в шапке разреза не названо, по чему он построен');
});

test('у позиции без валюты разрез считает евро, а не теряет её', () => {
  const d = { ...DATA, targetPortfolio: [
    { id: 1, name: 'Блок', kind: 'block', side: 'act', eur: 5000,
      children: [{ id: 11, name: 'Без валюты', kind: 'asset', children: [], eur: 5000, value: 5000 }] }] };
  const ctx = loadFin('eur').ctx;
  vm.runInContext("monCut = 'cur'", ctx);
  const cut = txt(ctx.secPortfolio(d, d.summary));
  assert.match(cut, /€[\s\S]*?5 000/, 'позиция без валюты выпала из разреза');
});

// «Цель» и «Отклонение» у блоков и разделов — такие же сводные числа, как «Сейчас»:
// в них стояло жёсткое «€», и переключатель их не трогал.
test('цель блока и отклонение переключаются вместе с остальными итогами', () => {
  const d = { ...DATA, targetPortfolio: DATA.targetPortfolio.map(b => b.id === 1
    ? { ...b, children: [leaf(11, 'Кэш', { eur: 10000, target_value: 12000 })] } : b) };
  // берём ровно строку блока: в строке дочерней позиции «12 000 €» стоит законно
  const blockRow = (html, pid) => txt((html.match(new RegExp(`<tr[^>]*data-pid="${pid}"[\\s\\S]*?</tr>`)) || [''])[0]);
  const eur = blockRow(loadFin('eur').ctx.secPortfolio(d, d.summary), 1);
  assert.match(eur, /12 000 €/, 'в евро цель блока показана неверно');

  const usd = blockRow(loadFin('usd').ctx.secPortfolio(d, d.summary), 1);
  assert.match(usd, /14 400 \$/, 'цель блока не пересчиталась в доллары');
  assert.ok(!usd.includes('12 000 €'), 'в строке блока осталась евровая цель');
  // отклонение блока: 10 000 сейчас против 12 000 цели = −2 000 € = −2 400 $
  assert.match(usd, /2 400 \$/, 'отклонение блока осталось в евро');
});

test('цель самой позиции остаётся в её валюте при любом режиме', () => {
  const d = { ...DATA, targetPortfolio: DATA.targetPortfolio.map(b => b.id === 2
    ? { ...b, children: [leaf(21, 'ETF', { eur: 10000, currency: '$', value: 12000, target_value: 15000 })] } : b) };
  for (const mode of ['eur', 'usd', 'both']) {
    const html = txt(loadFin(mode).ctx.secPortfolio(d, d.summary));
    assert.match(html, /ETF[\s\S]*?15 000 \$/, `в режиме «${mode}» цель долларовой позиции пересчитали`);
  }
});
