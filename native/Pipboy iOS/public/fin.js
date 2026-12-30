/* Финансы: курсы · портфель (автоцена qty×курс) · счета · расходы · долги · планы · FIRE · макро */
let finData = null;
// вкладок «Факт»/«Целевой» больше нет: дерево одно, экран один
const FIN_SECTIONS = [['all', 'Всё'], ['port', 'Портфель'], ['acc', 'Счета'], ['flow', 'Расходы'],
  ['debts', 'Долги'], ['plans', 'Планы'], ['fire', 'FIRE·Макро']];
// Открываемся на том разделе, где закончили в прошлый раз. «Всё» — это оглавление из десятка
// свёрнутых блоков, и каждый заход в Финансы начинался с лишнего клика по нужной вкладке.
// Значение сверяем со списком: вкладка могла исчезнуть, а выбор остаться в памяти.
let finSection = (() => {
  try { const v = localStorage.finSection;
    return FIN_SECTIONS.some(([k]) => k === v) ? v : 'all'; } catch (e) { return 'all'; }
})();
const finIso = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);   // локальная дата
let finTxMonth = finIso(new Date()).slice(0, 7);
let showMonefy = false;
// Экран открывается свёрнутым: видны только заголовки блоков. Значения внутри не гасятся —
// данные прячет сам блок, а не замена чисел прочерками.

// Фронт на Маке обновляется сам (git pull при запуске), а Swift — только пересборкой в Xcode.
// Из-за этого правки бэкенда молча не применялись, и цифры «слетали» на перезаходе.
// NEED_BUILD — дата последней правки native/Pipboy/*.swift: старее → показываем предупреждение.
// ПРАВИШЬ SWIFT — ОБНОВИ ЭТУ ДАТУ.
const NEED_BUILD = '2026-11-08';
let finBuild = null;   // { platform, buildDate, … } из /api/version

const finApi = {
  list: () => fetch('/api/fin').then(r => r.json()),
  version: () => fetch('/api/version').then(r => r.ok ? r.json() : null).catch(() => null),
  add: (ent, b) => fetch(`/api/fin/${ent}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }),
  patch: (ent, id, b) => fetch(`/api/fin/${ent}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }),
  del: (ent, id) => fetch(`/api/fin/${ent}/${id}`, { method: 'DELETE' }),
  pay: id => fetch(`/api/fin/obligations/${id}/pay`, { method: 'POST' }),
  toTask: id => fetch(`/api/fin/steps/${id}/task`, { method: 'POST' }).then(r => r.json()),
  txMonth: ym => fetch('/api/fin/tx?month=' + ym).then(r => r.json()),
  monefy: csv => fetch('/api/fin/monefy', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ csv }) }).then(r => r.json()),
  fire: b => fetch('/api/fin/fire', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }),
  macroAdd: b => fetch('/api/fin/macro', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }),
  macroDel: id => fetch('/api/fin/macro/' + id, { method: 'DELETE' }),
  ratesRefresh: () => fetch('/api/rates/refresh', { method: 'POST' }).then(r => r.json()),
  undo: () => fetch('/api/fin/undo', { method: 'POST' }).then(r => r.json()),
  rateSet: (sym, price) => fetch('/api/rates/' + encodeURIComponent(sym), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ price }) }),
};

const fmt = n => n == null ? '—' : Math.round(n).toLocaleString('ru-RU');
const fmtE = n => n == null ? '—' : fmt(n) + ' €';
const fesc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const parseNum = s => {
  let t = String(s).trim().toLowerCase().replace(/\s/g, '').replace(',', '.');
  let mul = 1;
  if (t.endsWith('k')) { mul = 1e3; t = t.slice(0, -1); }
  if (t.endsWith('m')) { mul = 1e6; t = t.slice(0, -1); }
  const v = parseFloat(t);
  return isNaN(v) ? null : v * mul;
};
const ACCT = { bank: 'банк', broker: 'брокер', cash: 'кэш', crypto: 'крипто', deposit: 'вклад', safe: 'ячейка' };
const ATYPES = ['крипто', 'кеш', 'баланс', 'баланс не мой', 'недвижка EU', 'недвижка UA', 'авто', 'акции', 'золото', 'облигации'];
const REGIONS = ['SK', 'UA', 'AU', 'EU', 'WEB', 'USA', 'UAE', 'PT'];   // регион инвестиции
const RSYMS = ['BTCUSD', 'XAUUSD', 'SCHD', 'IVV', 'VHT'];
const STEPK = { buy: ['купить', 'ok'], sell: ['продать', 'p1'], transfer: ['перевод', 'p2'] };
const PERIOD = { monthly: 'мес', yearly: 'год', once: 'разово' };
const RATE_FMT = { 'XAUUSD': v => '$' + fmt(v), 'EURUSD': v => v?.toFixed(4), 'BTCUSD': v => '$' + fmt(v),
  'SCHD': v => '$' + fmt(v), 'IVV': v => '$' + fmt(v), 'VHT': v => '$' + fmt(v) };

// Золото котируется за тройскую унцию, а на руках оно в граммах — монетами и слитками.
// В базе держим унции: бэкенд считает qty × курс и ничего не знает про единицы. Вводить и
// показывать даём в граммах, унции — рядом в подсказке.
// ===== Валюта сводок =====
// Позиции хранятся и показываются в своей валюте, а итоги раньше всегда считались в евро:
// половину портфеля приходилось пересчитывать в уме. Теперь валюта сводок переключается.
// Это настройка показа, а не данных, поэтому живёт на устройстве: на Маке и телефоне
// удобно смотреть по-разному.
let finCur = (() => { try { return localStorage.finCur || 'both'; } catch (e) { return 'both'; } })();
const FIN_CUR = [['both', 'обе'], ['eur', '€'], ['usd', '$']];
const finRate = () => ((typeof finData === 'undefined' ? null : finData)?.rates || [])
  .find(r => r.symbol === 'EURUSD')?.price || 1.08;
// крупные места (карточки, шапки частей, ВСЕГО): в режиме «обе» показываем пару
const cSum = eur => finCur === 'usd' ? `${fmt((eur || 0) * finRate())} $`
  : finCur === 'eur' ? fmtE(eur)
  : `${fmtE(eur)} <span class="curalt">· ${fmt((eur || 0) * finRate())} $</span>`;
// ячейки таблицы и текст: одна валюта, вторая — в подсказке. В «обе» основная — евро
const cOne = eur => finCur === 'usd' ? `${fmt((eur || 0) * finRate())} $` : fmtE(eur);
const cAlt = eur => finCur === 'usd' ? `${fmt(eur)} €` : `${fmt((eur || 0) * finRate())} $`;

const OZT_G = 31.1034768;
const isMassSym = sym => sym === 'XAUUSD';
const inGrams = oz => (oz || 0) * OZT_G;
// граммы и цену грамма округлять до целых нельзя: монета на 7,78 г превратилась бы в 8
const fmtG = g => (Math.round(g * 100) / 100).toLocaleString('ru-RU');
const ratePrice = sym => ((typeof finData === 'undefined' ? null : finData)?.rates || [])
  .find(r => r.symbol === sym)?.price ?? null;
// «50 г», «50» (для золота это граммы), «1.6 oz», «2 унции» → количество в единицах курса
function parseQty(raw, sym) {
  const t = String(raw ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!isMassSym(sym)) return parseNum(t);
  const m = t.match(/^([\d.,]+)(\D*)$/);
  if (!m) return null;
  const v = parseNum(m[1]);
  if (v == null) return null;
  const u = m[2].replace(/\./g, '');
  const oz = /^(oz|ozt|унц|унция|унции|унций)/.test(u) ? v
    : /^(кг|kg|килограмм\w*)$/.test(u) ? v * 1000 / OZT_G
    : (u === '' || /^(г|гр|грамм|грамма|граммов|g|gr)$/.test(u)) ? v / OZT_G : null;
  return oz == null ? null : Math.round(oz * 1e6) / 1e6;
}
// количество в строке: золото — граммами, остальное как есть
const qtyText = it => isMassSym(it.rate_symbol)
  ? (it.qty != null ? `${fmtG(inGrams(it.qty))} г` : '?')
  : `${it.qty ?? '?'}`;
const qtyTitle = it => {
  if (!isMassSym(it.rate_symbol)) return 'количество — клик';
  const p = ratePrice(it.rate_symbol);
  return (it.qty != null ? `${it.qty} oz` : 'количество не задано')
    + (p ? ` · ${fmt(p)} $ за унцию = ${fmtG(p / OZT_G)} $ за грамм` : '')
    + ' · клик — вписать «50 г» или «1.6 oz»';
};

window.loadFin = async function () {
  const el = document.getElementById('screen-fin');
  try {
    [finData, finBuild] = await Promise.all([finApi.list(), finApi.version()]);
    if (!finData || finData.error || !Array.isArray(finData.portfolio)) {   // бэкенд отдал ошибку — показываем причину, не белый экран
      if (el) el.innerHTML = `<h2>Финансы</h2><div class="card" style="color:var(--red);margin-top:12px">Не удалось загрузить финансы: <span class="meta">${fesc(String((finData && finData.error) || 'нет данных'))}</span></div>`;
      return;
    }
    if (finTxMonth !== finIso(new Date()).slice(0, 7)) finData.tx = await finApi.txMonth(finTxMonth);
    renderFin();
  } catch (e) {
    if (el) el.innerHTML = `<h2>Финансы</h2><div class="card" style="color:var(--red);margin-top:12px">Ошибка отрисовки: <span class="meta">${fesc(String(e && e.message || e))}</span></div>`;
  }
};

// ===== Портфель: строки таблицы =====
// свёрнутые узлы — переживают перерисовку и перезапуск
const portFold = new Set(JSON.parse(localStorage.portFold ?? '[]'));
let monCut = localStorage.monCut ?? 'blocks';   // разрез мониторинга: блоки | типы | регионы
let monPath = [];                               // провал внутрь по блокам (сбрасывается при смене разреза)
let catOrder = JSON.parse(localStorage.catOrder ?? '[]');   // ручной порядок строк мониторинга; пусто = по отклонению
const saveCatOrder = () => localStorage.catOrder = JSON.stringify(catOrder);
let tgtMove = null;   // {from, to, amount} — раскрытая форма переноса; null = закрыта, нигде не показывается
const savePortFold = () => localStorage.portFold = JSON.stringify([...portFold]);

// Части портфеля по кругу: активы → пассивы → семейные → активы
const SIDE_NEXT = {
  act: ['safe', 'в резерв — неприкосновенный запас'],
  safe: ['use', 'в пользовательские активы — вещи, которыми пользуешься'],
  use: ['frozen', 'в замороженные — вне оборота и вне капитала'],
  frozen: ['debt', 'в обязательства — вне капитала'],
  debt: ['fam', 'в семью — портфель близкого, не мои деньги'],
  fam: ['act', 'вернуть в инвестиции'],
};
// Старые значения (до переименования) читаем как новые: база мигрирует при сборке,
// а фронт приезжает раньше неё — иначе блоки на день-другой уехали бы в «инвестиции».
// «fam» когда-то означал обязательства; миграция side_rename_v1 переписала такие строки
// в «debt» ещё при сборке, поэтому имя свободно и означает теперь семейные портфели.
const SIDE_OLD = { pas: 'use' };
const sideKey = n => { const k = n.side || (n.passive ? 'pas' : 'act'); return SIDE_OLD[k] || k; };
function sideBtn(it) {
  const cur = sideKey(it), [, hint] = SIDE_NEXT[cur];
  return `<span class="rowbtn${cur === 'act' ? '' : ' on'}" data-fside="${it.id}:${cur}" title="${hint}">⇄</span>`;
}

// 🔒 Замок: цель позиции равна её текущей сумме и идёт за ней. Нужен там, где добирать
// нечего — позиция закрыта, и недобор по ней не должен мозолить глаза.
const lockBtn = it => `<span class="rowbtn${it.closed ? ' on' : ''}" data-fclosed="${it.id}:${it.closed ? 1 : 0}"
  title="${it.closed ? 'открыть: цель снова задаётся руками' : 'закрыть позицию: цель = текущей сумме, отклонение ноль'}">${it.closed ? '🔒' : '🔓'}</span>`;

// Новый блок сразу в нужной части. Сборка приложения бывает старее этой правки: тогда
// бэкенд не знает стороны и молча кладёт блок в инвестиции — так и жила кнопка
// «＋ в пассивы», отправлявшая сторону, которой в бэкенде нет. Поэтому читаем, куда блок
// попал на самом деле, и при расхождении дописываем сторону патчем: патч стороны
// значение не проверяет и работает на любой сборке.
async function addTgtBlock(name, side) {
  await finApi.add('tgt', { kind: 'block', parent_id: null, name, side });
  if (side === 'act') return;
  const roots = (await finApi.list())?.targetPortfolio || [];
  const made = roots.filter(n => (n.name || '').trim() === name).pop();
  if (made && sideKey(made) !== side) await finApi.patch('tgt', made.id, { side });
}

function portRows(it, depth, ctx) {
  const target = true;   // экран один
  const pfx = 'tgt';
  const editable = it.kind === 'asset' || !it.children.length;
  const rowCls = it.kind === 'block' ? 'pblock' : it.kind === 'section' ? 'psection' : '';
  const folded = portFold.has(it.id);
  let cells;
  {
    // целевой: Цель · Ребаланс (конкретные связки откуда→куда прямо в строке) · Доля
    const path = (ctx?.path || '') + '/' + (it.name || '').trim().toLowerCase();
    const cur = it.currency ?? '€';
    // Бэкенд применяет перелив к value сразу при создании связки — в базе лежит состояние ПОСЛЕ
    // перестановок. Поэтому: «Сейчас» = старт (value − транзакции, его и правим руками),
    // «Стало» = что вышло после всех транзакций «в» и «из» (то, что в базе).
    // переносы — чистое наложение: «Сейчас» хранится как есть, «Стало» = «Сейчас» + переносы
    const net = ctx?.netByPath?.[path] || 0;
    const netCur = cur === '$' ? net * (ctx?.rate || 1.08) : net;   // в валюте позиции (у автоцены она '$')
    // «Сейчас» несёт три вещи: сумму, долю и — если есть переносы — во что она превратится.
    // Доля — в двух рамках: внутри своего раздела (прямого родителя) и внутри своей части.
    // Вторым числом раньше стояла доля от блока верхнего уровня: уровень раздела она
    // перескакивала, и по строке нельзя было понять, процент от чего.
    // Рамка, совпавшая с частью (единственный блок, единственный раздел в нём), дала бы два
    // одинаковых числа подряд — это и выглядело «странным процентом». Тогда печатаем одно.
    // Рамка имеет смысл, только если у неё есть сумма: у частей вне объёма (обязательства,
    // семья) «всего» равно нулю, и без проверки доля считалась делением на ноль —
    // в строке стояло «Infinity%».
    const ownFrame = (base, whole) => base > 0 && whole > 0 && Math.abs(base - whole) >= 0.5;
    const sharePart = ctx?.total > 0 && it.eur > 0 ? it.eur / ctx.total * 100 : null;
    const shareIn = depth > 0 && ownFrame(ctx?.parentEur, ctx?.total) && it.eur > 0 ? it.eur / ctx.parentEur * 100 : null;
    // Третья рамка — весь портфель: то же число, что в строке «ВСЕГО». Показываем, только
    // когда часть не равна всему, иначе это повтор доли части.
    const shareAll = ownFrame(ctx?.total, ctx?.allTotal) && it.eur > 0 ? it.eur / ctx.allTotal * 100 : null;
    const scopeIn = `в «${fesc(ctx?.parentName || '')}»`;
    const scopePart = ctx?.partTitle ? `в части «${fesc(ctx.partTitle)}»` : 'в портфеле';
    const shareSub = sharePart == null ? '' :
      `<span class="sub" title="доля ${shareIn != null ? `${scopeIn} — ${fmt(ctx.parentEur)} € / доля ` : ''}${scopePart} — ${fmt(ctx.total)} €${
        shareAll != null ? ` / доля во всём портфеле — ${fmt(ctx.allTotal)} €` : ''}">${
        shareIn != null ? shareIn.toFixed(1) + '% / ' : ''}${sharePart.toFixed(1)}%${
        shareAll != null ? ` / <span class="shall">${shareAll.toFixed(1)}%</span>` : ''}</span>`;
    // У ⚡-позиции валюта тоже своя: курс тикера приходит в долларах, но держать позицию
    // можно в евро (золото в Европе покупают за него) — тогда автоцена идёт через EURUSD.
    const nowCell = it.auto
      ? `<td class="r num now sep"><span class="pill btn" data-fcur="${it.id}:${cur}" title="валюта позиции — клик${cur === '€' ? ' · курс тикера в $ пересчитан по EURUSD' : ''}">${cur}</span> ⚡ <span class="ed" data-fe="tgt:${it.id}:value:num" title="авто: ${qtyText(it)} × курс ${fesc(it.rate_symbol)}${isMassSym(it.rate_symbol) ? ` (${it.qty} oz)` : ''}${cur === '€' ? ' · в € по EURUSD' : ''} · клик — вписать сумму вручную, количество пересчитается под неё">${fmt(it.value)}</span>${shareSub}</td>`
      : editable
        ? `<td class="r num now sep"><span class="pill btn" data-fcur="${it.id}:${cur}" title="сменить валюту">${cur}</span> <span class="ed" data-fe="tgt:${it.id}:value:num" title="сколько размещено сейчас (клик)">${it.value != null ? fmt(it.value) : '—'}</span>${shareSub}</td>`
        : `<td class="r num now sep" title="${cAlt(it.eur)}">${cOne(it.eur)}${shareSub}</td>`;
    // «Станет» — только когда переносы запланированы; иначе колонка молчит, а не повторяет «Сейчас»
    // «Станет» заполнено всегда: без переносов равно «Сейчас». Так колонку можно читать
    // сверху вниз и сверять с «Целью», а перенос выделяется стрелкой и цветом.
    const becameShown = editable ? fmt((it.value || 0) + netCur) : cOne((it.eur || 0) + net);
    const becameCell = `<td class="r num became">${net === 0 ? `<span class="quiet">${becameShown}</span>`
      : `<span class="${net > 0 ? 'up' : 'down'}" title="сейчас ${editable ? fmt(it.value || 0) : fmtE(it.eur)} ${net > 0 ? '+' : '−'} ${fmt(Math.abs(editable ? netCur : net))} переносами">→ ${becameShown}</span>`}</td>`;
    // покупка и прирост — из прежней вкладки «Факт», они не дублируются нигде больше
    const g = it.invested != null && it.invested && !(editable && it.buy_value == null)
      ? (it.investedCur - it.invested) / it.invested * 100 : null;
    const buyCell = `<td class="r num muted ${editable ? 'ed' : ''}" ${editable ? `data-fe="tgt:${it.id}:buy_value:num" title="цена покупки в валюте позиции (${fesc(cur)}) · не задана — равна текущей"` : ''}>${editable ? (it.buy_value != null ? fmt(it.buy_value) + ' ' + fesc(cur) : (it.value != null ? '≈ ' + fmt(it.value) + ' ' + fesc(cur) : '—')) : (it.invested != null ? fmt(it.invested) + ' €' : '')}</td>`;
    const gainCell = `<td class="r num">${g != null ? `<span class="${g >= 0 ? 'up' : 'down'}">${g >= 0 ? '+' : ''}${g.toFixed(1)}%</span>` : ''}</td>`;
    // Цель: одно поле задано, второе выведено. Клик по любому из них закрепляет именно его.
    const capT = ctx?.total || 0;
    const planRow = it.planEur;   // ровно то, что задано здесь либо сложено из вложенных
    const kidsGoals = (it.children || []).some(c => c.planEur != null);   // цель сложена из вложенных
    // цель хранится в валюте позиции; выведенная из процента приходит в € — возвращаем в валюту строки
    const rateRow = ctx?.rate || 1.08;
    // заданную суммой показываем как введена — без круга через евро и обратно
    // у закрытой позиции цель — её же текущая сумма, а не то, что когда-то вписали
    const planSumShown = it.closed ? (planRow != null && editable && cur === '$' ? planRow * rateRow : planRow)
      : it.planPin === 'eur' && !kidsGoals ? it.target_value
      : planRow != null ? (editable && cur === '$' ? planRow * rateRow : planRow) : null;
    // Доли цели — в суммах целей: своего раздела и своей части. Каждая сходится в 100%,
    // поэтому читается как целевая структура. Прежде обе считались от суммы части СЕЙЧАС:
    // если целей набрано больше, чем лежит, проценты давали в сумме больше 100.
    const planInPct = depth > 0 && ownFrame(ctx?.parentTarget, ctx?.planTotal) && planRow != null
      ? planRow / ctx.parentTarget * 100 : null;
    const planPartPct = planRow != null && ctx?.planTotal > 0 ? planRow / ctx.planTotal * 100 : null;
    // Вписать долю можно там, где цель своя: у узла с целями внутри она их сумма, и запись
    // была бы молча проигнорирована.
    const pctEdit = kidsGoals || it.closed
      ? `<span class="derived" title="${it.closed ? 'позиция закрыта: цель равна текущей сумме' : 'цель складывается из вложенных — правь доли внутри'}">${planPartPct != null ? planPartPct.toFixed(1) + '%' : '—'}</span>`
      : `<span class="ed${it.planPin === 'pct' ? ' pinned' : ' derived'}" data-fgoalpct="${it.id}:${(ctx?.planWithout?.(it.id) ?? 0).toFixed(2)}:${capT.toFixed(2)}:${rateRow}:${cur}" title="доля в сумме целей ${scopePart} — ${fmt(ctx?.planTotal || 0)} € · клик — вписать долю, цель пересчитается суммой${it.planPin === 'pct' ? ` · пока закреплена долей ${fmt(it.target_pct)}% от суммы части сейчас` : ''}">${planPartPct != null ? planPartPct.toFixed(1) + '%' : '—'}</span>`;
    const pctCell = (planInPct != null ? `<span class="derived" title="доля в цели ${scopeIn} — ${fmt(ctx.parentTarget)} €">${planInPct.toFixed(1)}%</span> / ` : '') + pctEdit;
    const eurCell = `<span class="ed${it.planPin === 'eur' ? ' pinned' : ' derived'}" data-fe="tgt:${it.id}:target_value:num" title="цель суммой (клик закрепит её)">${planSumShown != null ? fmt(planSumShown) : '—'}</span>`;
    // У закрытого узла цель — его сумма, а цели внутри остались своими: показываем их итог,
    // иначе строка «✓ в цели» над недобором внутри выглядела бы ошибкой счёта.
    const planDiff = it.closed
      ? (it.planKids != null && Math.abs((it.planKids || 0) - (planRow || 0)) >= 1
        ? `<div class="meta" title="позиция закрыта, поэтому её цель — текущая сумма; цели внутри остались своими">внутри целей ${cOne(it.planKids)}</div>` : '')
      : it.planOwn != null && it.planKids != null && Math.abs(it.planOwn - it.planKids) >= 1
        ? `<div class="meta" title="внутри заданы свои цели, поэтому здесь показана их сумма">своя ${cOne(it.planOwn)}</div>` : '';
    // Закрытую цель не правят ни суммой, ни долей: она равна «Сейчас» и идёт за ним
    const goalShown = it.closed
      ? `<span class="pinned" title="🔒 закрыто: цель равна текущей сумме и идёт за ней — у ⚡ пересчитывается с курсом">🔒 ${fmt(planSumShown)}</span>`
      : eurCell;
    // У листа цель в его собственной валюте (её и вписывают), у блока и раздела — сводная:
    // там раньше стояло жёсткое «€», и переключатель валюты эту колонку не трогал.
    const aggGoal = planRow == null ? '—' : it.closed
      ? `<span class="pinned" title="🔒 закрыто: цель равна текущей сумме и идёт за ней">🔒 ${cOne(planRow)}</span>`
      : cOne(planRow);
    const planCell = `<td class="r num goal sep">${editable
        ? `${goalShown} <span class="meta">${fesc(cur)}</span>`
        : aggGoal}<span class="sub">${pctCell}</span>${planDiff}</td>`;
    // Отклонение = «Стало» − «Цель»: положительное — перевес, отрицательное — недобор
    const becameEur = (it.eur || 0) + net;
    const dev = planRow != null ? becameEur - planRow : null;   // цель 0 — тоже цель: «здесь не хочу ничего»
    const devPP = dev != null && ctx?.total > 0 ? dev / ctx.total * 100 : null;
    const devCur = editable && cur === '$' ? dev * rateRow : dev;   // dev считается в €
    const devCell = `<td class="r num">${dev == null ? '' : Math.abs(dev) < 1
      ? '<span class="up">✓ в цели</span>'
      : `<span class="${dev > 0 ? 'dev-over' : 'dev-under'}">${dev > 0 ? '+' : '−'}${
          editable ? `${fmt(Math.abs(devCur))} ${fesc(cur)}` : cOne(Math.abs(dev))}<span class="meta devpp" title="на столько пунктов доля ${scopePart} расходится с целевой">${devPP > 0 ? '+' : '−'}${Math.abs(devPP).toFixed(1)} п.п.</span></span>`}</td>`;
    const links = [
      ...(ctx?.movesBySrc?.[path] || []).map(mv => `<div class="meta"><span class="down">${mv.spend ? '↯ потратить' : '→ отдать'} ${fmt(mv.amount)} ${fesc(mv.cur)}</span>${mv.toName ? ` ${mv.spend ? 'на' : 'в'} «${fesc(mv.toName)}»` : mv.spend ? ' <span class="muted">без подписи</span>' : ''} <span class="rowbtn del" data-movedel="${mv.id}" title="убрать">✕</span></div>`),
      ...(ctx?.movesByDst?.[path] || []).map(mv => `<div class="meta"><span class="up">← добрать ${fmt(mv.amount)} ${fesc(mv.cur)}</span> из «${fesc(mv.fromName)}»</div>`),
    ].join('');
    const moveOpen = tgtMove?.from === it.id;
    const moveBtn = editable ? `<span class="rowbtn${moveOpen ? ' on' : ''}" data-tgtmove="${it.id}" title="переложить в другую позицию">↦ переложить</span>` : '';
    cells = `${buyCell}${gainCell}${nowCell}${becameCell}${planCell}${devCell}
      <td class="sep" style="text-align:left">${links}${moveBtn}</td>`;
  }
  return `<tr class="${rowCls}" draggable="true" data-pid="${it.id}">
    <td class="pname" style="--d:${depth}">
      ${it.children.length ? `<span class="caret" data-pfold="${it.id}" title="${folded ? 'развернуть' : 'свернуть'}">${folded ? '▸' : '▾'}</span>` : ''}
      <span class="ed" data-fe="${pfx}:${it.id}:name:text" title="клик — переименовать">${fesc(it.name)}</span>
      ${editable && it.asset_type ? `<span class="pill" data-ftype="${it.id}" title="тип актива — клик">${fesc(it.asset_type)}</span>` : ''}
      ${editable && it.region ? `<span class="pill p2" data-fregion="${it.id}" title="регион инвестиции — клик">${fesc(it.region)}</span>` : ''}
      ${it.rate_symbol ? `<span class="pill btn" data-fqty="${it.id}:${fesc(it.rate_symbol)}" data-hint="${isMassSym(it.rate_symbol) ? '50 г или 1.6 oz' : 'количество'}" title="${qtyTitle(it)}">${qtyText(it)} × ${fesc(it.rate_symbol)}</span>` : ''}
      ${it.no_rate ? '<span class="pill p1" title="курс тикера ещё не загружен — обнови курсы (⟳ вверху)">нет курса</span>' : ''}
    </td>
    ${cells}
    <td class="r" style="width:96px;white-space:nowrap">
      ${it.kind === 'block' ? `<span class="rowbtn" data-${target ? 'tgtadd' : 'fadd'}="section:${it.id}" title="добавить раздел">＋</span>` : ''}
      ${it.kind === 'section' ? `<span class="rowbtn" data-${target ? 'tgtadd' : 'fadd'}="asset:${it.id}" title="добавить актив">＋</span>` : ''}
      ${editable && !it.asset_type ? `<span class="rowbtn" data-ftype="${it.id}" title="задать тип актива">⊙</span>` : ''}
      ${editable && !it.region ? `<span class="rowbtn" data-fregion="${it.id}" title="задать регион (SK/UA/AU/EU/WEB)">🌍</span>` : ''}
      ${editable ? `<span class="rowbtn" data-frate="${it.id}" title="${it.rate_symbol ? 'автоцена: сменить/убрать тикер' : 'автоцена по курсу (BTC, золото, SCHD/IVV/VHT)'}">⚡</span>` : ''}
      ${editable ? `<span class="rowbtn${it.digest ? ' on' : ''}" data-fdig="${it.id}:${it.digest ? 1 : 0}" title="${it.digest ? 'убрать из сведения капитала' : 'взять в сведение капитала — свод по географии'}">🎓</span>` : ''}
      ${lockBtn(it)}
      ${depth === 0 ? sideBtn(it) : ''}
      <span class="rowbtn del" data-findel="${pfx}:${it.id}">✕</span>
    </td>
  </tr>` + (target && tgtMove?.from === it.id ? tgtMoveForm(it, ctx) : '')
    // Контекст части передаём целиком и меняем только то, что меняется с уровнем: раньше поля
    // перечислялись руками, и новое (как planWithout) молча не доезжало до вложенных строк.
    + (folded ? '' : it.children.map(c => portRows(c, depth + 1, { ...ctx, tgt: target,
      parentEur: it.eur, parentName: it.name, parentTarget: it.planEur,
      path: (ctx?.path || '') + '/' + (it.name || '').trim().toLowerCase() })).join(''));
}

const finIsMobile = () => window.matchMedia('(max-width: 768px)').matches;

// телефон: строка финансов двухстрочной карточкой — имя и сумма сверху, метки/кнопки снизу.
// Внутренние span'ы (с data-fe / data-*) переезжают как есть, поэтому биндинги не трогаем.
function fRow({ lead = '', name, amount = '', meta = '', actions = '', cls = '' }) {
  return `<div class="frow ${cls}">
    <div class="fr-top">${lead}<span class="fr-name${cls.includes('done') ? ' done' : ''}">${name}</span>${amount ? `<span class="fr-amt">${amount}</span>` : ''}</div>
    ${meta || actions ? `<div class="fr-bot">${meta}${actions ? `<span class="fr-act">${actions}</span>` : ''}</div>` : ''}
  </div>`;
}

// телефон: портфель карточками в столбик вместо широкой таблицы (data-* те же — биндинги работают)
// Форма переноса: раскрывается строкой под позицией и больше нигде не появляется.
// Считает последствия для обеих сторон до того, как перенос создан.
function tgtMoveForm(from, ctx) {
  const cap = ctx?.total || 0;
  const rate = ctx?.rate || 1.08;
  const eurOf = (n) => n.eur || 0;
  const planOf = (n) => n.planEur || 0;
  const devOf = (n, extra = 0) => planOf(n) > 0 ? (eurOf(n) + extra) - planOf(n) : null;
  const pp = (v) => cap > 0 ? v / cap * 100 : 0;

  // куда можно переложить — листья целевого, кроме этой; сверху те, кому недостаёт больше
  const leaves = [];
  const walk = (ns, pre) => (ns || []).forEach(n => {
    const kids = n.children || [];
    if ((n.kind === 'asset' || !kids.length) && n.id !== from.id) {
      leaves.push({ n, label: pre ? `${pre} · ${n.name}` : n.name, need: Math.max(0, planOf(n) - eurOf(n)) });
    }
    walk(kids, pre || n.name);
  });
  walk(ctx?.tree || [], '');
  leaves.sort((a, b) => b.need - a.need);

  const to = leaves.find(l => l.n.id === tgtMove.to) || leaves[0];
  const amt = tgtMove.amount;
  const surplus = Math.max(0, eurOf(from) - planOf(from));
  const need = to ? to.need : 0;
  const curF = from.currency ?? '€';

  const prev = (n, delta) => {
    const d0 = devOf(n), d1 = devOf(n, delta);
    const cls = (v) => v == null ? '' : Math.abs(pp(v)) < 0.05 ? 'ok-dev' : v > 0 ? 'dev-over' : 'dev-under';
    return `<span class="mono">${fesc(n.name)}</span>
      <span class="num">${fmt(eurOf(n))} <i class="arr">→</i> ${fmt(eurOf(n) + delta)} €</span>
      <span class="num">${d0 == null ? '<span class="meta">цель не задана</span>'
        : `<span class="${cls(d0)}">${d0 >= 0 ? '+' : '−'}${Math.abs(pp(d0)).toFixed(1)}</span> <i class="arr">→</i> <span class="${cls(d1)}">${d1 >= 0 ? '+' : '−'}${Math.abs(pp(d1)).toFixed(1)} п.п.</span>`}</span>`;
  };

  return `<tr class="tgtform-row"><td class="formcell" colspan="8"><div class="tgtform">
    <div class="frow"><span class="flab">Куда</span>
      <select class="fbox" id="tgtMoveTo">
        <option value="spend"${tgtMove.spend ? ' selected' : ''}>↯ потратить (вписать куда)</option>
        ${leaves.map(l => `<option value="${l.n.id}"${!tgtMove.spend && to && l.n.id === to.n.id ? ' selected' : ''}>${fesc(l.label)}${l.need > 0 ? ` — не хватает ${fmt(l.need)}` : ''}</option>`).join('')}</select>
      <span class="fhint">${tgtMove.spend ? '<span class="dev-over">деньги уйдут из портфеля насовсем</span>'
        : need > 0 ? `<span class="dev-under">не хватает ${fmt(need)} €</span>` : '<span class="meta">эта позиция уже в цели</span>'}</span>
    </div>
    ${tgtMove.spend ? `<div class="frow"><span class="flab">На что</span>
      <input class="fbox" id="tgtMoveNote" value="${fesc(tgtMove.note ?? '')}" placeholder="куплю айфон, заплачу налог…">
      <span class="fhint">попадёт в список «Потратим» под портфелем</span></div>` : ''}
    <div class="frow"><span class="flab">Сколько</span>
      <input class="fbox amt" id="tgtMoveAmt" inputmode="decimal" value="${amt ?? ''}" placeholder="0"> 
      <span class="fhint">
        ${surplus > 0 ? `<span class="quick" data-mvq="${Math.round(surplus)}">всё, что сверх · ${fmt(surplus)}</span>` : ''}
        ${need > 0 ? `<span class="quick" data-mvq="${Math.round(need)}">сколько не хватает · ${fmt(need)}</span>` : ''}
        <span class="meta">${fesc(curF)}</span>
      </span>
    </div>
    ${amt > 0 && (tgtMove.spend || to) ? `<div class="mvprev">
      <span class="pv-h">${tgtMove.spend ? 'станет после траты' : 'станет после переноса'}</span>
      ${prev(from, -(curF === '$' ? amt / rate : amt))}
      ${tgtMove.spend ? `<span class="mono">${fesc(tgtMove.note || 'трата')}</span>
        <span class="num dev-over">− ${fmt(amt)} ${fesc(curF)}</span>
        <span class="num meta">уходит из капитала</span>` : prev(to.n, (curF === '$' ? amt / rate : amt))}
    </div>` : ''}
    <div class="frow"><span class="flab"></span>
      <span><span class="pill btn ok" id="tgtMoveGo">${tgtMove.spend ? 'потратить' : 'переложить'}</span> <span class="pill btn" id="tgtMoveCancel">отмена</span></span>
      <span class="fhint">${tgtMove.spend ? 'трата будет видна в строке и в списке под портфелем' : 'создастся обычная перестановка — её видно в строке и можно удалить'}</span>
    </div>
  </div></td></tr>`;
}

function portCard(it, depth, ctx) {
  const target = true;   // экран один
  const pfx = 'tgt';
  const editable = it.kind === 'asset' || !it.children.length;
  const folded = portFold.has(it.id);
  const cur = it.currency ?? '€';
  const val = editable
    ? `<span class="ed num" data-fe="${pfx}:${it.id}:value:num">${it.value != null ? fmt(it.value) : '—'}</span> <span class="meta">${cur}</span>`
    : `<span class="num" title="${cAlt(it.eur)}">${cOne(it.eur)}</span>`;
  const g = (!target && it.invested != null && it.invested && !(editable && it.buy_value == null)) ? (it.investedCur - it.invested) / it.invested * 100 : null;
  const pTot = !target && ctx?.total > 0 && it.eur > 0 ? it.eur / ctx.total * 100 : null;
  const pCat = !target && ctx?.parentEur > 0 && it.eur > 0 ? it.eur / ctx.parentEur * 100 : null;   // внутри своего раздела
  let meta;
  if (target) {
    const path = (ctx?.path || '') + '/' + (it.name || '').trim().toLowerCase();
    // Рамки те же, что в таблице: внутри своего раздела (прямого родителя) и внутри своей части
    const scopeIn = `в «${fesc(ctx?.parentName || '')}»`;
    const scopePart = ctx?.partTitle ? `в части «${fesc(ctx.partTitle)}»` : 'в портфеле';
    const nowIn = depth > 0 && ctx?.parentEur > 0 && it.eur > 0 ? it.eur / ctx.parentEur * 100 : null;
    const nowPart = ctx?.total > 0 && it.eur > 0 ? it.eur / ctx.total * 100 : null;
    const nowAll = ctx?.allTotal > 0 && Math.abs(ctx.allTotal - (ctx.total || 0)) >= 0.5 && it.eur > 0
      ? it.eur / ctx.allTotal * 100 : null;
    const planIn = depth > 0 && ctx?.parentTarget > 0 && Math.abs(ctx.parentTarget - (ctx.planTotal || 0)) >= 0.5
      && it.planEur > 0 ? it.planEur / ctx.parentTarget * 100 : null;
    const planPct = ctx?.planTotal > 0 && it.planEur > 0 ? it.planEur / ctx.planTotal * 100 : null;
    // «Сейчас» показано крупным числом как есть; «стало» = плюс переносы
    const net = ctx?.netByPath?.[path] || 0;
    const netCur = cur === '$' ? net * (ctx?.rate || 1.08) : net;   // в валюте позиции
    const becameStr = net === 0 ? ''
      : `<span class="${net > 0 ? 'up' : 'down'}">стало ${editable ? fmt((it.value || 0) + netCur) + ' ' + fesc(cur) : cOne((it.eur || 0) + net)}</span>`;
    const capT = ctx?.total || 0;
    const planRow = it.planEur;
    const gap = planRow != null ? ((it.eur || 0) + net) - planRow : null;   // стало − цель, в €
    const pEur = planRow;
    // доля цели — в сумме целей части, как в таблице; вписанная переводится в сумму
    const pctBox = (it.children || []).some(c => c.planEur != null)
      ? `<span title="цель складывается из вложенных">${planPct != null ? planPct.toFixed(1) : '—'}%</span>`
      : `<span class="ed${it.planPin === 'pct' ? ' pinned' : ''}" data-fgoalpct="${it.id}:${(ctx?.planWithout?.(it.id) ?? 0).toFixed(2)}:${capT.toFixed(2)}:${ctx?.rate || 1.08}:${cur}" title="доля в сумме целей ${scopePart} — ${fmt(ctx?.planTotal || 0)} € (клик — вписать)">${planPct != null ? planPct.toFixed(1) : '—'}%</span>`;
    const planStr = editable
      ? `<span class="meta">цель: ${pctBox} / <span class="ed${it.planPin === 'eur' ? ' pinned' : ''}" data-fe="tgt:${it.id}:target_value:num" title="цель суммой (клик закрепит её)">${pEur != null ? fmt(pEur) : '—'}</span> ${fesc(cur)}</span>`
      : `<span class="meta">цель: ${pctBox} / ${pEur != null ? cOne(pEur) : '—'}</span>`;
    const gapStr = gap == null ? '' : Math.abs(gap) < 1 ? '<span class="up">✓ в цели</span>'
      : gap > 0 ? `<span class="dev-over">перевес ${cOne(gap)}</span>` : `<span class="dev-under">недобор ${cOne(-gap)}</span>`;
    const links = [
      ...(ctx?.movesBySrc?.[path] || []).map(mv => `<span class="meta"><span class="down">→ отдать ${fmt(mv.amount)} ${fesc(mv.cur)}</span> в «${fesc(mv.toName)}» <span class="rowbtn del" data-movedel="${mv.id}" title="убрать связку">✕</span></span>`),
      ...(ctx?.movesByDst?.[path] || []).map(mv => `<span class="meta"><span class="up">← добрать ${fmt(mv.amount)} ${fesc(mv.cur)}</span> из «${fesc(mv.fromName)}»</span>`),
    ].join(' ');
    const shareStr = (nowPart == null ? '' : `<span class="meta" title="доля суммы ${nowIn != null ? scopeIn + ' / доля ' : ''}${scopePart}${nowAll != null ? ' / доля во всём портфеле' : ''}">доля ${
        nowIn != null ? `<b>${nowIn.toFixed(1)}%</b> / ` : ''}${nowPart.toFixed(1)}%${nowAll != null ? ` / ${nowAll.toFixed(1)}%` : ''}</span>`)
      // долю цели в части показывает сама строка «цель:» ниже — здесь только рамка раздела
      + (planIn == null ? '' : `<span class="meta" title="доля цели в цели ${scopeIn} — ${fmt(ctx.parentTarget)} €">в цели ${scopeIn} <b>${planIn.toFixed(1)}%</b></span>`);
    meta = `${becameStr} ${planStr} ${gapStr}${links ? '<br>' + links : ''} ${shareStr}`;
  } else {
    meta = `${g != null ? `<span class="${g >= 0 ? 'up' : 'down'}">${g >= 0 ? '+' : ''}${g.toFixed(1)}%</span>` : ''}
       ${pCat != null ? `<span class="meta" title="доля внутри своего блока"><b>${pCat.toFixed(1)}% кат.</b></span>` : ''}
       ${pTot != null ? `<span class="meta" title="доля от всего портфеля">${pTot.toFixed(1)}%${pCat != null ? ' общ.' : ' портфеля'}</span>` : ''}
       ${it.rate_symbol ? `<span class="pill btn" data-fqty="${it.id}:${fesc(it.rate_symbol)}" data-hint="${isMassSym(it.rate_symbol) ? '50 г или 1.6 oz' : 'количество'}" title="${qtyTitle(it)}">${qtyText(it)}×${fesc(it.rate_symbol)}</span>` : ''}`;
  }
  const addPfx = target ? 'tgtadd' : 'fadd';
  const actions = `
    ${it.kind === 'block' ? `<span class="rowbtn" data-${addPfx}="section:${it.id}">＋ раздел</span>` : ''}
    ${it.kind === 'section' ? `<span class="rowbtn" data-${addPfx}="asset:${it.id}">＋ актив</span>` : ''}
    ${editable ? `<span class="rowbtn" data-frate="${it.id}" title="автоцена">⚡</span>` : ''}
    ${editable ? `<span class="rowbtn" data-fregion="${it.id}" title="регион инвестиции (SK/UA/AU/EU/WEB)">🌍${it.region ? ' ' + fesc(it.region) : ''}</span>` : ''}
    ${editable ? `<span class="rowbtn${it.digest ? ' on' : ''}" data-fdig="${it.id}:${it.digest ? 1 : 0}" title="${it.digest ? 'убрать из сведения' : 'в сведение капитала'}">🎓</span>` : ''}
    ${lockBtn(it)}
    ${depth === 0 ? sideBtn(it) : ''}
    <span class="rowbtn del" data-findel="${pfx}:${it.id}">✕</span>`;
  return `<div class="pcard ${it.kind}" style="--d:${depth}" data-pid="${it.id}">
    <div class="pc-top">
      ${it.children.length ? `<span class="caret" data-pfold="${it.id}">${folded ? '▸' : '▾'}</span>` : '<span class="caret"></span>'}
      <span class="ed pc-name" data-fe="${pfx}:${it.id}:name:text">${fesc(it.name)}</span>
      <span class="pc-val">${val}</span>
    </div>
    <div class="pc-meta">${meta}<span class="pc-actions">${actions}</span></div>
  </div>` + (folded ? '' : it.children.map(c => portCard(c, depth + 1, { ...ctx, tgt: target,
      parentEur: it.eur, parentName: it.name, parentTarget: it.planEur,
      path: (ctx?.path || '') + '/' + (it.name || '').trim().toLowerCase() })).join(''));
}

// диаграмма аллокации: доли с процентами внутри, каждая своим цветом
// Палитра категорий живёт в токенах (style.css): в тёмной теме те же роли, другие значения
const PIE_COLORS = ['var(--cat1)', 'var(--cat2)', 'var(--cat3)', 'var(--cat4)', 'var(--cat5)',
  'var(--cat6)', 'var(--cat7)', 'var(--cat8)', 'var(--cat9)', 'var(--cat10)'];

function allocPie(byType, total) {
  const R = 86, C = 110;
  let a0 = -Math.PI / 2;
  const slices = byType.map(([name, v], i) => {
    const frac = v / total;
    const a1 = a0 + frac * 2 * Math.PI;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = a => [C + R * Math.cos(a), C + R * Math.sin(a)];
    const [x0, y0] = p(a0), [x1, y1] = p(a1);
    const mid = (a0 + a1) / 2;
    const [lx, ly] = [C + R * 0.62 * Math.cos(mid), C + R * 0.62 * Math.sin(mid)];
    const path = frac > 0.999
      ? `<circle cx="${C}" cy="${C}" r="${R}" fill="${PIE_COLORS[i % PIE_COLORS.length]}"/>`
      : `<path d="M${C},${C} L${x0.toFixed(1)},${y0.toFixed(1)} A${R},${R} 0 ${large} 1 ${x1.toFixed(1)},${y1.toFixed(1)} Z"
          fill="${PIE_COLORS[i % PIE_COLORS.length]}"/>`;
    const label = frac >= 0.055
      ? `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" dominant-baseline="middle"
          fill="var(--on-cat)" font-size="13" font-weight="700">${(frac * 100).toFixed(frac < 0.1 ? 1 : 0)}%</text>` : '';
    a0 = a1;
    return path + label;
  }).join('');
  return `<svg viewBox="0 0 220 220" width="220" height="220" style="flex:0 0 auto">${slices}</svg>`;
}

// ===== Секции =====
// доход в месяц в своей валюте: из тела×ставки, если заданы; иначе из фиксированной суммы
function incMonthly(i) {
  if ((i.principal ?? 0) > 0 && (i.rate ?? 0) > 0) {
    const per = i.principal * i.rate / 100;
    return i.rate_period === 'monthly' ? per : per / 12;
  }
  return i.period === 'monthly' ? i.amount : i.period === 'yearly' ? i.amount / 12 : 0;
}
const RATEPER = { yearly: 'год', monthly: 'мес' };
const ASSET_TYPES = ['депозит', 'аренда', 'дивиденды', 'облигации', 'кэшбэк', 'роялти', 'прочее'];

// пассивный доход — всегда открыт, скрытие портфеля его не прячет
function secIncome(d, s) {
  return `
  <div class="sec">Пассивный доход</div>
  <div class="card">
    <div class="meta" style="margin-bottom:6px">💸 ПАССИВНЫЙ ДОХОД · ~${fmt(s.monthlyIncome)} € / мес</div>
    ${d.income.map(i => {
      const calc = (i.principal ?? 0) > 0 && (i.rate ?? 0) > 0;   // считаем из тела×ставки
      return `
      <div class="task">
        <span class="t ed" data-fe="income:${i.id}:name:text">${fesc(i.name)}</span>
        <span class="pill btn" data-inctype="${i.id}" title="тип актива — клик">${fesc(i.asset_type) || '＋ тип'}</span>
        ${calc ? `
        <span class="ed meta num" data-fe="income:${i.id}:principal:num" title="тело инвестиции/депозита">${fmt(i.principal)}</span>
        <span class="pill btn" data-inccur="${i.id}:${i.currency}" title="сменить валюту">${fesc(i.currency)}</span>
        <span class="ed meta num" data-fe="income:${i.id}:rate:num" title="% доходности">${(+i.rate).toLocaleString('ru-RU')}%</span>
        <span class="pill btn" data-incrper="${i.id}:${i.rate_period}" title="период ставки — клик">/${RATEPER[i.rate_period] ?? 'год'}</span>
        <span class="num acc" title="расчётный доход">= ${fmt(incMonthly(i))} ${fesc(i.currency)}/мес</span>`
        : `
        <span class="pill btn" data-incper="${i.id}:${i.period}" title="период — клик">${PERIOD[i.period] ?? i.period}</span>
        <span class="pill btn" data-inccur="${i.id}:${i.currency}" title="сменить валюту">${fesc(i.currency)}</span>
        <span class="ed num acc" data-fe="income:${i.id}:amount:num" title="фикс. сумма">${fmt(i.amount)}</span>`}
        ${i.next_date ? `<span class="ed meta num" data-fe="income:${i.id}:next_date:date" title="следующее поступление">${i.next_date}</span>`
          : `<span class="ed meta" data-fe="income:${i.id}:next_date:date" title="дата следующего поступления">＋ дата</span>`}
        <span class="rowbtn del" data-findel="income:${i.id}">✕</span>
      </div>`;
    }).join('') || '<div class="empty">депозиты, аренда, дивиденды — тело инвестиции и % доходности → доход в месяц</div>'}
    <div class="task finadd">
      <input id="incName" placeholder="источник: депозит Тинькофф, аренда…">
      <select id="incType">${ASSET_TYPES.map(t => `<option>${t}</option>`).join('')}</select>
      <input id="incPrincipal" placeholder="сумма вложения" style="width:120px">
      <select id="incCur"><option>€</option><option>$</option></select>
      <input id="incRate" placeholder="% дох." style="width:70px">
      <select id="incRatePer"><option value="yearly">% в год</option><option value="monthly">% в мес</option></select>
      <span class="pill btn ok" id="incAdd">＋</span>
    </div>
    <div class="meta" style="margin-top:4px;opacity:.7">Доход считается: сумма × % (нормируется в месяц). Для фикс. поступления оставь % пустым и впиши сумму после добавления.</div>
  </div>`;
}



function secPortfolio(d, s) {
  const tgt = true;   // единый экран портфеля: и стоимость, и цели в одной таблице
  const tree = tgt ? (d.targetPortfolio || []) : (d.portfolio || []);
  // Две части портфеля: активы (работают) и пассивы (вещи, которые не зарабатывают).
  // Метка живёт на блоке верхнего уровня, поэтому части — это просто два набора блоков,
  // и математика каждой считается от её собственного тотала. Общая — сверху.
  // Три части: активы работают, пассивы — вещи, семейное — общий котёл.
  // Семейное в капитал НЕ входит: это не мои деньги, а общие, у них своя арифметика.
  const sideOf = sideKey;
  const acts = tree.filter(n => sideOf(n) === 'act');
  const safes = tree.filter(n => sideOf(n) === 'safe');
  const pass = tree.filter(n => sideOf(n) === 'use');
  const froz = tree.filter(n => sideOf(n) === 'frozen');
  const debtsN = tree.filter(n => sideOf(n) === 'debt');
  // Семья — портфели близких: их собираем здесь же, но это не мои деньги. Ни в капитал,
  // ни в «весь объём», ни в доли они не входят — у части своя арифметика, как у обязательств.
  const fams = tree.filter(n => sideOf(n) === 'fam');
  const split = safes.length > 0 || pass.length > 0 || froz.length > 0 || debtsN.length > 0 || fams.length > 0;
  const sumEur = ns => ns.reduce((a, b) => a + (b.eur || 0), 0);
  const actTotal = sumEur(acts), safeTotal = sumEur(safes), pasTotal = sumEur(pass);
  const frozTotal = sumEur(froz), debtTotal = sumEur(debtsN), famTotal = sumEur(fams);
  // Капитал — только то, что работает или держится про запас: инвестиции и резерв.
  // Вещи, заморозка и долги фиксируются внизу таблицы и в капитал не идут.
  const rootTotal = tgt ? actTotal + safeTotal : s.portfolioTotal;
  // «Весь объём» — всё, чем владеешь: капитал, вещи и заморозка. Обязательства сюда
  // не входят и не вычитаются: они живут отдельной строкой и ни в один итог не лезут.
  // Чистыми (за вычетом долгов) показываем справкой под итогом, чтобы цифра не пропала.
  const allTotal = rootTotal + pasTotal + frozTotal;
  const netTotal = allTotal - debtTotal;
  // Цель узла задаётся долей ИЛИ суммой: закреплено то поле, что заполнено, второе выводится.
  // Если своей цели нет — берём сумму вложенных. Бэкенд (calcNode) для узлов с детьми всегда
  // отдаёт сумму и собственное target_value игнорирует, поэтому считаем здесь.
  if (tgt) {
    const rateP = s.rate || d.rate || 1.08;
    const setPlan = (n, base) => {
      const kids = n.children || [];
      kids.forEach(c => setPlan(c, base));
      // 🔒 закрытая позиция: цель равна тому, что в ней сейчас, и идёт за ней — у ⚡-позиций
      // пересчитывается с курсом. Отсюда отклонение всегда ноль: добирать нечего.
      // Это сильнее и своей цели, и целей внутри: закрыли — значит вопрос снят.
      // доля считается от своей части портфеля — от того же тотала, что и «Сейчас %»
      const own = n.closed ? (n.eur || 0)
        : n.target_pct != null ? n.target_pct / 100 * base
        : n.target_value != null ? ((n.currency ?? '€') === '$' ? n.target_value / rateP : n.target_value)
        : null;
      const kidsSum = kids.reduce((a, c) => a + (c.planEur || 0), 0);
      const kidsHave = kids.some(c => c.planEur != null);
      n.planKids = kids.length ? kidsSum : null;
      // Цель листа неприкосновенна: родитель на неё не влияет. Если внутри цели заданы —
      // цель узла это их сумма, своя используется только когда внутри целей нет.
      n.planEur = n.closed ? own : kidsHave ? kidsSum : (own != null ? own : null);
      n.planOwn = own;                                                                   // своя, даже если не в ходу
      n.planPin = n.target_pct != null ? 'pct' : n.target_value != null ? 'eur' : null;   // что закреплено
    };
    acts.forEach(n => setPlan(n, actTotal));
    safes.forEach(n => setPlan(n, safeTotal));
    pass.forEach(n => setPlan(n, pasTotal));
    froz.forEach(n => setPlan(n, frozTotal));
    debtsN.forEach(n => setPlan(n, debtTotal));
    fams.forEach(n => setPlan(n, famTotal));
  }
  const sumPlan = ns => ns.reduce((a, b) => a + (b.planEur || 0), 0);
  const actPlan = tgt ? sumPlan(acts) : 0, safePlan = tgt ? sumPlan(safes) : 0;
  const pasPlan = tgt ? sumPlan(pass) : 0, frozPlan = tgt ? sumPlan(froz) : 0;
  const debtPlan = tgt ? sumPlan(debtsN) : 0, famPlan = tgt ? sumPlan(fams) : 0;
  const planTotal = actPlan + safePlan;   // цель по капиталу: инвестиции и резерв
  // Мониторинг: один и тот же вопрос «сколько чего» в трёх разрезах.
  // Блоки — своя схема пользователя (защита/рост/развитие), по ней и проваливаемся вглубь;
  // типы и регионы — плоские срезы по листьям.
  // Разбор идёт по одной части за раз: у активов и пассивов свои цели, смешивать их в одной
  // диаграмме нечестно — доли получились бы от чужого тотала.
  const monSide = split ? (localStorage.monSide ?? 'act') : 'all';
  const monBy = { act: [acts, actTotal, actPlan], safe: [safes, safeTotal, safePlan],
    use: [pass, pasTotal, pasPlan], frozen: [froz, frozTotal, frozPlan], debt: [debtsN, debtTotal, debtPlan],
    fam: [fams, famTotal, famPlan],
    all: [[...acts, ...safes], rootTotal, planTotal] };
  const [monTree, monRoot, monRootPlan] = monBy[monSide] || monBy.all;
  const findKid = (ns, id) => (ns || []).find(n => n.id === id);
  let monLevel = monTree, monCrumbs = [];
  if (tgt && monCut === 'blocks') {
    for (const id of monPath) {
      const n = findKid(monLevel, id);
      if (!n) { monPath = monPath.slice(0, monCrumbs.length); break; }
      monCrumbs.push({ id: n.id, name: n.name });
      monLevel = n.children || [];
    }
    if (!monLevel.length && monCrumbs.length) {   // провалились в лист — возвращаемся на уровень выше
      monCrumbs.pop(); monPath = monPath.slice(0, -1);
      monLevel = monCrumbs.reduce((acc, c) => (findKid(acc, c.id)?.children || []), monTree);
    }
  }
  let catRows = [];
  if (tgt) {
    if (monCut === 'blocks') {
      catRows = monLevel.map(n => ({
        ty: n.name || '—', id: n.id, drill: (n.children || []).length > 0,
        now: n.eur || 0, plan: n.planEur ?? 0, hasPlan: n.planEur != null,
      }));
    } else {
      // Валютный разрез: доля капитала в каждой валюте — такой же риск, как перекос
      // по типам активов, и у него должна быть цель. У позиции валюта есть всегда.
      const field = monCut === 'types' ? 'asset_type' : monCut === 'cur' ? 'currency' : 'region';
      const none = monCut === 'types' ? 'без типа' : monCut === 'cur' ? '€' : 'без региона';
      const acc = {};
      const walk = ns => (ns || []).forEach(n => {
        const kids = n.children || [];
        if (n.kind === 'asset' || !kids.length) {
          const k = n[field] || none;
          (acc[k] ||= { now: 0, plan: 0, hasPlan: false });
          acc[k].now += n.eur || 0;
          if (n.planEur != null) { acc[k].plan += n.planEur; acc[k].hasPlan = true; }
        }
        walk(kids);
      });
      walk(monTree);
      catRows = Object.entries(acc).map(([ty, v]) => ({ ty, id: null, drill: false, ...v }));
      // цель, которую не на кого разложить (у узла есть своя, а внутри целей нет)
      const laid = catRows.reduce((a, r) => a + (r.hasPlan ? r.plan : 0), 0);
      if (monRootPlan - laid > 1) catRows.push({ ty: 'не расписано', id: null, drill: false, now: 0, plan: monRootPlan - laid, hasPlan: true });
    }
  }
  // доли считаем внутри уровня — вопрос «сколько чего ЗДЕСЬ», а не от всего портфеля.
  // «Сейчас» — доля в сумме сейчас, «Цель» — доля в сумме целей: каждая колонка сходится
  // в 100%, и п.п. показывают перекос структуры, а не то, что цели ещё не добраны.
  // Полоски «сейчас/цель» считались так всегда — числа в списке от них расходились.
  const monTotal = catRows.reduce((a, r) => a + r.now, 0);
  const monPlanTotal = catRows.reduce((a, r) => a + (r.hasPlan ? r.plan : 0), 0);
  catRows = catRows.map(r => {
    const nowP = monTotal > 0 ? r.now / monTotal * 100 : 0;
    const planP = monPlanTotal > 0 ? r.plan / monPlanTotal * 100 : 0;
    return { ...r, nowP, planP, dev: r.hasPlan ? r.now - r.plan : null, devP: r.hasPlan ? nowP - planP : null };
  }).filter(r => r.now > 0 || r.plan > 0)
    .sort((a, b) => {
      const ia = catOrder.indexOf(a.ty), ib = catOrder.indexOf(b.ty);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 1e6 : ia) - (ib === -1 ? 1e6 : ib);
      return Math.abs(b.devP ?? -1) - Math.abs(a.devP ?? -1) || b.now - a.now;
    });
  const catMaxP = Math.max(1, ...catRows.map(r => Math.max(r.nowP, r.planP)));
  // Капитал, не покрытый ни одной целью: без этой строки деньги молча растворяются.
  // Считаем внутри разбираемой части — у активов и пассивов свои цели и свой капитал.
  const capWhat = { act: 'инвестиций', safe: 'резерва', use: 'пользовательских активов',
    frozen: 'замороженного', debt: 'обязательств' }[monSide] || 'капитала';
  const capGap = monRoot - monRootPlan;
  const capNote = !tgt || monRoot <= 0 ? '' : Math.abs(capGap) < 1
    ? `<div class="bsum"><span class="ok-dev">✓ цели покрывают ${monSide === 'all' ? 'весь капитал' : 'всю часть'}</span></div>`
    : capGap > 0
      ? `<div class="bsum"><span class="dev-over">не распределено ${fmt(capGap)} €</span> <span class="meta">${(capGap / monRoot * 100).toFixed(1)}% ${capWhat} без цели — эти деньги никуда не отнесены</span></div>`
      : `<div class="bsum"><span class="dev-under">целей на ${fmt(-capGap)} € больше</span> <span class="meta">сумма целей ${fmt(monRootPlan)} при ${fmt(monRoot)} размещённых</span></div>`;
  const rctx = { total: rootTotal, planTotal, parentEur: rootTotal, tgt, tree, path: '' };
  if (tgt) {   // ручные связки ребаланса (из target_moves): сопоставляем id позиций с путём/именем
    const byId = {};
    const mapIds = (ns, pre, side) => (ns || []).forEach(n => { const p = pre + '/' + (n.name || '').trim().toLowerCase(); byId[n.id] = { path: p, name: n.name, cur: n.currency ?? '€', side }; mapIds(n.children, p, side); });
    mapIds(acts, '', 'act'); mapIds(safes, '', 'safe'); mapIds(pass, '', 'use');
    mapIds(froz, '', 'frozen'); mapIds(debtsN, '', 'debt'); mapIds(fams, '', 'fam');
    const rate = s.rate || d.rate || 1.08;   // курс лежит в summary (s.rate), не в d
    rctx.rate = rate;                        // нужен строкам: суммы показываем в валюте позиции
    const inCur = (eur, cur) => cur === '$' ? eur * rate : eur;   // amount хранится в €, показываем в валюте стороны
    rctx.movesBySrc = {}; rctx.movesByDst = {}; rctx.netByPath = {};
    // чистая дельта транзакций в € — узлу и всем его предкам (пути = префиксы), чтобы «Сейчас»
    // и «Стало» сходились и на разделах/блоках, а не только на листьях
    const addNet = (path, delta) => {
      let p = '';
      for (const seg of path.split('/').filter(Boolean)) { p += '/' + seg; rctx.netByPath[p] = (rctx.netByPath[p] || 0) + delta; }
    };
    rctx.spends = [];
    (d.targetMoves || []).forEach(mv => {
      const a = byId[mv.from_id]; if (!a) return;
      const b = byId[mv.to_id];
      // Получателя нет по замыслу (to_id пуст) — это трата. Если же получатель указан, но не найден,
      // связка битая: молча списывать по ней деньги нельзя, поэтому пропускаем.
      if (mv.to_id == null) {
        const note = (mv.to_note || '').trim();
        rctx.spends.push({ id: mv.id, note, eur: mv.amount, side: a.side,
          amount: inCur(mv.amount, a.cur), cur: a.cur, fromName: a.name });
        (rctx.movesBySrc[a.path] ||= []).push({ id: mv.id, amount: inCur(mv.amount, a.cur), cur: a.cur,
          toName: note, spend: true });
        addNet(a.path, -mv.amount);
        return;
      }
      if (!b) return;
      (rctx.movesBySrc[a.path] ||= []).push({ id: mv.id, amount: inCur(mv.amount, a.cur), cur: a.cur, toName: b.name });
      (rctx.movesByDst[b.path] ||= []).push({ id: mv.id, amount: inCur(mv.amount, b.cur), cur: b.cur, fromName: a.name });
      addNet(a.path, -mv.amount); addNet(b.path, mv.amount);   // mv.amount хранится в €
    });
  }
  // Часть портфеля: свой тотал, свой план, своё отклонение. Контекст строк тоже свой —
  // доли внутри части считаются от неё, а не от общего капитала.
  const parts = split
    ? [{ key: 'act', title: 'ИНВЕСТИЦИИ', hint: 'работают на капитал', nodes: acts, now: actTotal, plan: actPlan },
       { key: 'safe', title: 'РЕЗЕРВ · ПОДУШКА', hint: 'неприкосновенный запас', nodes: safes, now: safeTotal, plan: safePlan },
       { key: 'use', title: 'ПОЛЬЗОВАТЕЛЬСКИЕ АКТИВЫ', hint: 'вещи, которыми пользуешься', nodes: pass, now: pasTotal, plan: pasPlan, off: true },
       { key: 'frozen', title: 'ЗАМОРОЖЕННЫЕ АКТИВЫ', hint: 'вне оборота, в капитал не идут', nodes: froz, now: frozTotal, plan: frozPlan, off: true },
       { key: 'debt', title: 'ОБЯЗАТЕЛЬСТВА · ДОЛГИ', hint: 'вне капитала', nodes: debtsN, now: debtTotal, plan: debtPlan, off: true },
       { key: 'fam', title: 'СЕМЬЯ', hint: 'портфели близких — не мои деньги', nodes: fams, now: famTotal, plan: famPlan, off: true }]
      .filter(p => p.nodes.length)
    : [{ key: 'act', title: '', hint: '', nodes: acts, now: actTotal, plan: actPlan }];
  const partNet = ns => ns.reduce((a, n) => a + (rctx.netByPath?.['/' + (n.name || '').trim().toLowerCase()] || 0), 0);
  // Вне объёма: обязательства (чужие деньги, которые я должен) и семья (не мои деньги вовсе).
  // Ни в итог, ни в цель, ни в доли эти части не входят — у каждой своя арифметика.
  const allNet = partNet(tree.filter(n => !OUT_VOL.includes(sideOf(n))));
  const allPlan = planTotal + pasPlan + frozPlan;   // цель по всему объёму: без обязательств, как и сумма
  const capParts = [acts.length, safes.length].filter(Boolean).length;   // из чего сложен капитал
  // Сколько цели наберётся в части без этого узла. Нужно, чтобы вписанная доля в целевой
  // структуре вышла точной: x / (x + остальные) = p ⇒ x = остальные × p/(1−p).
  // Правило то же, что в setPlan: у узла с целями внутри цель — их сумма.
  const planOf = (n, skip) => {
    const kids = (n.children || []).map(c => planOf(c, skip));
    if (kids.some(v => v != null)) return kids.reduce((a, v) => a + (v || 0), 0);
    return n.id === skip ? null : (n.planOwn ?? null);
  };
  const planWithout = (ns, skip) => ns.reduce((a, n) => a + (planOf(n, skip) || 0), 0);
  // Рамка самого верхнего уровня — часть портфеля: доли блоков считаются от неё,
  // и её имя подставляется в подсказки, чтобы «процент от чего» читался со строки.
  const partCtx = p => ({ ...rctx, total: p.now, planTotal: p.plan, parentEur: p.now, partTitle: p.title,
    allTotal: OUT_VOL.includes(p.key) ? 0 : allTotal,   // вне объёма — доли «всего» нет
    planWithout: id => planWithout(p.nodes, id) });
  // Шапка части — та же сетка колонок, что у строк: суммы стоят под своими заголовками
  const partHead = p => {
    const net = partNet(p.nodes);
    const dev = p.plan > 0 ? p.now + net - p.plan : null;
    // Доля части — под её суммой, как доли у строк: читается вместе с числом, а не
    // в подписи имени. У частей капитала — доля капитала, у остальных — доля всего
    // портфеля: доля капитала для вещей и долгов смысла не имеет.
    // Знаменатель у всех частей один — весь объём: так доли складываются в 100% и их
    // можно сравнивать между собой. У обязательств доли нет: они не входят в объём.
    const share = !OUT_VOL.includes(p.key) && allTotal > 0 && Math.abs(allTotal - p.now) >= 0.5
      ? `<span class="sub" title="доля во всём объёме (капитал + вещи + заморозка) — ${fmt(allTotal)} €">${
          (p.now / allTotal * 100).toFixed(1)}% всего</span>` : '';
    // Та же доля в колонке цели: какую часть всей цели занимает эта. Читается вместе
    // с долей «сейчас» — видно, куда перекос: в том, что есть, или в том, что планируешь.
    const planShare = !OUT_VOL.includes(p.key) && p.plan > 0 && allPlan > 0 && Math.abs(allPlan - p.plan) >= 0.5
      ? `<span class="sub" title="доля в общей цели — ${fmt(allPlan)} €">${
          (p.plan / allPlan * 100).toFixed(1)}% цели</span>` : '';
    return `<tr class="parthead${p.off ? ' partoff' : ''}"><td class="pname">${fesc(p.title)}
        <span class="meta">${fesc(p.hint)}</span></td>
      <td></td><td></td>
      <td class="r num now sep" title="${cAlt(p.now)}">${cSum(p.now)}${share}</td>
      <td class="r num became">${net === 0 ? `<span class="quiet">${cOne(p.now)}</span>` : `<span class="${net > 0 ? 'up' : 'down'}">→ ${cOne(p.now + net)}</span>`}</td>
      <td class="r num goal sep">${p.plan > 0 ? cOne(p.plan) : '<span class="meta">цели нет</span>'}${
        planShare}</td>
      <td class="r num">${dev == null ? '' : Math.abs(dev) < 1 ? '<span class="up">✓ в цели</span>'
        : `<span class="${dev > 0 ? 'dev-over' : 'dev-under'}">${dev > 0 ? '+' : '−'}${cOne(Math.abs(dev))}</span>`}</td>
      <td class="sep"></td><td></td></tr>`;
  };
  return `
  <div class="sec">Портфель · блоки → разделы → активы · всё правится кликом</div>
  <div class="viewtabs">
    <span class="meta">итоги в</span>
    ${FIN_CUR.map(([k, l]) => `<span class="pill btn ${finCur === k ? 'ok' : ''}" data-fincur="${k}"
      title="в какой валюте показывать итоги; сами позиции остаются в своей">${l}</span>`).join('')}
    <span class="pill btn" id="pfoldAll" style="margin-left:auto">${portFold.size ? '▾ развернуть всё' : '▸ свернуть всё'}</span>
  </div>
  ${(() => {
    // Тонкая строка вместо плашек: общая сумма и так стоит в шапке Финансов, здесь нужно
    // только расхождение с целевым. Остаток после трат считаем от активов — машину не потратишь.
    const sp = rctx.spends || [];
    const spendTotal = sp.reduce((a, x) => a + x.eur, 0);
    const spendAct = sp.filter(x => (x.side || 'act') === 'act').reduce((a, x) => a + x.eur, 0);   // траты из инвестиций
    const gap = planTotal - rootTotal;
    return `<div class="capline">
      ${planTotal > 0
        ? `<span title="сумма целей инвестиций и резерва — то есть по капиталу">цель капитала <b>${cOne(planTotal)}</b></span>
           <span class="${Math.abs(gap) < 1 ? 'ok-dev' : gap > 0 ? 'dev-under' : 'dev-over'}" title="разница между размещённым и суммой целей">${
             Math.abs(gap) < 1 ? '✓ сейчас = плану' : gap > 0 ? `до плана +${cOne(gap)}` : `сверх плана ${cOne(-gap)}`}</span>`
        : '<span>цели не заданы</span>'}
      ${spendTotal > 0 ? `<span class="capsp">на траты <b class="dev-over">${fmt(spendTotal)} €</b></span>
        <span>от активов останется <b>${fmt(actTotal - spendAct)} €</b></span>` : ''}
    </div>`;
  })()}
  <div class="card">
    ${finIsMobile()
      ? parts.map(p => `${split ? `<div class="sec partsec">${fesc(p.title)} · ${cSum(p.now)}${p.plan > 0 ? ` · цель ${cOne(p.plan)}` : ''}</div>` : ''}
          <div class="pcards">${p.nodes.map(b => portCard(b, 0, partCtx(p))).join('') || '<div class="empty">пусто</div>'}</div>`).join('')
      : `<table class="fintable porttable">
      <tr><th>Название</th>
        <th class="r" style="width:96px" title="цена покупки в валюте позиции">Покупка</th>
        <th class="r" style="width:66px">Прирост</th>
        <th class="r sep" style="width:116px" title="сколько размещено; под суммой доли — внутри своего раздела / внутри своей части / во всём портфеле">Сейчас <span class="meta">% разд. / части / всего</span></th>
        <th class="r" style="width:104px" title="сейчас плюс запланированные переносы; без них равно «Сейчас»">Станет</th>
        <th class="r sep" style="width:126px" title="сумма или доля — заполненное закреплено, второе выводится; доли в тех же рамках: внутри своего раздела / внутри своей части">Цель <span class="meta">% разд. / части</span></th>
        <th class="r" style="width:118px" title="станет − цель">Отклонение</th>
        <th class="sep" style="width:180px">Перестановки</th><th style="width:92px"></th></tr>
      ${parts.map(p => (split ? partHead(p) : '')
        + p.nodes.map(b => portRows(b, 0, partCtx(p))).join('')).join('')
        || '<tr><td colspan="9"><div class="empty">пусто</div></td></tr>'}
      ${split ? (() => {
        // Итог по всем частям. Раньше строка показывала два числа без объяснения, и было
        // непонятно, что в них сложено — особенно в цели, где к капиталу прибавлены вещи
        // с заморозкой и вычтены долги. Теперь это написано прямо.
        const partsNow = parts.filter(x => !OUT_VOL.includes(x.key))
          .map(x => `${x.title.toLowerCase()} ${fmt(x.now)}`).join(' + ');
        const aside = [debtTotal > 0 ? `обязательства ${fmt(debtTotal)} €` : '',
          famTotal > 0 ? `семья ${fmt(famTotal)} €` : ''].filter(Boolean);
        return `<tr class="partall"><td class="pname">ВСЕГО
            <span class="meta" title="${fesc(partsNow)}">капитал + пользовательские + замороженные${
              // обязательства и семья в итог не входят: первые я должен, вторые не мои вовсе
              aside.length ? ` · вне итога: ${aside.join(', ')}` : ''}${
              debtTotal > 0 ? ` · чистыми ${fmt(netTotal)} €` : ''}</span></td>
          <td></td><td></td>
          <td class="r num now sep" title="${cAlt(allTotal)}">${cSum(allTotal)}</td>
          <td class="r num became">${allNet === 0 ? `<span class="quiet">${cOne(allTotal)}</span>`
            : `<span class="${allNet > 0 ? 'up' : 'down'}">→ ${cOne(allTotal + allNet)}</span>`}</td>
          <td class="r num goal sep" title="сумма целей всех частей, кроме обязательств">${
            allPlan > 0 ? cOne(allPlan) : ''}</td>
          <td></td><td class="sep"></td><td></td></tr>`;
      })() : ''}
    </table>`}
    ${tgt ? `<div class="task finadd" style="margin-top:6px"><input id="tgt_block" placeholder="новый блок целевого" style="flex:1">
        <span class="pill btn ok" data-tgtadd="block::act">＋ блок</span>
        <span class="pill btn" data-tgtadd="block::use" title="блок вещей, которые не зарабатывают">＋ в пассивы</span>
        <span class="pill btn" data-tgtadd="block::fam" title="портфель близкого: Мама, Наталья… — не мои деньги, в капитал не идут">＋ в семью</span></div>`
      : `<div class="task finadd" style="margin-top:6px"><input id="fact_block" placeholder="новый блок портфеля (Крипта, Бизнес…)" style="flex:1"><span class="pill btn ok" data-fadd="block:">＋ блок</span></div>`}
  </div>
  ${!tgt && (d.byType.length || (d.byRegion || []).length) ? `
  <div class="fingrid" style="grid-template-columns:1fr 1fr">
    ${d.byType.length ? `<div class="card">
      <div class="meta" style="margin-bottom:6px">ПО ТИПАМ АКТИВОВ (⊙ у строки — задать тип)</div>
      <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:6px 0">
        ${allocPie(d.byType, s.portfolioTotal)}
        <div style="flex:1;min-width:170px">
          ${d.byType.map(([t, v], i) => `
            <div class="kv"><span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${PIE_COLORS[i % PIE_COLORS.length]};margin-right:7px"></i>${fesc(t)}</span>
              <b class="num">${fmt(v)} € · ${(v / s.portfolioTotal * 100).toFixed(1)}%</b></div>`).join('')}
        </div>
      </div>
    </div>` : ''}
    ${(d.byRegion || []).length ? `<div class="card">
      <div class="meta" style="margin-bottom:6px">ПО РЕГИОНАМ (🌍 у строки — SK/UA/AU/EU/WEB)</div>
      <div style="display:flex;gap:16px;align-items:center;flex-wrap:wrap;padding:6px 0">
        ${allocPie(d.byRegion, s.portfolioTotal)}
        <div style="flex:1;min-width:170px">
          ${d.byRegion.map(([t, v], i) => `
            <div class="kv"><span><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${PIE_COLORS[i % PIE_COLORS.length]};margin-right:7px"></i>${fesc(t)}</span>
              <b class="num">${fmt(v)} € · ${(v / s.portfolioTotal * 100).toFixed(1)}%</b></div>`).join('')}
        </div>
      </div>
    </div>` : ''}
  </div>` : ''}
  ${tgt && catRows.length ? `
  <div class="card">
    <div class="kv" style="margin-bottom:8px;flex-wrap:wrap;gap:6px">
      <span class="meta">РАСПРЕДЕЛЕНИЕ · СЕЙЧАС ПРОТИВ ЦЕЛИ</span>
      ${split ? `<span class="moncuts">
        ${[['act', 'инвестиции'], ...(safes.length ? [['safe', 'резерв']] : []), ['use', 'пользовательские'],
           ...(froz.length ? [['frozen', 'заморозка']] : []), ...(debtsN.length ? [['debt', 'обязательства']] : []),
           ...(fams.length ? [['fam', 'семья']] : []),
           ['all', 'капитал целиком']].map(([k, t]) =>
          `<span class="pill btn${monSide === k ? ' ok' : ''}" data-monside="${k}">${t}</span>`).join('')}
      </span>` : ''}
      <span class="moncuts">
        ${[['blocks', 'по блокам'], ['types', 'по типам'], ['regions', 'по регионам'], ['cur', 'по валютам']].map(([k, t]) =>
          `<span class="pill btn${monCut === k ? ' ok' : ''}" data-moncut="${k}">${t}</span>`).join('')}
      </span>
      ${catOrder.length ? '<span class="pill btn" id="catOrderReset" title="вернуть сортировку по величине отклонения">↕ по отклонению</span>' : ''}
    </div>
    ${monCut === 'blocks' ? `<div class="moncrumbs">
      <span class="crumb${monCrumbs.length ? ' btn' : ''}" data-moncrumb="-1">${
        { act: 'Все инвестиции', safe: 'Весь резерв', use: 'Все пользовательские',
          frozen: 'Всё замороженное', debt: 'Все обязательства' }[monSide] || 'Весь капитал'}</span>
      ${monCrumbs.map((c, k) => `<span class="sepc">›</span><span class="crumb${k < monCrumbs.length - 1 ? ' btn' : ''}" data-moncrumb="${k}">${fesc(c.name)}</span>`).join('')}
    </div>` : ''}
    <div class="tgtmon">
      ${catStack(catRows, monTotal, monPlanTotal)}
      <div class="barswrap"><div class="bars">
        <div class="bgrp"><span></span><span></span><span></span><i>сейчас</i><i>цель</i><i>отклонение</i></div>
        <div class="bhead"><span></span><span>${monCut === 'blocks' ? 'блок' : monCut === 'types' ? 'тип актива' : monCut === 'cur' ? 'валюта' : 'регион'}</span><span>сейчас против цели</span>
          <span>€</span><span title="доля в сумме строк ниже, а не в капитале целиком">%</span>
          <span>€</span><span title="доля в сумме целей — как в полоске «цель»: по столбцу выходит 100%">%</span>
          <span>€</span><span title="перекос структуры: доля сейчас минус доля в целях, в пунктах">п.п.</span></div>
        ${catRows.map((r, ri) => {
          const f = Math.min(r.nowP, r.planP) / catMaxP * 100;
          const over = r.nowP > r.planP ? (r.nowP - r.planP) / catMaxP * 100 : 0;
          const under = r.planP > r.nowP ? (r.planP - r.nowP) / catMaxP * 100 : 0;
          const tick = r.planP / catMaxP * 100;
          const tiny = Math.abs(r.devP) < 0.1;   // мельче десятой пункта — шум, а не отклонение
          const cls = r.dev > 0 ? 'dev-over' : 'dev-under';
          return `<div class="brow" draggable="true" data-cat="${fesc(r.ty)}">
            <span class="bgrip" title="перетащить">⠿</span>
            <span class="blab${r.drill ? " btn" : ""}"${r.drill ? ` data-mondrill="${r.id}"` : ""} title="${r.drill ? "посмотреть, что внутри" : ""}"><i class="csw" style="background:${PIE_COLORS[ri % PIE_COLORS.length]}"></i>${fesc(r.ty)}${r.drill ? " ›" : ""}</span>
            <span class="btrack">${f > 0 ? `<i class="bfill" style="width:${f.toFixed(1)}%"></i>` : ''}${
              over ? `<i class="bover" style="left:${f.toFixed(1)}%;width:${over.toFixed(1)}%"></i>` : ''}${
              under ? `<i class="bunder" style="left:${f.toFixed(1)}%;width:${under.toFixed(1)}%"></i>` : ''}<i class="btick" style="left:${tick.toFixed(1)}%"></i></span>
            <span class="v">${fmt(r.now)}</span><span class="v meta">${r.nowP.toFixed(1)}%</span>
            <span class="v">${r.plan ? fmt(r.plan) : '—'}</span><span class="v meta">${r.plan ? r.planP.toFixed(1) + '%' : '—'}</span>
            <span class="v ${tiny ? 'dash' : cls}">${tiny ? '—' : `${r.dev >= 0 ? '+' : '−'}${fmt(Math.abs(r.dev))}`}</span>
            <span class="v ${tiny ? 'dash' : cls}">${tiny ? '' : `${r.devP >= 0 ? '+' : '−'}${Math.abs(r.devP).toFixed(1)}`}</span>
          </div>`;
        }).join('')}
      </div>${capNote}</div>
    </div>
  </div>` : ''}
  ${(rctx.spends || []).length ? `
  <div class="card">
    <div class="meta" style="margin-bottom:8px">ПОТРАТИМ · деньги уйдут из портфеля насовсем</div>
    ${rctx.spends.map(x => `<div class="kv spendrow">
      <span><span class="ed mono spendnote" data-fe="move:${x.id}:to_note:text"${x.note ? '' : ' data-hint="вписать, на что"'} title="на что тратим (клик — вписать)">${x.note ? fesc(x.note) : ''}</span>
        <span class="meta">из «${fesc(x.fromName)}»</span></span>
      <span><b class="num dev-over">${fmt(x.amount)} ${fesc(x.cur)}</b>
        <span class="rowbtn del" data-movedel="${x.id}" title="убрать трату">✕</span></span>
    </div>`).join('')}
    <div class="kv" style="border-top:1px solid var(--line);margin-top:6px;padding-top:6px">
      <span class="meta">итого</span><b class="num dev-over">${cOne(rctx.spends.reduce((a, x) => a + x.eur, 0))}</b></div>
  </div>` : ''}
  ${tgt ? secSaveGoals(d.saveGoals) : ''}
  ${tgt ? secDigest(tree) : ''}
  ${tgt ? secHistory(d.historyRows, s.rate || d.rate) : ''}
  ${tgt ? capHistory(d.history, monSide) : ''}

`;
}


// Цели накопления: сколько уже отложено и сколько класть в этом месяце. Процент считается
// от дохода, внесённого в бюджет за месяц, — поэтому до внесения дохода подсказки суммы нет.
const MON_RU = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
const monthName = ym => MON_RU[+String(ym || '').slice(5, 7) - 1] || '';

function secSaveGoals(goals) {
  const gs = goals || [];
  if (!gs.length) return '';
  const pctLabel = g => g.pct_min == null ? ''
    : g.pct_max != null && g.pct_max !== g.pct_min ? `${g.pct_min}–${g.pct_max}%` : `${g.pct_min}%`;
  const planned = g => {
    const inc = g.incomeMonth || 0;
    if (!inc || g.pct_min == null) return null;
    return { min: inc * g.pct_min / 100, max: inc * (g.pct_max ?? g.pct_min) / 100 };
  };
  return `
  <div class="sec">Цели накопления · процент от дохода месяца</div>
  <div class="card">
    ${gs.map(g => {
      const saved = g.saved || 0, target = g.target || 0;
      const pct = target > 0 ? Math.min(100, saved / target * 100) : null;
      const p = planned(g), done = (g.thisMonth || 0) > 0;
      return `<div class="savegoal">
        <div class="kv savehead">
          <span><b>${fesc(g.name)}</b>${g.note ? ` <span class="meta">${fesc(g.note)}</span>` : ''}</span>
          <span class="num">${fmt(saved)} €${target > 0 ? ` <span class="meta">из ${fmt(target)} €</span>` : ''}</span>
        </div>
        ${pct != null ? `<div class="bar"><i style="width:${pct.toFixed(1)}%"></i></div>` : ''}
        <div class="kv">
          <span class="meta">${pctLabel(g)} дохода за ${fesc(monthName(g.incomeYm))}${p ? ` · это ${fmt(p.min)}${p.max !== p.min ? `–${fmt(p.max)}` : ''} €` : ' · внеси доход за этот месяц, посчитаю сумму'}</span>
          <span>${done ? `<span class="pill ok">✓ в этом месяце ${fmt(g.thisMonth)} €</span>`
            : `<span class="pill btn" data-saveput="${g.id}">＋ отложить</span>`}
            ${pct != null ? `<span class="meta">${pct.toFixed(0)}%</span>` : ''}</span>
        </div>
        ${(g.log || []).length ? `<div class="meta savelog">${g.log.slice(0, 6).map(l =>
          `<span title="${fesc(l.note || '')}">${fesc(String(l.date).slice(5))} · ${fmt(l.amount)} €
           <span class="rowbtn del" data-savedel="${l.id}" title="убрать взнос">✕</span></span>`).join(' ')}</div>` : ''}
      </div>`;
    }).join('')}
  </div>`;
}

// Сведение капитала: свод отмеченных 🎓 позиций по географии. Регион берётся из общей
// таблицы (🌍 в строке) — второй раз его никто не проставляет; без региона позиция видна
// отдельной группой, чтобы её не потерять.
function secDigest(tree) {
  const picked = [];
  const walk = ns => (ns || []).forEach(n => {
    const kids = n.children || [];
    if ((n.kind === 'asset' || !kids.length) && n.digest) picked.push(n);
    walk(kids);
  });
  walk(tree || []);
  if (!picked.length) return '';
  // Правка суммы живёт только в своде и действует, пока «Сейчас» не изменилось: сравниваем
  // с базой, записанной в момент правки. Изменил сумму в главной — свод снова берёт её.
  // У позиций с ⚡ считаем по цене входа: их «сейчас» скачет с курсом, а в своде нужны
  // вложенные деньги. У остальных (недвижимость, кэш, вещи) — текущая сумма.
  const isGrow = n => !!n.rate_symbol;
  const baseOf = n => isGrow(n) ? (n.invested ?? 0) : (n.eur || 0);
  const edited = n => n.digest_value != null && n.digest_base != null
    && Math.abs((n.value ?? 0) - n.digest_base) < 0.005;
  const shownOf = n => edited(n) ? n.digest_value : baseOf(n);
  const total = picked.reduce((a, n) => a + shownOf(n), 0);
  const byGeo = {};
  picked.forEach(n => (byGeo[n.region || '—'] ??= []).push(n));
  // EU и UA первыми, остальные по величине, «без региона» последним
  const order = Object.keys(byGeo).sort((a, b) => {
    const w = k => k === 'EU' ? 0 : k === 'UA' ? 1 : k === '—' ? 3 : 2;
    return w(a) - w(b) || byGeo[b].reduce((s, n) => s + shownOf(n), 0) - byGeo[a].reduce((s, n) => s + shownOf(n), 0);
  });
  return `
  <div class="sec">Сведение капитала · 🎓 в строке добавляет позицию сюда</div>
  <div class="card">
    <table class="fintable digtable">
      <tr><th>Позиция</th>
        <th class="r" style="width:130px" title="у ⚡-позиций — цена входа, у остальных — текущая сумма">Сумма</th>
        <th class="r" style="width:78px" title="доля внутри своей географии">в гео</th>
        <th class="r" style="width:78px" title="доля от всего сведения">от свода</th></tr>
      ${order.map(geo => {
        const rows = byGeo[geo].slice().sort((a, b) => shownOf(b) - shownOf(a));
        const sum = rows.reduce((a, n) => a + shownOf(n), 0);
        return `<tr class="digeo"><td>${geo === '—' ? 'Без региона' : fesc(geo)}
            ${geo === '—' ? '<span class="meta">задай 🌍 в основной таблице</span>' : ''}</td>
          <td class="r num">${fmt(sum)} €</td><td class="r meta">100%</td>
          <td class="r meta">${total > 0 ? (sum / total * 100).toFixed(1) : '0.0'}%</td></tr>`
          + rows.map(n => { const v = shownOf(n), own = edited(n); return `<tr><td class="dgname">${fesc(n.name)}
              <span class="rowbtn del" data-fdig="${n.id}:1" title="убрать из свода — снять 🎓 с позиции">✕</span>
              ${n.asset_type ? `<span class="meta">${fesc(n.asset_type)}</span>` : ''}
              ${isGrow(n) ? `<span class="meta" title="⚡ ${fesc(n.rate_symbol)} · в своде идёт цена входа${n.buy_value == null ? ' (не задана — взята текущая)' : ''}; сейчас ${fmt(n.eur || 0)} €">вход</span>` : ''}</td>
            <td class="r num">
              <span class="ed${own ? ' dgown' : ''}" data-dgval="${n.id}:${n.value ?? ''}"
                title="${own ? `правка свода · в главной ${fmt(n.eur || 0)} €` : 'клик — своя сумма для свода; в главной таблице не изменится'}">${fmt(v)}</span> €
              ${own ? `<span class="rowbtn del" data-dgclr="${n.id}" title="вернуть сумму из главной">✕</span>` : ''}</td>
            <td class="r meta">${sum > 0 ? (v / sum * 100).toFixed(1) : '0.0'}%</td>
            <td class="r meta">${total > 0 ? (v / total * 100).toFixed(1) : '0.0'}%</td></tr>`; }).join('');
      }).join('')}
      <tr class="digtot"><td>Всего сведено <span class="meta">${picked.length} позиц.</span></td>
        <td class="r num">${fmt(total)} €</td><td></td><td></td></tr>
    </table>
  </div>`;
}

// «История» — свободный блок теми же глазами, что и свод: группы и пункты под ними.
// Здесь ничего не берётся из портфеля, всё заводится руками.
function secHistory(rows, rate) {
  const all = rows || [];
  const byParent = {};
  all.forEach(r => (byParent[r.parent_id ?? 'root'] ??= []).push(r));
  const groups = byParent.root || [];
  const kidsOf = id => byParent[id] || [];
  const eurOf = r => (r.currency === '$' ? (r.amount || 0) / (rate || 1.08) : (r.amount || 0));
  // Правило одно на всех уровнях: своя сумма минус суммы вложенных — это остаток.
  // Раздел задаёт, сколько нужно; пункты внутри его закрывают; остаток говорит, сколько ещё.
  const rest = n => eurOf(n) - kidsOf(n.id).reduce((a, k) => a + eurOf(k), 0);
  // У раздела остаток показываем всегда: пустой раздел и есть «нужно целиком».
  // У пункта — только когда он разбит на части, иначе это просто сумма.
  const restCell = (n, always) => {
    if (!always && !kidsOf(n.id).length) return '<td></td>';
    const r = rest(n);
    const cls = Math.abs(r) < 0.5 ? 'ok-dev' : r > 0 ? 'dev-under' : 'dev-over';
    const txt = Math.abs(r) < 0.5 ? '✓ закрыто'
      : r > 0 ? `ещё ${fmt(r)} €` : `перебор ${fmt(-r)} €`;
    return `<td class="r num"><span class="${cls}">${txt}</span></td>`;
  };
  const off = groups.filter(g => g.excluded);
  const ordered = [...off, ...groups.filter(g => !g.excluded)];
  const counted = groups.filter(g => !g.excluded);
  const totalNeed = counted.reduce((a, g) => a + eurOf(g), 0);
  const totalRest = counted.reduce((a, g) => a + rest(g), 0);
  const addRow = (pid, ph) => `<tr class="histadd"><td colspan="3">
    <span class="task finadd" style="border:0;padding:0">
      <input data-hname="${pid}" placeholder="${ph}" style="flex:1">
      <input data-hamt="${pid}" placeholder="сумма" style="width:100px">
      <select data-hcur="${pid}"><option>€</option><option>$</option></select>
      <span class="pill btn ok" data-hadd="${pid}">＋</span>
    </span></td></tr>`;
  const dnd = (r, lvl) => `data-hrow="${r.id}" data-hlvl="${lvl}" `
    + `data-hparent="${r.parent_id ?? ''}" data-hord="${r.ord ?? 0}" draggable="true"`;
  const amountCell = r => `<td class="r num">
    <span class="pill btn" data-hcurtog="${r.id}:${fesc(r.currency || '€')}" title="сменить валюту">${fesc(r.currency || '€')}</span>
    <span class="ed" data-fe="hist:${r.id}:amount:num">${fmt(r.amount)}</span></td>`;
  return `
  <div class="sec">История · раздел задаёт сумму, пункты её закрывают</div>
  <div class="card">
    <table class="fintable digtable histtable">
      <tr><th>Раздел и пункты</th>
        <th class="r" style="width:150px">Сумма</th>
        <th class="r" style="width:150px" title="сумма раздела минус то, что внесли">Остаток</th></tr>
      ${ordered.map((g, i) => {
        const its = kidsOf(g.id);
        const firstCounted = off.length && i === off.length;   // черта между исключёнными и остальными
        return `<tr class="digeo${g.excluded ? ' hoff' : ''}${firstCounted ? ' hcut' : ''}" ${dnd(g, 0)}><td>
            <span class="ed" data-fe="hist:${g.id}:name:text" title="клик — переименовать">${fesc(g.name) || 'раздел'}</span>
            <span class="rowbtn${g.excluded ? ' on' : ''}" data-hoff="${g.id}:${g.excluded ? 1 : 0}"
              title="${g.excluded ? 'вернуть раздел в итог' : 'не считать этот раздел в итоге'}">⊘</span>
            <span class="rowbtn del" data-hdel="${g.id}" title="удалить раздел со всеми пунктами">✕</span></td>
          ${amountCell(g)}${restCell(g, true)}</tr>`
          + its.map(it => {
            const subs = kidsOf(it.id);
            return `<tr ${dnd(it, 1)}><td class="dgname">
              <span class="ed" data-fe="hist:${it.id}:name:text">${fesc(it.name) || '—'}</span>
              <span class="rowbtn" data-hsub="${it.id}" title="разбить пункт на части">＋</span>
              <span class="rowbtn del" data-hdel="${it.id}">✕</span></td>
              ${amountCell(it)}${restCell(it)}</tr>`
              + subs.map(sb => `<tr ${dnd(sb, 2)}><td class="dgsub">
                  <span class="ed" data-fe="hist:${sb.id}:name:text">${fesc(sb.name) || '—'}</span>
                  <span class="rowbtn del" data-hdel="${sb.id}">✕</span></td>
                ${amountCell(sb)}<td></td></tr>`).join('');
          }).join('')
          + addRow(g.id, 'пункт — что закрывает раздел');
      }).join('') || '<tr><td colspan="3"><div class="empty">разделов пока нет — заведи первый ниже</div></td></tr>'}
      ${groups.length ? `<tr class="digtot"><td>Всего <span class="meta">${counted.length} раздел.</span></td>
        <td class="r num">${fmt(totalNeed)} €</td>
        <td class="r num"><span class="${Math.abs(totalRest) < 0.5 ? 'ok-dev' : totalRest > 0 ? 'dev-under' : 'dev-over'}">${
          Math.abs(totalRest) < 0.5 ? '✓ закрыто' : totalRest > 0 ? `ещё ${fmt(totalRest)} €` : `перебор ${fmt(-totalRest)} €`}</span></td></tr>` : ''}
      ${addRow('', 'новый раздел — сколько нужно')}
    </table>
  </div>`;
}

// История капитала: одно число в снимке не отличало «портфель вырос» от «я довнёс».
// Отсюда две линии — капитал и внесённое, а разница между ними и есть заработанное.
function capHistory(rows, side) {
  const pts = (rows || []).map(r => ({
    date: String(r.date || '').slice(0, 7),
    val: side === 'act' ? (r.active_eur ?? r.portfolio_eur) : side === 'pas' ? (r.passive_eur ?? 0) : r.portfolio_eur,
    inv: side === 'pas' ? null : r.invested_eur,
  })).filter(p => p.val != null);
  if (pts.length < 2) return `<div class="card"><div class="meta">ИСТОРИЯ КАПИТАЛА</div>
    <div class="empty">снимок пишется раз в день при открытии — история появится через пару дней</div></div>`;
  const vals = pts.flatMap(p => [p.val, p.inv]).filter(v => v != null);
  const lo = Math.min(...vals), hi = Math.max(...vals), span = hi - lo || 1;
  const W = 100, H = 30;
  const line = key => pts.map((p, i) => p[key] == null ? null
      : `${(i / (pts.length - 1) * W).toFixed(2)},${(H - (p[key] - lo) / span * H).toFixed(2)}`)
    .filter(Boolean).join(' ');
  const last = pts[pts.length - 1], first = pts[0];
  const gain = last.inv != null ? last.val - last.inv : null;
  const gainPct = gain != null && last.inv > 0 ? gain / last.inv * 100 : null;
  const what = side === 'act' ? 'активы' : side === 'pas' ? 'пассивы' : 'капитал';
  return `<div class="card">
    <div class="kv" style="margin-bottom:4px"><span class="meta">ИСТОРИЯ · ${fesc(what.toUpperCase())} · ${fesc(first.date)} → ${fesc(last.date)}</span>
      <span class="meta">${pts.length} мес.</span></div>
    <svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
      ${last.inv != null ? `<polyline class="sp-inv" points="${line('inv')}"/>` : ''}
      <polyline class="sp-val" points="${line('val')}"/>
    </svg>
    <div class="kv caprow" style="margin-top:6px">
      <span>${fesc(what)} <b class="num">${fmt(last.val)} €</b>
        <span class="meta">${last.val - first.val >= 0 ? '+' : '−'}${fmt(Math.abs(last.val - first.val))} € за период</span></span>
      ${gain != null ? `<span class="meta">внесено <b class="num">${fmt(last.inv)} €</b> · заработано
        <b class="num ${gain >= 0 ? 'ok-dev' : 'dev-under'}">${gain >= 0 ? '+' : '−'}${fmt(Math.abs(gain))} €${gainPct != null ? ` (${gainPct >= 0 ? '+' : '−'}${Math.abs(gainPct).toFixed(1)}%)` : ''}</b></span>` : ''}
    </div>
  </div>`;
}

// Две полосы на 100%: «сейчас» и «цель» от одного левого края. Сравнивать длины
// сегментов на параллельных полосах человек умеет, дуги на разных радиусах — нет.
function catStack(rows, total, planTotal) {
  const bar = (getter, sum, kind) => {
    if (!(sum > 0)) return `<div class="stack empty">${kind === 'plan' ? 'цели не заданы' : 'пусто'}</div>`;
    return `<div class="stack">${rows.map((r, i) => {
      const v = getter(r);
      if (!(v > 0)) return '';
      const w = v / sum * 100;
      // подпись влезает только в широкий сегмент; в узкий не пишем ничего — он читается в списке
      const inner = w >= 15 ? `${fesc(r.ty)} ${w.toFixed(0)}%` : w >= 6 ? `${w.toFixed(0)}%` : '';
      return `<i class="seg" data-cat="${fesc(r.ty)}" style="width:${w.toFixed(2)}%;background:${PIE_COLORS[i % PIE_COLORS.length]}"
        title="${fesc(r.ty)} — ${kind === 'plan' ? 'цель' : 'сейчас'} ${fmt(v)} € · ${w.toFixed(1)}%"><b>${inner}</b></i>`;
    }).join('')}</div>`;
  };
  return `<div class="stackwrap">
    <div class="stackrow"><span class="stacklab">сейчас</span>${bar(r => r.now, total, 'now')}<span class="stacksum">${fmt(total)} €</span></div>
    <div class="stackrow"><span class="stacklab">цель</span>${bar(r => r.hasPlan ? r.plan : 0, planTotal, 'plan')}<span class="stacksum">${planTotal > 0 ? fmt(planTotal) + ' €' : ''}</span></div>
  </div>`;
}



// Итог по счетам: суммы по валютам и общий пересчёт в €. Одна функция на карточку сверху
// и на строку под списком — чтобы они не могли показать разное.
// Капитал против того, что вне его: заморозка и семейное считаются, но в объём не идут.
// Валютный разрез — тоже только по капиталу, иначе доля $ скачет от чужой квартиры.
const OUT_VOL = ['debt', 'fam'];        // вне объёма: чужие деньги — долги и семейное
const SIDE_CAP = ['act', 'safe'];       // капитал: инвестиции и резерв
const SIDE_OUT = ['use', 'frozen'];     // фиксируем, но в капитал не считаем
// Шапка плитки: название и — тише, обычным шрифтом — от чего считается число.
// «ПОЗИЦИИ · USD / EUR» читалось не сразу: непонятно, это доли, суммы или что-то третье.
const tileHead = (name, from, tip) => `<div class="meta">${name}
  <span class="tilefrom" title="${fesc(tip)}">· ${fesc(from)}</span></div>`;

// «1 счёт · 2 счёта · 5 счетов»
const finPlural = (n, [one, few, many]) => {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many;
};

function capitalSplit(tree, rate) {
  const side = sideKey;
  const pick = ks => (tree || []).filter(n => ks.includes(side(n)));
  const sum = (ns, k) => ns.reduce((a, n) => a + (n[k] || 0), 0);
  const inCap = pick(SIDE_CAP);
  const capital = sum(inCap, 'eur'), outside = sum(pick(SIDE_OUT), 'eur'), debts = sum(pick(['debt']), 'eur');
  const fam = sum(pick(['fam']), 'eur');   // портфели близких: ни в капитал, ни в объём
  // all — весь объём без обязательств и без семейного: они показываются отдельно
  // и ни в один итог не входят
  return { capital, outside, debts, fam, all: capital + outside, net: capital + outside - debts,
    usd: sum(inCap, 'usdPart'), eur: sum(inCap, 'eurPart') };
}

function accountsSum(accounts, rate) {
  const r = rate || 1.08;
  const byCur = {};
  (accounts || []).forEach(a => { byCur[a.currency] = (byCur[a.currency] || 0) + (a.balance || 0); });
  const eur = (accounts || []).reduce((t, a) => t + (a.currency === '$' ? (a.balance || 0) / r : (a.balance || 0)), 0);
  return { byCur, eur, parts: Object.entries(byCur).map(([c, v]) => `${fmt(v)} ${fesc(c)}`).join(' · ') };
}

function secAccounts(d) {
  return `
  <div class="sec">Счета · название и баланс правятся кликом</div>
  <div class="card">
    ${d.accounts.map(a => finIsMobile() ? fRow({
        lead: `<span class="pill">${ACCT[a.type] ?? a.type}</span>`,
        name: `<span class="ed" data-fe="accounts:${a.id}:name:text">${fesc(a.name)}</span>`,
        amount: `<span class="ed" data-fe="accounts:${a.id}:balance:num">${fmt(a.balance)} ${fesc(a.currency)}</span>`,
        meta: `<span class="ed meta" data-fe="accounts:${a.id}:note:text" title="пометка">${a.note ? '💬 ' + fesc(a.note) : '＋ пометка'}</span>`
          + (a.stale_days > 21 ? `<span class="meta amber">⚠ ${a.stale_days} дн.</span>`
            : `<span class="meta">обн. ${(a.balance_updated_at || '—').slice(0, 10)}</span>`),
        actions: `<span class="rowbtn del" data-findel="accounts:${a.id}">✕</span>`,
      }) : `
      <div class="task">
        <span class="pill">${ACCT[a.type] ?? a.type}</span>
        <span class="t ed" data-fe="accounts:${a.id}:name:text">${fesc(a.name)}</span>
        <span class="ed meta" data-fe="accounts:${a.id}:note:text" style="flex:1" title="пометка: сохраняем, тратим, подушка…">${a.note ? '💬 ' + fesc(a.note) : '＋ пометка'}</span>
        ${a.stale_days > 21 ? `<span class="meta amber">⚠ ${a.stale_days} дн.</span>`
          : `<span class="meta">обн. ${(a.balance_updated_at || '—').slice(0, 10)}</span>`}
        <span class="ed num" data-fe="accounts:${a.id}:balance:num">${fmt(a.balance)} ${fesc(a.currency)}</span>
        <span class="rowbtn del" data-findel="accounts:${a.id}">✕</span>
      </div>`).join('')}
    ${(() => {
      // Счета — ручная разбивка того же капитала: сами по себе они ни с чем не связаны,
      // поэтому единственное, что от них нужно, — итог, который можно сверить глазами.
      const t = accountsSum(d.accounts, d.summary?.rate);
      // Сверка со сводкой бэкенда: если строки и бэкенд считают разное, это надо назвать
      // числом, а не оставлять «карточка не сходится».
      const back = d.summary?.accountsByCurrency || {};
      const off = [...new Set([...Object.keys(t.byCur), ...Object.keys(back)])]
        .map(c => ({ c, d: (t.byCur[c] || 0) - (back[c] || 0) }))
        .filter(x => Math.abs(x.d) > 0.5);
      const lines = d.accounts.map(a => `${a.name}: ${fmt(a.balance)} ${a.currency}`).join('\n');
      return d.accounts.length ? `<div class="task accsum" title="${fesc(lines)}">
        <span class="meta">итого по счетам · ${d.accounts.length}</span>
        <span class="num" style="margin-left:auto">${t.parts}</span>
        ${Object.keys(t.byCur).length > 1 ? `<span class="meta">≈ ${fmt(t.eur)} €</span>` : ''}
      </div>
      ${off.length ? `<div class="task"><span class="meta amber">⚠ бэкенд считает иначе:
        ${off.map(x => `${fesc(x.c)} ${x.d > 0 ? '+' : '−'}${fmt(Math.abs(x.d))}`).join(' · ')}
        <span class="meta">— строки говорят одно, сводка другое; скажи мне это число</span></span></div>` : ''}` : '';
    })()}
    <div class="task finadd">
      <input id="accName" placeholder="новый счёт: название">
      <select id="accType">${Object.entries(ACCT).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <select id="accCur"><option>€</option><option>$</option></select>
      <input id="accBal" placeholder="баланс" style="width:110px">
      <span class="pill btn ok" id="accAdd">＋</span>
    </div>
  </div>`;
}

// Расходы (фикс сумма/мес) + доход по месяцам с источниками, сводка по кварталам, годовой = сумма кварталов.
function renderBudget(items, rates) {
  items = Array.isArray(items) ? items : [];
  const rate = (Array.isArray(rates) ? rates.find(r => r.symbol === 'EURUSD')?.price : 0) || 1.08;
  const eur = i => (i.currency === '$' ? (+i.amount || 0) / rate : (+i.amount || 0));   // всё сводим в €
  const m = v => fmt(v) + ' €';
  const curSel = id => `<select id="${id}"><option value="€">€</option><option value="$">$</option></select>`;

  // РАСХОДЫ — фиксированная сумма в месяц
  const exp = items.filter(i => i.direction !== 'income').sort((a, b) => eur(b) - eur(a));
  const expMonth = exp.reduce((s, i) => s + eur(i), 0);
  const expRow = i => `
    <div class="task">
      <span class="t ed" data-fe="budget:${i.id}:name:text">${fesc(i.name) || '—'}</span>
      <span class="ed num down" data-fe="budget:${i.id}:amount:num">${fmt(i.amount)} ${fesc(i.currency)}</span>
      <span class="rowbtn del" data-findel="budget:${i.id}">✕</span>
    </div>`;

  // ДОХОД — сгруппирован по месяцам (видно итог месяца + источники), сводка по кварталам
  const inc = items.filter(i => i.direction === 'income');
  const noMonth = inc.filter(i => !i.month);                        // без месяца — в год попадают, в помесячный расчёт нет
  const byMonth = {};
  inc.filter(i => i.month).forEach(i => { (byMonth[i.month] ??= []).push(i); });
  const monthKeys = Object.keys(byMonth).sort().reverse();
  const monthSum = mo => byMonth[mo].reduce((s, i) => s + eur(i), 0);
  const qOf = mo => { const p = String(mo).split('-'); return p[1] ? `${p[0]}·Q${Math.ceil(+p[1] / 3)}` : '—'; };
  const byQ = {}, qMonths = {};
  monthKeys.forEach(mo => { const q = qOf(mo); byQ[q] = (byQ[q] || 0) + monthSum(mo); (qMonths[q] ??= new Set()).add(mo); });
  const qKeys = Object.keys(byQ).sort();
  const incYear = inc.reduce((s, i) => s + eur(i), 0);              // всё введённое, включая строки без месяца
  const lastQ = qKeys[qKeys.length - 1];                            // самый свежий квартал (qKeys по возрастанию)
  // Делим на число месяцев, по которым РЕАЛЬНО есть данные: неполный квартал делился на 3
  // и занижал доход втрое. Строки без месяца сюда не попадают — раньше «—» сортировался
  // последним, подменял собой последний квартал и ломал весь расчёт.
  const incMonth = lastQ ? byQ[lastQ] / qMonths[lastQ].size : 0;
  const incForecast = incMonth * 12;                                // прогноз года — от месячного, а не от квартала ×4
  const bal = incMonth - expMonth;

  return `
  <div class="sec">Баланс месяца <span class="pr">${bal >= 0 ? '+' : ''}${m(bal)}</span></div>
  <div class="card">
    <div class="kv"><span class="meta">в месяц (средн.)</span>
      <span>расход <b class="down">${m(expMonth)}</b> · доход <b class="up">${m(incMonth)}</b> · баланс <b class="${bal >= 0 ? 'up' : 'down'}">${bal >= 0 ? '+' : ''}${m(bal)}</b></span></div>
    <div class="kv"><span class="meta">в год</span>
      <span class="meta">расход ${m(expMonth * 12)} · доход факт ${m(incYear)} · прогноз ${m(incForecast)}</span></div>
  </div>
  <div class="sec">Расходы <span class="pr">${m(expMonth)} / мес · ${m(expMonth * 12)} / год · ${exp.length} статей</span></div>
  <div class="card">
    ${exp.map(expRow).join('') || '<div class="empty">добавь статьи расходов ↓</div>'}
    <div class="task finadd">
      <input id="bud_exp_name" placeholder="статья расхода">
      <input id="bud_exp_amt" placeholder="сумма/мес" style="width:90px">
      ${curSel('bud_exp_cur')}
      <span class="pill btn ok" data-budadd="expense">＋</span>
    </div>
  </div>
  <div class="sec">Доходы <span class="pr">${m(incMonth)} / мес · факт ${m(incYear)} · прогноз года ${m(incForecast)}${noMonth.length ? ` · ${m(noMonth.reduce((s2, i) => s2 + eur(i), 0))} без месяца` : ''}</span></div>
  <div class="card">
    ${noMonth.length ? `<div class="meta down" style="margin-bottom:4px">${m(noMonth.reduce((s2, i) => s2 + eur(i), 0))} без месяца — в помесячный расчёт не идут</div>` : ''}
    ${qKeys.length ? `<div class="btnrow" style="margin:2px 0 6px">${qKeys.slice().reverse().map(q => `<span class="pill ok">${q}: ${m(byQ[q])}</span>`).join('')}</div>` : ''}
    ${monthKeys.length ? monthKeys.map(mo => `
      <div class="kv" style="margin-top:6px;font-weight:700"><span>${fesc(mo)} <span class="meta" style="font-weight:400">${qOf(mo)}</span></span><span class="num up">${m(monthSum(mo))}</span></div>
      ${byMonth[mo].map(i => `
        <div class="task" style="padding-left:12px">
          <span class="t ed" data-fe="budget:${i.id}:name:text">${fesc(i.name) || 'доход'}</span>
          <span class="ed num up" data-fe="budget:${i.id}:amount:num">${fmt(i.amount)} ${fesc(i.currency)}</span>
          <span class="rowbtn del" data-findel="budget:${i.id}">✕</span>
        </div>`).join('')}
    `).join('') : '<div class="empty">внеси доход по месяцам ↓ — посчитаю кварталы и год</div>'}
    <div class="task finadd" style="margin-top:6px">
      <input id="bud_inc_month" placeholder="ГГГГ-ММ" value="${finIso(new Date()).slice(0, 7)}" style="width:90px">
      <input id="bud_inc_name" placeholder="источник" style="width:110px">
      <input id="bud_inc_amt" placeholder="сумма" style="width:80px">
      ${curSel('bud_inc_cur')}
      <span class="pill btn ok" data-budadd="income">＋</span>
    </div>
  </div>`;
}

function renderTx(tx, budget) {
  const maxCat = tx.categories[0]?.[1] ?? 1;
  // базовый минимум месяца: уложились или перерасход
  const isCurrent = tx.month === finIso(new Date()).slice(0, 7);
  const over = budget ? tx.expense - budget : 0;
  const pct = budget ? Math.min(100, tx.expense / budget * 100) : 0;
  const budgetBar = `
    <div style="padding:8px 0;border-bottom:1px solid var(--line)">
      <div class="kv"><span>БАЗОВЫЙ МИНИМУМ / МЕС
        <b class="ed num" id="txBudget" title="клик — задать базовый минимум">${budget ? fmt(budget) + ' €' : '＋ задать'}</b></span>
        ${budget ? `<b class="num ${over > 0 ? 'down' : 'up'}">${over > 0
          ? `перерасход +${fmt(over)} €${isCurrent ? '' : ' ✗'}`
          : (isCurrent ? `остаток ${fmt(-over)} €` : `уложились ✓ (+${fmt(-over)} € в запасе)`)}</b>` : ''}
      </div>
      ${budget ? `<div class="bar" style="margin-top:4px"><i style="width:${pct}%;${over > 0 ? 'background:var(--red)' : ''}"></i></div>` : ''}
    </div>`;
  return `
  <div class="sec">Расходы и доходы</div>
  <div class="card">
    <div class="task" style="border-bottom:1px solid var(--line)">
      <span class="pill btn" id="txPrev">‹</span>
      <b class="num" style="min-width:70px;text-align:center">${tx.month}</b>
      <span class="pill btn" id="txNext">›</span>
      <span class="meta">расход: <b class="down">${fmt(tx.expense)} €</b> · доход: <b class="up">${fmt(tx.income)} €</b> · итого: ${fmt(tx.income - tx.expense)} €</span>
      <span class="pill btn" id="monefyToggle" style="margin-left:auto">⤓ Monefy CSV</span>
    </div>
    ${budgetBar}
    ${showMonefy ? `
      <div style="padding:8px 0">
        <textarea id="monefyCsv" rows="6" style="width:100%;border:1px solid var(--line);border-radius:8px;padding:8px;font:12px var(--mono)" placeholder="Вставь CSV-экспорт Monefy (с заголовком). Разделитель ; или , — определю. Минус = расход."></textarea>
        <div class="btnrow" style="margin-top:6px"><span class="pill btn ok" id="monefyGo">Импортировать</span></div>
      </div>` : ''}
    ${tx.categories.length ? `<div style="padding:8px 0 4px">` + tx.categories.slice(0, 6).map(([cat, sum]) => `
      <div class="kv"><span>${fesc(cat)}</span><b class="num">${fmt(sum)} €</b></div>
      <div class="bar" style="margin:2px 0 6px"><i style="width:${sum / maxCat * 100}%"></i></div>`).join('') + '</div>' : ''}
    ${tx.rows.slice(0, 15).map(t => finIsMobile() ? fRow({
        cls: t.direction === 'income' ? 'up' : '',
        lead: `<span class="pill ${t.direction === 'income' ? 'ok' : 'p1'}">${t.direction === 'income' ? 'доход' : 'расход'}</span>`,
        name: `<span class="ed" data-fe="tx:${t.id}:note:text">${fesc(t.note) || '—'}</span>`,
        amount: `<span class="ed ${t.direction === 'income' ? 'up' : 'down'}" data-fe="tx:${t.id}:amount:num">${fmt(t.amount)} ${fesc(t.currency)}</span>`,
        meta: `<span class="meta num">${t.date.slice(5)}</span>`
          + `<span class="ed meta" data-fe="tx:${t.id}:category:text">${fesc(t.category)}</span>`
          + (t.source === 'monefy' ? '<span class="meta">monefy</span>' : ''),
        actions: `<span class="rowbtn del" data-findel="tx:${t.id}">✕</span>`,
      }) : `
      <div class="task">
        <span class="meta num">${t.date.slice(5)}</span>
        <span class="pill ${t.direction === 'income' ? 'ok' : 'p1'}">${t.direction === 'income' ? 'доход' : 'расход'}</span>
        <span class="ed meta" data-fe="tx:${t.id}:category:text">${fesc(t.category)}</span>
        <span class="t ed" data-fe="tx:${t.id}:note:text">${fesc(t.note) || '—'}</span>
        ${t.source === 'monefy' ? '<span class="meta">monefy</span>' : ''}
        <span class="ed num" data-fe="tx:${t.id}:amount:num">${fmt(t.amount)} ${fesc(t.currency)}</span>
        <span class="rowbtn del" data-findel="tx:${t.id}">✕</span>
      </div>`).join('')}
    ${tx.rows.length > 15 ? `<div class="empty">…и ещё ${tx.rows.length - 15} за месяц</div>` : ''}
    <div class="task finadd">
      <input id="txDate" value="${finIso(new Date())}" style="width:105px">
      <select id="txDir"><option value="expense">расход</option><option value="income">доход</option></select>
      <input id="txCat" placeholder="категория" style="width:120px">
      <input id="txAmount" placeholder="сумма" style="width:90px">
      <input id="txNote" placeholder="заметка">
      <span class="pill btn ok" id="txAdd">＋</span>
    </div>
  </div>`;
}

// Долги: ручные (мои и мне) + плановые из портфеля (значок 🤝)
function secDebts(d) {
  return `
  <div class="sec">Долги</div>
  <div class="card">
    ${d.debts.map(x => finIsMobile() ? fRow({
        lead: `<span class="pill ${x.direction === 'i_owe' ? 'p0' : 'ok'}" data-ddir="${x.id}:${x.direction}" title="клик — поменять направление" style="cursor:pointer">${x.direction === 'i_owe' ? 'я должен' : 'мне должны'}</span>`,
        name: `<span class="ed" data-fe="debts:${x.id}:name:text">${fesc(x.name)}</span>`,
        amount: `<span class="ed" data-fe="debts:${x.id}:amount:num">${fmt(x.amount)}</span>`,
        meta: `<span class="ed meta ${x.overdue_days > 0 ? 'amber' : ''}" data-fe="debts:${x.id}:due_date:date">${x.due_date ?? '+срок'}${x.overdue_days > 0 ? ` · просрочен ${x.overdue_days} дн ⚠` : ''}</span>`
          + `<span class="pill btn" data-dcur="${x.id}:${x.currency}" title="сменить валюту">${fesc(x.currency)}</span>`,
        actions: `<span class="rowbtn del" data-findel="debts:${x.id}">✕</span>`,
      }) : `
      <div class="task">
        <span class="pill ${x.direction === 'i_owe' ? 'p0' : 'ok'}" data-ddir="${x.id}:${x.direction}" title="клик — поменять направление" style="cursor:pointer">${x.direction === 'i_owe' ? 'я должен' : 'мне должны'}</span>
        <span class="t ed" data-fe="debts:${x.id}:name:text">${fesc(x.name)}</span>
        <span class="ed meta ${x.overdue_days > 0 ? 'amber' : ''}" data-fe="debts:${x.id}:due_date:date">${x.due_date ?? '+срок'}${x.overdue_days > 0 ? ` · просрочен ${x.overdue_days} дн ⚠` : ''}</span>
        <span class="pill btn" data-dcur="${x.id}:${x.currency}" title="сменить валюту">${fesc(x.currency)}</span>
        <span class="ed num" data-fe="debts:${x.id}:amount:num">${fmt(x.amount)}</span>
        <span class="rowbtn del" data-findel="debts:${x.id}">✕</span>
      </div>`).join('') || '<div class="empty">долгов нет</div>'}
    <div class="task finadd">
      <select id="dbDir"><option value="owed_to_me">мне должны</option><option value="i_owe">я должен</option></select>
      <input id="dbName" placeholder="кто и за что">
      <input id="dbAmount" placeholder="сумма" style="width:90px">
      <select id="dbCur"><option>€</option><option>$</option></select>
      <input id="dbDate" type="date" title="срок" style="width:150px">
      <span class="pill btn ok" id="dbAdd">＋</span>
    </div>
    ${d.loans.length ? `<div class="meta" style="margin:10px 0 4px">ПЛАНОВЫЕ · ЗАЙМЫ ИЗ ПОРТФЕЛЯ (🤝)</div>` +
      d.loans.map(l => `
      <div class="task">
        <span class="pill p2">🤝</span>
        <span class="t ed" data-fe="items:${l.id}:name:text">${fesc(l.name)}</span>
        <span class="meta">${fesc(l.path)}</span>
        <span class="ed meta ${l.overdue_days > 0 ? 'amber' : ''}" data-fe="items:${l.id}:loan_due:date">${l.loan_due ?? '+дата возврата'}${l.overdue_days > 0 ? ` · просрочен ${l.overdue_days} дн ⚠` : ''}</span>
        <span class="num">${l.value != null ? fmt(l.value) : '—'} ${fesc(l.currency)}</span>
        <span class="pill btn" data-loanflag="${l.id}:1" title="вернули — убрать значок">✓ закрыт</span>
      </div>`).join('') : ''}
  </div>`;
}

function secPlans(d) {
  return `
  <div class="sec">План шагов · покупки / продажи</div>
  <div class="card">
    ${d.steps.map(st => {
      const [kl, kc] = STEPK[st.kind] ?? [st.kind, ''];
      const done = st.status === 'done';
      const stepAct = (st.task_id
        ? `<span class="pill ok btn" data-stepopen="${st.task_id}" title="открыть задачу">↗ в задачах</span>`
        : !done ? `<span class="pill btn" data-steptask="${st.id}" title="внести в общий список задач">→ задача</span>` : '');
      if (finIsMobile()) return fRow({
        cls: done ? 'done' : '',
        lead: `<span class="cb ${done ? 'done' : ''}" data-stepdone="${st.id}"></span><span class="pill ${kc}">${kl}</span>`,
        name: `<span class="${done ? 'done' : 'ed'}" ${done ? '' : `data-fe="steps:${st.id}:title:text"`}>${fesc(st.title)}</span>`,
        amount: `<span class="ed" data-fe="steps:${st.id}:amount:num">${st.amount ? fmt(st.amount) : '+сумма'}</span>`,
        meta: `<span class="ed meta" data-fe="steps:${st.id}:planned_date:date">${st.planned_date ?? '+дата'}</span>`
          + `<span class="ed meta" data-fe="steps:${st.id}:condition:text">${st.condition ? 'усл: ' + fesc(st.condition) : '+условие'}</span>`,
        actions: stepAct + `<span class="rowbtn del" data-findel="steps:${st.id}">✕</span>`,
      });
      return `<div class="task">
        <span class="cb ${done ? 'done' : ''}" data-stepdone="${st.id}"></span>
        <span class="pill ${kc}">${kl}</span>
        <span class="t ${done ? 'done' : 'ed'}" ${done ? '' : `data-fe="steps:${st.id}:title:text"`}>${fesc(st.title)}</span>
        <span class="ed meta num" data-fe="steps:${st.id}:amount:num">${st.amount ? fmt(st.amount) : '+сумма'}</span>
        <span class="ed meta" data-fe="steps:${st.id}:planned_date:date">${st.planned_date ?? '+дата'}</span>
        <span class="ed meta" data-fe="steps:${st.id}:condition:text">${st.condition ? 'усл: ' + fesc(st.condition) : '+условие'}</span>
        ${st.task_id
          ? `<span class="pill ok btn" data-stepopen="${st.task_id}" title="открыть задачу">↗ в задачах</span>`
          : !done ? `<span class="pill btn" data-steptask="${st.id}" title="внести в общий список задач">→ задача</span>` : ''}
        <span class="rowbtn del" data-findel="steps:${st.id}">✕</span>
      </div>`;
    }).join('') || '<div class="empty">шагов нет</div>'}
    <div class="task finadd">
      <select id="stKind"><option value="buy">купить</option><option value="sell">продать</option><option value="transfer">перевод</option></select>
      <input id="stTitle" placeholder="что и зачем">
      <span class="pill btn ok" id="stAdd">＋</span>
    </div>
  </div>

`;
}

// Расходы на содержание: обязательства и подписки. Регламенты имущества (у них есть item_id)
// идут первой группой по объектам — сама вещь живёт позицией в пассивах, а её объёмы здесь.
function secSpending(d) {
  // Обязательства живут сами по себе: раньше они группировались по позициям портфеля,
  // и одна и та же вещь называлась в двух местах по-разному. Связь убрана — здесь свой список.
  const all = d.obligations || [];
  const rate = (d.rates.find(r => r.symbol === 'EURUSD')?.price) || 1.08;
  const toEur = o => (o.currency === '$' ? (o.amount || 0) / rate : (o.amount || 0));
  const perMonth = o => o.period === 'monthly' ? toEur(o) : o.period === 'yearly' ? toEur(o) / 12 : 0;
  const oblRow = o => finIsMobile() ? fRow({
      lead: `<span class="pill ${o.kind === 'subscription' ? 'p2' : 'p1'}">${o.kind === 'subscription' ? 'подписка' : o.period === 'once' ? 'трата' : 'пассив'}</span>`,
      name: `<span class="ed" data-fe="obligations:${o.id}:name:text">${fesc(o.name)}</span>`,
      amount: `<span class="ed" data-fe="obligations:${o.id}:amount:num">${fmt(o.amount)} ${fesc(o.currency)}</span>`,
      meta: `<span class="meta">/ ${PERIOD[o.period]}</span>`
        + (o.next_date
          ? `<span class="ed meta ${o.days_left <= o.remind_days ? 'amber' : ''}" data-obldt="${o.id}" data-obltime="${o.due_time ?? ''}">${o.next_date}${o.due_time ? ' · ' + o.due_time : ''} (${o.days_left} дн.)</span>`
          : `<span class="ed meta" data-obldt="${o.id}" data-obltime="">+дата</span>`),
      actions: (o.next_date ? `<span class="pill btn ok" data-oblpay="${o.id}">✓</span>` : '')
        + `<span class="rowbtn del" data-findel="obligations:${o.id}">✕</span>`,
    }) : `
    <div class="task">
      <span class="pill ${o.kind === 'subscription' ? 'p2' : 'p1'}">${o.kind === 'subscription' ? 'подписка' : o.period === 'once' ? 'трата' : 'пассив'}</span>
      <span class="t ed" data-fe="obligations:${o.id}:name:text">${fesc(o.name)}</span>
      <span class="ed meta num" data-fe="obligations:${o.id}:amount:num">${fmt(o.amount)} ${fesc(o.currency)} / ${PERIOD[o.period]}</span>
      ${o.next_date
        ? `<span class="ed meta ${o.days_left <= o.remind_days ? 'amber' : ''}" data-obldt="${o.id}" data-obltime="${o.due_time ?? ''}" title="дата и время — клик">${o.next_date}${o.due_time ? ' · ' + o.due_time : ''} (${o.days_left} дн.)</span>
           <span class="pill btn ok" data-oblpay="${o.id}">✓</span>`
        : `<span class="ed meta" data-obldt="${o.id}" data-obltime="" title="дата и время — клик">+дата</span>`}
      <span class="rowbtn del" data-findel="obligations:${o.id}">✕</span>
    </div>`;
  const bp = { monthly: 0, yearly: 0, once: 0 };
  all.forEach(o => { if (bp[o.period] != null) bp[o.period] += toEur(o); });
  const yr = bp.monthly * 12 + bp.yearly + bp.once;
  // Свои категории — по типу платежа, а не по позициям портфеля: подписка, регулярный
  // платёж и разовая трата живут по разным правилам, и смешивать их в списке бессмысленно.
  const OB_CATS = [
    ['sub', '◈ Подписки', o => o.kind === 'subscription'],
    ['once', '⚡ Разовые траты', o => o.period === 'once'],
    ['reg', '↻ Регулярные платежи', () => true],
  ];
  const catOf = o => (OB_CATS.find(([, , test]) => test(o)) || OB_CATS[2])[0];
  const byCat = {};
  all.forEach(o => (byCat[catOf(o)] ??= []).push(o));
  return `
  <div class="sec">Обязательства и подписки · «✓» = оплачено</div>
  <div class="card">
    <div class="task" style="flex-wrap:wrap;gap:14px;border-bottom:1px solid var(--line);padding-bottom:9px;margin-bottom:7px">
      <span class="meta">в мес: <b class="num">${fmt(bp.monthly)} €</b></span>
      <span class="meta">в год: <b class="num">${fmt(bp.yearly)} €</b></span>
      <span class="meta">разовые: <b class="num">${fmt(bp.once)} €</b></span>
      <span class="meta" style="margin-left:auto">всего затрат за год: <b class="num">${fmt(yr)} €</b></span>
    </div>
    ${OB_CATS.map(([key, label]) => {
      const list = byCat[key] || [];
      if (!list.length) return '';
      const mo = list.reduce((a, o) => a + perMonth(o), 0);
      return `<div class="meta obcat">${label} <span class="num">${fmt(mo)} €/мес · ${fmt(mo * 12)} €/год</span></div>`
        + list.map(oblRow).join('');
    }).join('') || '<div class="empty">обязательств нет</div>'}

    <div class="task finadd">
      <select id="obKind"><option value="liability">пассив</option><option value="subscription">подписка</option></select>
      <input id="obName" placeholder="название (кредит, аренда, разовая крупная трата…)">
      <input id="obAmount" placeholder="сумма" style="width:90px">
      <select id="obPeriod"><option value="monthly">мес</option><option value="yearly">год</option><option value="once">разово</option></select>
      <input id="obDate" type="date" title="след. дата" style="width:150px">
      <span class="pill btn ok" id="obAdd">＋</span>
    </div>
    <div class="empty">Крупная плановая трата = «разово» с датой: попадёт в календарь и в радар задач.</div>
  </div>`;
}

// ===== Ставки на рост =====
// Не прогноз про рынок (это соседний блок и другая мышца), а мои собственные действия
// с потенциалом: вложился, запустил, выставил на продажу. У ставки есть что уже на кону,
// что она может принести, насколько я в неё верю и когда станет ясно. Сверху — ответ на
// вопрос «почему будет лучше» в деньгах: потолок, взвешенная прибавка и прибавка в месяц.
const BET_KIND = { invest: ['📈', 'инвестиция'], project: ['💼', 'проект'],
  sale: ['🏷', 'продажа'], income: ['👛', 'доход'] };
const BET_NEXT = { invest: 'project', project: 'sale', sale: 'income', income: 'invest' };
// Вера — это «будет или нет», а не множитель к деньгам. Поэтому уровень словом, а суммы
// показываем как есть: усреднять три личные ставки нечего, случится либо приз, либо потеря.
// Число в базе остаётся (0–100) — старые значения раскладываются по уровням сами.
// Уровень веры задаёт планку соотношения «приз к риску»: чем меньше веришь, тем крупнее
// должен быть приз, чтобы ставка была оправдана. Верю — хватает 1:1, сомневаюсь — нужно 3:1.
const BET_SURE = [[75, 'верю', 'ok', 1], [55, 'скорее да', '', 1.5], [45, '50 на 50', 'p2', 2], [0, 'сомневаюсь', 'p1', 3]];
const betSure = c => BET_SURE.find(([min]) => (c ?? 50) >= min) || BET_SURE[BET_SURE.length - 1];
const betSureNext = c => {                      // клик идёт по кругу: верю → скорее да → …
  const i = BET_SURE.findIndex(([min]) => (c ?? 50) >= min);
  return [85, 65, 50, 30][(i + 1) % BET_SURE.length];
};
const betMonth = ym => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  return m ? `${['янв','фев','мар','апр','мая','июн','июл','авг','сен','окт','ноя','дек'][+m[2] - 1]} ${m[1]}` : 'без срока';
};
// Риск-менеджмент ставки из того, что уже введено: порог — минимальная вера, при которой
// ставка в плюс (потеря / (приз + потеря)); ожидаемая ценность — приз × вера минус
// потеря × (1 − вера). Считаем только когда названа потеря: без неё риска нет, а значит
// и арифметики тоже. Поток в месяц сюда не мешаем — у него нет разовой потери.
// Сколько лет до срока: нужно, чтобы перевести рост позиции в годовые
function betYears(horizon) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(horizon || ''));
  if (!m) return null;
  const now = new Date();
  const months = (+m[1] - now.getFullYear()) * 12 + (+m[2] - 1 - now.getMonth());
  return months > 0 ? months / 12 : null;
}

function betVerdict(b, rate) {
  const toEur = v => ((b.currency === '$' ? (v || 0) / (rate || 1.08) : (v || 0)));
  const up = toEur(b.upside), down = toEur(b.downside), flow = toEur(b.monthly);
  const stake = toEur(b.stake);
  // Длинная позиция — не пари: «теряю» у неё это просадка, из которой выходят, а не
  // проигрыш. Мерить её соотношением приз/риск бессмысленно. Здесь важно другое:
  // насколько вырастет позиция, сколько это годовых и как глубоко может провалиться.
  if (b.kind === 'invest' && stake > 0 && up > 0) {
    const grow = up / stake * 100;
    const years = betYears(b.horizon);
    const cagr = years ? (Math.pow(1 + up / stake, 1 / years) - 1) * 100 : null;
    const dd = down > 0 ? Math.min(100, down / stake * 100) : null;
    return `<span class="meta betev up"
      title="рост позиции ${fmt(stake)} → ${fmt(stake + up)}${years ? ` за ${years.toFixed(1).replace('.', ',')} года` : ''}${
      dd != null ? `; просадка — временная, а не потеря: позиция может сходить вниз на ${dd.toFixed(0)}%` : ''}"
      >+${grow.toFixed(0)}% к позиции${cagr != null ? ` · ~${cagr.toFixed(1).replace('.', ',')}%/год` : ''}${
      dd != null ? ` <span class="muted">· просадка до ${dd.toFixed(0)}%</span>` : ''}</span>`;
  }
  // У потока риск меряется сроком возврата: за сколько месяцев он вернёт потерю.
  if (!(up > 0) && down > 0 && flow > 0) {
    const months = Math.ceil(down / flow);
    return `<span class="meta betev ${months <= 12 ? 'up' : 'down'}"
      title="за столько месяцев поток вернёт то, что потеряешь, если проект встанет">вернётся за ${months} мес</span>`;
  }
  if (!(down > 0) || !(up > 0)) return '';
  // Соотношение приза к потере — единственная арифметика, которой тут место: она не делает
  // вид, что знает будущее, а говорит, во сколько раз выигрыш крупнее проигрыша.
  const r = up / down;
  const [, level, , need] = betSure(b.confidence);
  const ok = r >= need;
  return `<span class="meta betev ${ok ? 'up' : 'down'}"
    title="на каждый ${fesc(b.currency || '€')} риска ты получаешь ${r.toFixed(1).replace('.', ',')}: рискуешь ${fmt(down)} ради ${fmt(up)}. При «${level}» ставка оправдана от ${String(need).replace('.', ',')} : 1"
    >приз к риску ${r.toFixed(1).replace('.', ',')} : 1 ${ok ? '· хватает' : `· для «${level}» мало, нужно от ${String(need).replace('.', ',')}`}</span>`;
}

function secBets(d, s) {
  const all = d.bets || [];
  const rate = s.rate || d.rate || 1.08;
  const eur = (v, cur) => (cur === '$' ? (v || 0) / rate : (v || 0));
  // порядок задаём здесь, а не надеемся на бэкенд: ближний срок первым, без срока — в конец
  const open = all.filter(b => (b.status || 'open') === 'open')
    .slice().sort((a, b) => (a.horizon || '9999').localeCompare(b.horizon || '9999'));
  const done = all.filter(b => b.status === 'won' || b.status === 'lost');
  // Потолок — если сыграет всё; взвешенная — то же, умноженное на уверенность. Второе
  // честнее: ставка на 100k с верой 10% не то же самое, что на 10k с верой 100%.
  // Ничего не усредняем: суммы по уровням веры и сценарий «если не выйдет» — как есть.
  const sum = (list, f) => list.reduce((a, b) => a + eur(b[f], b.currency), 0);
  const byLevel = BET_SURE.map(([min, name]) => {
    const list = open.filter(b => betSure(b.confidence)[1] === name);
    return { name, prize: sum(list, 'upside'), flow: sum(list, 'monthly'), count: list.length };
  }).filter(g => g.count && (g.prize > 0 || g.flow > 0));
  const cap = sum(open, 'upside');
  const perMonth = sum(open, 'monthly');
  const staked = sum(open, 'stake');
  const frees = sum(open, 'frees');
  const risk = sum(open, 'downside');     // если не выйдет — потеряю столько
  const capBy = capitalSplit(d.targetPortfolio || d.portfolio, rate);
  const capital = capBy.capital;
  const wonSum = done.filter(b => b.status === 'won').reduce((a, b) => a + eur(b.actual, b.currency), 0);
  const expSum = done.reduce((a, b) => a + eur(b.upside, b.currency), 0);
  // Строка читается сверху вниз одним предложением: что за ставка, что принесёт,
  // насколько верю, когда станет ясно. Остальные числа — вторым рядом и только если
  // заполнены: пустые поля на виду и были той «кучей полей», из-за которой не читалось.
  const money = (b, field, label, hint) => {
    const has = b[field] != null;
    // Пустое поле раньше рисовалось приглушённым прочерком и читалось как выключенное.
    // Теперь это явное приглашение: «＋ на кону» — видно, что сюда можно вписать.
    return has
      ? `<span class="meta" title="${hint}">${label}
          <span class="ed" data-fe="bets:${b.id}:${field}:num">${fmt(b[field])}</span> ${fesc(b.currency || '€')}</span>`
      : `<span class="ed betadd" data-fe="bets:${b.id}:${field}:num" data-hint="${label}" title="${hint}">＋ ${label}</span>`;
  };
  const row = b => {
    const [ico, kindName] = BET_KIND[b.kind] || BET_KIND.invest;
    const cur = b.currency || '€';
    const closed = b.status === 'won' || b.status === 'lost';
    // главное число ставки: разовый приз либо поток. Показываем то, что заполнено.
    const flow = b.monthly != null && b.upside == null;
    const main = flow
      ? `<span class="num" title="сколько ставка даёт в месяц">принесёт <span class="ed" data-fe="bets:${b.id}:monthly:num">${fmt(b.monthly)}</span> ${fesc(cur)}/мес</span>`
      : `<span class="num" title="новые деньги сверх того, что уже есть">принесёт <span class="ed" data-fe="bets:${b.id}:upside:num">${b.upside != null ? fmt(b.upside) : '—'}</span> ${fesc(cur)}</span>`;
    return `<div class="task bet${closed ? ' betdone' : ''}">
      <span class="pill btn" data-betkind="${b.id}:${b.kind || 'invest'}" title="тип ставки — клик">${ico} ${kindName}</span>
      <span class="pill btn" data-betcur="${b.id}:${fesc(cur)}" title="валюта ставки — клик">${fesc(cur)}</span>
      <span class="t">
        <span class="ed" data-fe="bets:${b.id}:title:text">${fesc(b.title || 'без названия')}</span>
        <div class="meta"><span class="ed" data-fe="bets:${b.id}:thesis:text" data-hint="почему верю, что сыграет">${
          b.thesis ? fesc(b.thesis) : '<span class="muted">почему верю — клик</span>'}</span></div>
        <div class="betmore">
          ${money(b, 'stake', 'на кону', 'сколько моего завязано на исход')}
          ${b.kind === 'invest'
            ? money(b, 'downside', 'просадка', 'насколько позиция может сходить вниз — это временно, а не потеря')
            : money(b, 'downside', 'теряю', 'сколько потеряю безвозвратно, если не сыграет — это не то же, что на кону')}
          ${money(b, 'frees', 'высвободит', 'деньги, которые уже есть, но лежат вне капитала: продашь — станут рабочими')}
          ${flow ? '' : money(b, 'monthly', 'в месяц', 'если ставка даёт поток, а не разовый приз')}
          ${closed ? '' : betVerdict(b, rate)}
        </div>
      </span>
      ${main}
      ${closed ? '' : `<span class="pill btn ${betSure(b.confidence)[2]}" data-betsure="${b.id}:${b.confidence ?? 50}"
        title="насколько веришь, что это вообще случится — клик меняет уровень">${betSure(b.confidence)[1]}</span>`}
      <span class="meta ed" data-fe="bets:${b.id}:horizon:text" data-hint="когда станет ясно: 2027-03" title="когда станет ясно">${betMonth(b.horizon)}</span>
      ${closed
        ? `<span class="pill ${b.status === 'won' ? 'ok' : 'p0'}">${b.status === 'won'
            ? `✓ сыграла${b.actual != null ? ` · ${fmt(b.actual)} ${fesc(cur)}` : ''}` : '✗ не сыграла'}</span>
           <span class="rowbtn" data-betopen="${b.id}" title="вернуть в работу">↩</span>`
        : `<span class="pill btn ok" data-betwon="${b.id}" title="сыграла — вписать, сколько принесла">✓</span>
           <span class="pill btn" data-betlost="${b.id}" title="не сыграла">✗</span>`}
      <span class="rowbtn del" data-betdel="${b.id}">✕</span>
    </div>`;
  };
  // открытые — по сроку, как навыки: видно, что и когда проверится
  const groups = [];
  open.forEach(b => {
    const key = b.horizon || 'none';
    (groups.find(g => g.key === key) || (groups.push({ key, items: [] }), groups.at(-1))).items.push(b);
  });
  return `
  <div class="sec">Ставки на рост · почему будет лучше<span class="pr" title="если сыграют все открытые ставки">${
    cap >= 1 ? fmtE(cap) : ''}</span></div>
  <div class="card">
    <div class="fingrid betgrid">
      <div class="card"><div class="meta">ПРОФИТ · НОВЫЕ ДЕНЬГИ</div>
        <div class="bignum">${cap >= 1 ? '+' + fmtE(cap) : '—'}${
          perMonth >= 1 ? ` <span class="betper">+${fmt(perMonth)} €/мес</span>` : ''}</div>
        <div class="meta">${byLevel.length
          ? byLevel.map(g => `<span class="betlvl ${g.name === 'верю' ? 'up' : ''}">${g.name} ${fmt(g.prize)}${
              g.flow >= 1 ? ` и ${fmt(g.flow)}/мес` : ''}</span>`).join(' · ')
          : 'впиши, что ставка принесёт'}</div>
      </div>
      <div class="card"><div class="meta">ВЫСВОБОДИТ</div>
        <div class="bignum">${frees >= 1 ? fmtE(frees) : '—'}</div>
        <div class="meta">уже твоё, но лежит вне капитала: продашь — станет рабочим</div>
      </div>
      <div class="card"><div class="meta">ЕСЛИ НЕ ВЫЙДЕТ</div>
        <div class="bignum ${risk >= 1 ? 'down' : ''}">${risk >= 1 ? '−' + fmtE(risk) : '—'}</div>
        <div class="meta">на кону ${fmtE(staked)}${capBy.all > 0 ? ` · ${(staked / capBy.all * 100).toFixed(0)}% всего` : ''}${
          cap >= 1 && capital > 0 ? ` · всё сразу = +${(cap / capital * 100).toFixed(0)}% к капиталу` : ''}</div>
      </div>
    </div>
    ${groups.map(g => `<div class="meta betmon">${betMonth(g.key)}</div>${g.items.map(row).join('')}`).join('')
      || '<div class="empty">ставок пока нет — впиши первую: что ты уже сделал, от чего ждёшь прироста</div>'}
    <div class="task finadd">
      <input id="betTitle" placeholder="ставка: «доля в студии», «EXUS на 30%», «продать машину»…" style="flex:1">
      <input id="betUp" placeholder="+ сколько" style="width:110px">
      <select id="betCur"><option>€</option><option>$</option></select>
      <input id="betConf" placeholder="% веры" style="width:80px">
      <input id="betWhen" placeholder="2027-03" style="width:95px">
      <span class="pill btn ok" id="betAdd">＋</span>
    </div>
    ${done.length ? `<div class="meta betstat">проверено ${done.length} · сыграло ${done.filter(b => b.status === 'won').length}
      · ждал ${fmtE(expSum)} → вышло ${fmtE(wonSum)}</div>${done.map(row).join('')}` : ''}
    <div class="meta">это не прогноз про рынок (он соседним блоком), а твои собственные действия:
      вложился, запустил, выставил на продажу. «+» — новые деньги сверх того, что есть;
      «⇄» — то, что уже есть, но вне капитала и станет рабочим (продажа имущества).
      Закрывай честно — через год будет видно, сколько твоих ожиданий сбывается</div>
  </div>`;
}

function secFire(d, s) {
  return `
  <div class="sec">FIRE · Макро</div>
  <div class="fingrid" style="grid-template-columns:1fr 1fr">
    <div class="card">
      <div class="meta">FIRE · ЦЕЛЕВОЙ КАПИТАЛ <span title="пассивы под доходность не растут, поэтому в счёт идут только активы">· от активов${s.activeTotal != null ? ` (${fmt(s.activeTotal)} €)` : ''}</span></div>
      ${d.fire.target ? `
        <div class="bignum">${d.fire.progressPct.toFixed(1)}%</div>
        <div class="bar"><i style="width:${d.fire.progressPct}%"></i></div>
        <div class="kv" style="margin-top:6px">Цель <b class="ed num" data-fireset="fire_target">${fmt(d.fire.target)} €</b></div>
        <div class="kv">Доходность, %/год <b class="ed num" data-fireset="fire_return_pct">${d.fire.annual}</b></div>
        <div class="kv">Пополнение, €/мес <b class="ed num" data-fireset="fire_monthly_savings">${fmt(d.fire.monthly)}</b></div>
        <div class="meta" style="margin-top:6px">${d.fire.months != null
          ? (d.fire.months === 0 ? '🎉 цель достигнута' : `прогноз: ~${d.fire.reachedYear} год (через ${Math.round(d.fire.months / 12 * 10) / 10} лет)`)
          : 'при таких параметрах цель не достигается'}</div>`
      : `<div class="muted" style="margin:8px 0">Задай цель — посчитаю прогресс от активов (${fmt(s.activeTotal ?? s.portfolioTotal)} €) и год достижения.</div>
        <div class="btnrow"><span class="pill btn ok ed" data-fireset="fire_target">задать цель, €</span></div>`}
    </div>
    <div class="card">
      <div class="meta">МАКРО · МОЙ ТЕЗИС</div>
      ${d.macro.length ? `
        <div style="font-weight:600;margin:6px 0">${fesc(d.macro[0].phase)} <span class="meta">· ${d.macro[0].date}</span></div>
        <div style="font-size:12.5px;margin-bottom:8px">${fesc(d.macro[0].thesis)}</div>`
      : '<div class="muted" style="margin:8px 0">В какой фазе цикла мы? Запиши тезис — останется в истории.</div>'}
      <div class="task finadd">
        <select id="mcPhase"><option>рост</option><option>пик</option><option>сжатие</option><option>дно</option></select>
        <input id="mcThesis" placeholder="тезис: что жду и что делаю…">
        <span class="pill btn ok" id="mcAdd">＋</span>
      </div>
      ${d.macro.length > 1 ? `<div class="meta" style="margin-top:6px">история:</div>` +
        d.macro.slice(1, 4).map(mn => `<div class="kv"><span>${mn.date} · ${fesc(mn.phase)} — ${fesc(mn.thesis.slice(0, 60))}</span><span class="rowbtn del" style="opacity:1" data-mcdel="${mn.id}">✕</span></div>`).join('') : ''}

      <div class="meta" style="margin-top:12px">🎯 ПРОГНОЗЫ · ${d.forecasts.calibration != null
        ? `калибровка ${d.forecasts.calibration.toFixed(0)}% · проверено ${d.forecasts.resolvedCount}`
        : 'проверенных пока нет'}</div>
      ${d.forecasts.rows.slice(0, 6).map(f => `
        <div class="task" style="${f.outcome != null ? 'opacity:.55' : ''}">
          <span class="pill ${f.outcome === 1 ? 'ok' : f.outcome === 0 ? 'p0' : 'p2'}">${f.outcome === 1 ? '✓ сбылось' : f.outcome === 0 ? '✗ нет' : f.confidence + '%'}</span>
          <span class="t" style="font-size:12.5px">${fesc(f.statement)}</span>
          ${f.due_date ? `<span class="meta">${f.due_date}</span>` : ''}
          ${f.outcome == null ? `
            <span class="pill btn ok" data-fcres="${f.id}:1" title="сбылось">✓</span>
            <span class="pill btn" data-fcres="${f.id}:0" title="не сбылось">✗</span>` : ''}
          <span class="rowbtn del" data-fcdel="${f.id}">✕</span>
        </div>`).join('')}
      <div class="task finadd">
        <input id="fcText" placeholder="прогноз: «коррекция S&P до конца года»…">
        <input id="fcConf" placeholder="%" style="width:55px">
        <input id="fcDue" type="date" title="срок" style="width:150px">
        <span class="pill btn ok" id="fcAdd">＋</span>
      </div>
    </div>
  </div>`;
}

// Все блоки устроены одинаково: заголовок виден всегда, содержимое свёрнуто.
// Раскрывает кнопка «показать» у блока, кнопка в шапке — сразу все. Разметку не трогаем,
// собираем по готовой: правило само накрывает любой новый блок.
const FOLD_OPEN_BY_DEFAULT = [];   // по умолчанию свёрнуто всё: на экране только заголовки
const foldKey = title => title.toLowerCase().replace(/[^a-zа-яё0-9]+/g, '-').slice(0, 32);
let finFolds = [];                  // собранные блоки текущей отрисовки

// Прошлые версии свёртки успели записать «открыто» почти всем блокам, и сохранённый выбор
// перебивал новый дефолт — экран открывался развёрнутым. Разово чистим эту память.
(() => {
  try {
    if (localStorage.fold_schema === '2') return;
    Object.keys(localStorage).filter(k => k.startsWith('fold_')).forEach(k => delete localStorage[k]);
    localStorage.fold_schema = '2';
  } catch (e) { /* приватный режим */ }
})();

function foldPaint(sec) {
  sec.body.hidden = !sec.open;
  const stub = sec.wrap.querySelector('.foldstub');
  if (stub) stub.remove();
  // числа из заголовка прячем вместе с блоком: иначе свёрнутый всё равно всё рассказывает
  sec.el.querySelectorAll('.pr').forEach(x => { x.hidden = !sec.open; });
  const hide = sec.el.querySelector('.foldhide');
  if (hide) hide.remove();
  if (sec.open) {
    const h = document.createElement('span');
    h.className = 'foldhide';
    h.textContent = '× скрыть';
    h.addEventListener('click', () => foldSet(sec, false));
    sec.el.appendChild(h);
  } else {
    const box = document.createElement('div');
    box.className = 'card foldstub';
    box.innerHTML = `<div class="task" style="border:0">
      <span class="t muted">свёрнуто</span>
      <span class="pill btn ok"><s>👁</s> показать</span></div>`;
    box.addEventListener('click', () => foldSet(sec, true));
    sec.wrap.appendChild(box);
  }
}
function foldSet(sec, open) {
  sec.open = open;
  try { localStorage['fold_' + sec.key] = open ? '1' : '0'; } catch (e) { /* приватный режим */ }
  foldPaint(sec);
}
function finFoldSections(all) {
  const root = document.getElementById('screen-fin');
  if (!root || !root.children || !root.querySelectorAll) return;   // нет живого DOM — нечего сворачивать
  // повторный вызов без перерисовки только переключает состояние: иначе обёртки вложились бы друг в друга
  if (all != null && finFolds.length) { finFolds.forEach(sec => foldSet(sec, all)); return; }
  finFolds = [];
  let body = null;
  [...root.children].forEach(el => {
    if (el.classList.contains('sec')) {
      const title = (el.textContent || '').trim();
      const key = foldKey(title);
      let open = FOLD_OPEN_BY_DEFAULT.some(w => title.toLowerCase().startsWith(w));
      try { const v = localStorage['fold_' + key]; if (v != null) open = v === '1'; } catch (e) { /* приватный режим */ }
      if (all != null) open = all;
      el.dataset.fold = key;
      const wrap = document.createElement('div');
      wrap.className = 'foldwrap';
      body = document.createElement('div');
      body.className = 'foldbody';
      wrap.appendChild(body);
      el.after(wrap);
      finFolds.push({ el, wrap, body, key, open });
      return;
    }
    if (body) body.appendChild(el);
  });
  finFolds.forEach(sec => { if (all != null) foldSet(sec, all); else foldPaint(sec); });
}

function renderFin() {
  const d = finData, s = d.summary;

  // Итог по счетам считаем из того же массива, что рисует строки: сводка с бэкенда была
  // вторым источником правды и могла разойтись со списком после правки баланса.
  // Капитал считаем из самого дерева, а не из сводки: заморозка и семейное в него не входят,
  // и полагаться на второй источник правды мы уже обжигались.
  const capBy = capitalSplit(d.targetPortfolio || d.portfolio, s.rate);
  const accSum = accountsSum(d.accounts, s.rate);
  const accStr = accSum.parts || '—';
  // сборка старее последней правки Swift: бэкенд ещё со старым поведением — правки будут слетать
  const stale = finBuild && String(finBuild.buildDate || '').slice(0, 10) < NEED_BUILD;
  const head = `
  ${stale ? `<div class="staleapp">⚠ ${fesc(finBuild.platform || 'приложение')} собран ${fesc(String(finBuild.buildDate).slice(0, 10))},
    а правки бэкенда от ${NEED_BUILD} ещё не применены — они приезжают только пересборкой в Xcode (⌘R).
    До неё ⚡-привязки, суммы и цели будут слетать при перезаходе.</div>` : ''}
  <div class="ratesbar">
    ${d.rates.map(r => `<span class="ratepill">
      <b>${fesc(r.label)}</b>
      <span class="ed num" data-rate="${fesc(r.symbol)}" title="${isMassSym(r.symbol) && r.price
        ? `за тройскую унцию · ${fmtG(r.price / OZT_G)} $ за грамм · ` : ''}клик — ввести вручную">${r.price != null ? (RATE_FMT[r.symbol] ?? fmt)(r.price) : '—'}</span>
      ${isMassSym(r.symbol) && r.price ? `<span class="meta">/oz</span>` : ''}
      ${r.change_pct != null ? `<span class="${r.change_pct >= 0 ? 'up' : 'down'}">${r.change_pct >= 0 ? '▲' : '▼'}${Math.abs(r.change_pct).toFixed(2)}%</span>` : ''}
    </span>`).join('')}
    <span class="pill btn" id="ratesRefresh">↻ обновить</span>
    ${d.undo ? `<span class="pill btn" id="finUndo" title="вернуть как было: ${fesc(d.undo.label)} · ${fesc(String(d.undo.at || '').slice(5, 16))}">↶ отменить ${fesc(d.undo.label)}</span>` : ''}
    <span class="pill btn" id="finEye" style="margin-left:auto" title="раскрыть или свернуть все блоки">👁 все блоки</span>
    <span class="meta">${d.rates[0]?.updated_at ? 'обн. ' + d.rates[0].updated_at.slice(0, 16).replace('T', ' ') : 'курсы не загружались'}</span>
  </div>
  <div class="fingrid">
    <div class="card">${tileHead('СЧЕТА', 'остатки по счетам',
      'наличные, карты и депозиты — как ты их вписал. В капитал не входят: капитал считается по '
      + 'портфелю. Если деньги со счёта должны быть капиталом, заведи их позицией в портфеле.')}
      <div class="bignum" style="font-size:16px">${accStr}</div>
      <div class="meta">${d.accounts.length} ${finPlural(d.accounts.length, ['счёт', 'счёта', 'счетов'])}</div></div>
    <div class="card">${tileHead('КАПИТАЛ', 'инвестиции + резерв',
      'сумма частей портфеля «инвестиции» и «резерв» по текущим курсам. Пользовательские вещи и '
      + 'заморозка в капитал не входят, обязательства из него не вычитаются — они идут отдельной строкой.')}
      <div class="bignum">${cSum(capBy.capital)}</div>
      <div class="meta">${(capBy.outside > 0 || capBy.debts > 0 || capBy.fam > 0) ? `вне капитала ${cOne(capBy.outside)} · всего ${cOne(capBy.all)}${capBy.debts ? ` · обязательства ${cOne(capBy.debts)}, чистыми ${cOne(capBy.net)}` : ''}${capBy.fam ? ` · семья ${cOne(capBy.fam)}` : ''}`
        : (s.growth ? `прирост: ${s.growth.abs >= 0 ? '+' : ''}${fmt(s.growth.abs)} € (${s.growth.pct.toFixed(1)}%)` : '')}</div></div>
    ${(() => {
      const tot = capBy.capital, pe = tot > 0 ? Math.round(capBy.eur / tot * 100) : 0;   // €-часть капитала; $-часть = остаток
      // Чувствительность к курсу: половина капитала в долларах — значит капитал в евро
      // ходит вместе с EURUSD. Показываем в подсказке, чтобы не плодить строк.
      const r = s.rate || d.rate || 1.08;
      const atRate = x => capBy.eur + capBy.usd / x;
      const sens = `при EURUSD ${r.toFixed(2)} капитал ${fmt(capBy.capital)} € · при ${(r * 1.1).toFixed(2)} — ${fmt(atRate(r * 1.1))} € · при ${(r * 0.9).toFixed(2)} — ${fmt(atRate(r * 0.9))} €`;
      return `<div class="card">${tileHead('КАПИТАЛ ПО ВАЛЮТАМ', 'валюта позиций',
        'тот же капитал, разложенный по валюте, в которой лежат позиции. ' + sens)}
      <div class="bignum">${`${fmt(capBy.usd)} $ <span style="font-size:14px;color:var(--muted)">· ${fmt(capBy.eur)} €</span>`}</div>
      <div class="meta">${`$ ${tot > 0 ? 100 - pe : 0}% · € ${pe}% капитала`}</div></div>`;
    })()}
  </div>
  <div class="viewtabs">
    ${FIN_SECTIONS
      .map(([k, l]) => `<span class="pill btn ${finSection === k ? 'ok' : ''}" data-fsec="${k}">${l}</span>`).join(' ')}
  </div>`;

  const show = k => finSection === 'all' || finSection === k;
  document.getElementById('screen-fin').innerHTML = head
    + (show('port') ? secPortfolio(d, s) : '')
    + (show('port') ? secIncome(d, s) : '')
    + (show('acc') ? secAccounts(d) : '')
    + (show('flow') ? renderBudget(d.budgetItems, d.rates) + secSpending(d) : '')
    + (show('debts') ? secDebts(d) : '')
    + (show('plans') ? secPlans(d) : '')
    + (show('plans') ? secBets(d, s) : '')
    + (show('fire') ? secFire(d, s) : '')
    + `<div class="footer-hint">Бивалютно: € и $ по курсу EURUSD. ⚡ — автоцена «количество × курс» (BTC, золото, SCHD/IVV/VHT). Ввод понимает «100k», «1.2m», даты — и 01.07.2026. Платежи и траты видны в календаре и радаре задач.</div>`;
  finFoldSections();
  bindFin();
}

function inlineVal(el, type, onSave) {
  const input = document.createElement('input');
  input.className = 'inlineedit';
  input.style.maxWidth = type === 'text' ? '220px' : (type === 'date' ? '150px' : '120px');
  input.placeholder = el.dataset.hint || el.textContent.trim();
  // подсказку в пустом поле не подставляем в ввод — иначе её приходится стирать руками
  if (type === 'text' && !el.dataset.hint) input.value = el.textContent.trim().replace(/^(усл: |\+.*)/, '');
  if (type === 'date') { input.type = 'date'; const c = el.textContent.trim(); if (/^\d{4}-\d{2}-\d{2}$/.test(c)) input.value = c; }
  el.replaceWith(input);
  input.focus(); if (type === 'text') input.select();
  let done = false;
  const save = async () => {
    if (done) return; done = true;
    const raw = input.value.trim();
    if (raw) {
      let v = raw;
      if (type === 'num') { v = parseNum(raw); if (v == null) { window.loadFin(); return; } }
      if (type === 'date') {
        let mm;
        if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) v = raw;
        else if ((mm = raw.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/)))
          v = `${mm[3]}-${mm[2].padStart(2, '0')}-${mm[1].padStart(2, '0')}`;
        else { alert('Дата: 2026-07-01 или 01.07.2026'); window.loadFin(); return; }
      }
      await onSave(v);
    }
    window.loadFin();
  };
  input.addEventListener('click', ev => ev.stopPropagation());
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter') save();
    if (ev.key === 'Escape') { done = true; window.loadFin(); }
  });
  input.addEventListener('blur', save);
}

// Переключатель-флаг у позиции. Сборка, не знающая колонку, молча отбросит поле и ответит
// 200 — кнопка выглядела бы сломанной. Поэтому перечитываем позицию и говорим, если не легло.
const findNode = (ns, id) => (ns || []).reduce((f, n) => f || (n.id === id ? n : findNode(n.children, id)), null);
async function toggleFlag(data, field, what) {
  const [id, on] = String(data).split(':');
  const want = on === '1' ? 0 : 1;
  const r = await finApi.patch('tgt', +id, { [field]: want });
  if (r && !r.ok) { alert(`Не сохранилось (${r.status}).`); return; }
  const node = findNode((await finApi.list()).targetPortfolio, +id);
  if (node && (node[field] ? 1 : 0) !== want)
    alert(`Не записалось: ${what}. Приложение собрано до этой правки бэкенда`
      + ' — пересобери в Xcode (⌘R), после этого запишется.');
  window.loadFin();
}

function bindFin() {
  const $ = id => document.getElementById(id);
  document.querySelectorAll('[data-fincur]').forEach(el =>
    el.addEventListener('click', () => {
      finCur = el.dataset.fincur;
      try { localStorage.finCur = finCur; } catch (e) { /* приватный режим */ }
      renderFin();
    }));
  document.querySelectorAll('[data-fsec]').forEach(el =>
    el.addEventListener('click', () => {
      finSection = el.dataset.fsec;
      try { localStorage.finSection = finSection; } catch (e) { /* приватный режим */ }
      renderFin();
    }));
  document.querySelectorAll('[data-fe]').forEach(el =>
    el.addEventListener('click', () => {
      const [ent, id, field, type] = el.dataset.fe.split(':');
      // цель хранится суммой; прежняя привязка к доле от суммы части при этом гасится
      const twin = ent === 'tgt' && field === 'target_value' ? 'target_pct' : null;
      inlineVal(el, type, async v => {
        const r = await finApi.patch(ent, +id, twin ? { [field]: v, [twin]: null } : { [field]: v });
        if (r && !r.ok) { alert(`Не сохранилось (${r.status}).`); return; }
        // patchCols на бэкенде перебирает только разрешённые колонки: поле, которого старая сборка
        // не знает, молча отбрасывается и возвращает 200. Поэтому проверяем, что значение реально легло.
        // Баланс счёта — единственное место, где расхождение с итогом сверху было бы незаметно:
        // проверяем, что значение реально легло в базу, а не отброшено по дороге.
        if (ent === 'accounts' && field === 'balance') {
          const acc = ((await finApi.list()).accounts || []).find(x => x.id === +id);
          if (acc && Math.abs((acc.balance ?? 0) - v) > 0.005)
            alert(`Баланс не сохранился: в базе ${fmt(acc.balance)}, вписано ${fmt(v)}.`
              + ' Похоже, приложение собрано до этой правки — пересобери в Xcode (⌘R).');
        }
        if (ent === 'move' && field === 'to_note') {
          const mv = ((await finApi.list()).targetMoves || []).find(x => x.id === +id);
          if (mv && (mv.to_note || '') !== v)
            alert('Подпись не сохранилась: приложение собрано до появления этого поля. Пересобери в Xcode (⌘R) — после этого запишется.');
        }
      });
    }));
  document.querySelectorAll('[data-rate]').forEach(el =>
    el.addEventListener('click', () => inlineVal(el, 'num', v => finApi.rateSet(el.dataset.rate, v))));
  // Глаз — единственный способ скрыть: он и гасит числа в шапке, и сворачивает все блоки.
  // Двух механизмов на одно действие быть не должно, иначе блок прячется дважды.
  // Верхняя кнопка — та же операция, что у блока, но сразу по всем: открыт хоть один — закрываем всё.
  $('finEye')?.addEventListener('click', () => {
    const anyOpen = [...document.querySelectorAll('#screen-fin .foldbody')].some(b => !b.hidden);
    finFoldSections(!anyOpen);
  });
  document.querySelectorAll('[data-pfold]').forEach(el =>
    el.addEventListener('click', e => {
      e.stopPropagation();
      const id = +el.dataset.pfold;
      portFold.has(id) ? portFold.delete(id) : portFold.add(id);
      savePortFold(); renderFin();
    }));
  // DnD портфеля: середина — вложить, края — поставить выше/ниже
  let pDrag = null;
  const pClear = () => document.querySelectorAll('.porttable tr.dropinto,.porttable tr.dropbefore,.porttable tr.dropafter')
    .forEach(x => x.classList.remove('dropinto', 'dropbefore', 'dropafter'));
  document.querySelectorAll('.porttable tr[data-pid]').forEach(tr => {
    tr.addEventListener('dragstart', () => { pDrag = +tr.dataset.pid; });
    tr.addEventListener('dragover', e => {
      if (pDrag == null || +tr.dataset.pid === pDrag) return;
      e.preventDefault();
      const r = tr.getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      tr.classList.remove('dropinto', 'dropbefore', 'dropafter');
      tr.classList.add(y < 0.3 ? 'dropbefore' : y > 0.7 ? 'dropafter' : 'dropinto');
    });
    tr.addEventListener('dragleave', () => tr.classList.remove('dropinto', 'dropbefore', 'dropafter'));
    tr.addEventListener('drop', async e => {
      e.preventDefault();
      const zone = tr.classList.contains('dropbefore') ? 'before'
        : tr.classList.contains('dropafter') ? 'after' : 'into';
      pClear();
      if (pDrag == null) return;
      const ent = 'tgt';   // дерево одно
      const url = zone === 'into'
        ? [`/api/fin/${ent}/${pDrag}/move`, { parent_id: +tr.dataset.pid }]
        : [`/api/fin/${ent}/${pDrag}/reorder`, { ref_id: +tr.dataset.pid, where: zone }];
      const r = await fetch(url[0], { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(url[1]) }).then(x => x.json());
      if (r.error) alert(r.error);
      pDrag = null;
      window.loadFin();
    });
    tr.addEventListener('dragend', pClear);
  });
  // пассивный доход: период/валюта/добавление
  document.querySelectorAll('[data-incper]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, cur] = el.dataset.incper.split(':');
      const next = { monthly: 'yearly', yearly: 'once', once: 'monthly' }[cur];
      await finApi.patch('income', +id, { period: next });
      window.loadFin();
    }));
  document.querySelectorAll('[data-inccur]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, cur] = el.dataset.inccur.split(':');
      await finApi.patch('income', +id, { currency: cur === '€' ? '$' : '€' });
      window.loadFin();
    }));
  document.querySelectorAll('[data-incrper]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, rp] = el.dataset.incrper.split(':');
      await finApi.patch('income', +id, { rate_period: rp === 'monthly' ? 'yearly' : 'monthly' });
      window.loadFin();
    }));
  document.querySelectorAll('[data-inctype]').forEach(el =>
    el.addEventListener('click', async () => {
      const cur = el.textContent.replace('＋ тип', '').trim();
      const next = ASSET_TYPES[(ASSET_TYPES.indexOf(cur) + 1) % ASSET_TYPES.length];
      await finApi.patch('income', +el.dataset.inctype, { asset_type: next });
      window.loadFin();
    }));
  $('incAdd')?.addEventListener('click', async () => {
    const name = $('incName').value.trim();
    if (!name) return;
    const principal = parseNum($('incPrincipal').value) ?? 0;
    const rate = parseNum($('incRate').value) ?? 0;
    await finApi.add('income', { name, asset_type: $('incType').value,
      principal, rate, rate_period: $('incRatePer').value,
      currency: $('incCur').value, period: 'monthly', amount: 0 });
    window.loadFin();
  });
  $('pfoldAll')?.addEventListener('click', () => {
    if (portFold.size) portFold.clear();
    else {
      const walk = it => { if (it.children.length) { portFold.add(it.id); it.children.forEach(walk); } };
      finData.portfolio.forEach(walk);
    }
    savePortFold(); renderFin();
  });
  document.querySelectorAll('[data-fcur]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, cur] = el.dataset.fcur.split(':');
      const ent = 'tgt';   // дерево одно
      await finApi.patch(ent, +id, { currency: cur === '€' ? '$' : '€' });
      window.loadFin();
    }));
  document.querySelectorAll('[data-fadd]').forEach(el =>
    el.addEventListener('click', async () => {
      const [kind, pid] = el.dataset.fadd.split(':');
      // блок верхнего уровня берём из поля, вложенные — промптом; parent_id пустой → null (корень), а не 0
      const name = kind === 'block' ? document.getElementById('fact_block')?.value.trim()
        : prompt(kind === 'section' ? 'Название раздела:' : 'Название актива:');
      if (name?.trim()) { await finApi.add('items', { parent_id: pid ? +pid : null, name: name.trim(), kind }); window.loadFin(); }
    }));
  document.querySelectorAll('[data-budadd]').forEach(el =>
    el.addEventListener('click', async () => {
      const dir = el.dataset.budadd;
      if (dir === 'income') {
        const amt = parseNum(document.getElementById('bud_inc_amt')?.value);
        if (amt == null) return;
        await finApi.add('budget', {
          name: document.getElementById('bud_inc_name')?.value.trim() || 'доход',
          amount: amt, direction: 'income',
          currency: document.getElementById('bud_inc_cur')?.value || '€',
          month: document.getElementById('bud_inc_month')?.value.trim() || '',
        });
      } else {
        const name = document.getElementById('bud_exp_name')?.value.trim();
        if (!name) return;
        await finApi.add('budget', {
          name, amount: parseNum(document.getElementById('bud_exp_amt')?.value) ?? 0,
          direction: 'expense', currency: document.getElementById('bud_exp_cur')?.value || '€',
        });
      }
      window.loadFin();
    }));
  document.querySelectorAll('[data-tgtadd]').forEach(el =>
    el.addEventListener('click', async () => {
      const [kindRaw, pid, side] = el.dataset.tgtadd.split(':');
      const kind = kindRaw === 'blockp' ? 'block' : kindRaw;          // старая разметка «блок в пассивы»
      const want = side || (kindRaw === 'blockp' ? 'use' : 'act');
      const name = kind === 'block' ? document.getElementById('tgt_block')?.value.trim()
        : prompt(kind === 'section' ? 'Название раздела:' : 'Название актива:');
      if (!name || !name.trim()) return;
      if (kind === 'block') await addTgtBlock(name.trim(), want);
      else await finApi.add('tgt', { kind, parent_id: pid ? +pid : null, name: name.trim() });
      window.loadFin();
    }));
  document.querySelectorAll('[data-hadd]').forEach(el =>
    el.addEventListener('click', async () => {
      const pid = el.dataset.hadd;
      const q = k => document.querySelector(`[data-h${k}="${pid}"]`);
      const name = q('name').value.trim();
      if (!name) return;
      await finApi.add('hist', { parent_id: pid === '' ? null : +pid, name,
        amount: parseNum(q('amt').value) ?? null, currency: q('cur').value });
      window.loadFin();
    }));
  document.querySelectorAll('[data-hsub]').forEach(el =>
    el.addEventListener('click', async () => {
      const name = prompt('Часть пункта (её сумма закрывает пункт):');
      if (!name || !name.trim()) return;
      const amt = parseNum(prompt('Сумма части:') ?? '');
      await finApi.add('hist', { parent_id: +el.dataset.hsub, name: name.trim(), amount: amt });
      window.loadFin();
    }));
  document.querySelectorAll('[data-hdel]').forEach(el =>
    el.addEventListener('click', async () => {
      await finApi.del('hist', +el.dataset.hdel);
      window.loadFin();
    }));
  document.querySelectorAll('[data-hoff]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, on] = el.dataset.hoff.split(':');
      await finApi.patch('hist', +id, { excluded: on === '1' ? 0 : 1 });
      window.loadFin();
    }));
  // Перетаскивание в «Истории»: середина группы — вложить пункт, края — поставить рядом.
  // Исключённая группа принимает пункты так же, как любая другая.
  let hDrag = null;
  const hClear = () => document.querySelectorAll('.histtable tr.dropinto,.histtable tr.dropbefore,.histtable tr.dropafter')
    .forEach(x => x.classList.remove('dropinto', 'dropbefore', 'dropafter'));
  document.querySelectorAll('.histtable tr[data-hrow]').forEach(tr => {
    const lvl = +tr.dataset.hlvl;   // 0 группа · 1 пункт · 2 подпункт
    tr.addEventListener('dragstart', e => {
      hDrag = { id: +tr.dataset.hrow, lvl: +tr.dataset.hlvl };
      e.dataTransfer.effectAllowed = 'move';
    });
    tr.addEventListener('dragover', e => {
      if (!hDrag || hDrag.id === +tr.dataset.hrow) return;
      if (hDrag.lvl === 0 && lvl !== 0) return;      // группу внутрь строки не кладём
      if (hDrag.lvl > 0 && lvl === 2) { /* к подпункту — только рядом */ }
      e.preventDefault();
      const r = tr.getBoundingClientRect();
      const y = (e.clientY - r.top) / r.height;
      tr.classList.remove('dropinto', 'dropbefore', 'dropafter');
      // середина группы или пункта — вложить внутрь; у подпункта вложения нет
      const into = hDrag.lvl > 0 && lvl < 2 && y >= 0.3 && y <= 0.7;
      tr.classList.add(into ? 'dropinto' : y < 0.5 ? 'dropbefore' : 'dropafter');
    });
    tr.addEventListener('dragleave', () => tr.classList.remove('dropinto', 'dropbefore', 'dropafter'));
    tr.addEventListener('drop', async e => {
      e.preventDefault();
      const zone = tr.classList.contains('dropinto') ? 'into'
        : tr.classList.contains('dropbefore') ? 'before' : 'after';
      hClear();
      if (!hDrag || hDrag.id === +tr.dataset.hrow) return;
      const dstOrd = +tr.dataset.hord || 0;
      // дробный ord: соседей не перенумеровываем, порядок всё равно верный
      const near = zone === 'before' ? dstOrd - 0.5 : dstOrd + 0.5;
      const body = hDrag.lvl === 0
        ? { ord: near }                                   // группа переезжает только между группами
        : zone === 'into'
          ? { parent_id: +tr.dataset.hrow, ord: 9999 }    // внутрь группы (пунктом) или пункта (подпунктом)
          : { parent_id: tr.dataset.hparent === '' ? null : +tr.dataset.hparent, ord: near };
      await finApi.patch('hist', hDrag.id, body);
      hDrag = null;
      window.loadFin();
    });
    tr.addEventListener('dragend', hClear);
  });
  document.querySelectorAll('[data-hcurtog]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, cur] = el.dataset.hcurtog.split(':');
      await finApi.patch('hist', +id, { currency: cur === '€' ? '$' : '€' });
      window.loadFin();
    }));
  document.querySelectorAll('#screen-fin [data-fold]').forEach(el =>
    el.addEventListener('toggle', () => {
      try { localStorage['fold_' + el.dataset.fold] = el.open ? '1' : '0'; } catch (e) { /* приватный режим */ }
    }));
  document.querySelectorAll('[data-saveput]').forEach(el =>
    el.addEventListener('click', async () => {
      const g = (finData.saveGoals || []).find(x => x.id === +el.dataset.saveput);
      if (!g) return;
      const inc = g.incomeMonth || 0;
      const sug = inc && g.pct_min != null ? Math.round(inc * g.pct_min / 100) : '';
      const v = parseNum(prompt(`Сколько откладываем в «${g.name}»?`
        + (inc ? `\nДоход за ${monthName(g.incomeYm)} ${fmt(inc)} € · ${g.pct_min}% = ${fmt(inc * g.pct_min / 100)} €`
               : `\nДоход за ${monthName(g.incomeYm)} не внесён`),
        String(sug)) ?? '');
      if (v == null) return;
      await fetch(`/api/fin/save/${g.id}/put`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: v }) });
      window.loadFin();
    }));
  document.querySelectorAll('[data-savedel]').forEach(el =>
    el.addEventListener('click', async () => {
      await finApi.del('savelog', +el.dataset.savedel);
      window.loadFin();
    }));
  document.querySelectorAll('[data-dgval]').forEach(el =>
    el.addEventListener('click', () => {
      const [id, base] = el.dataset.dgval.split(':');
      // база — «Сейчас» на момент правки: по ней потом видно, что главная сумма поменялась
      inlineVal(el, 'num', v => finApi.patch('tgt', +id, { digest_value: v, digest_base: base === '' ? 0 : +base }));
    }));
  document.querySelectorAll('[data-dgclr]').forEach(el =>
    el.addEventListener('click', async () => {
      await finApi.patch('tgt', +el.dataset.dgclr, { digest_value: null, digest_base: null });
      window.loadFin();
    }));
  // Доля цели: вписанное — доля в сумме целей своей части. Переводим её в сумму точной
  // формулой x = остальные × p/(1−p) и закрепляем цель суммой, чтобы показанный процент
  // и вписанный всегда совпадали.
  document.querySelectorAll('[data-fgoalpct]').forEach(el =>
    el.addEventListener('click', () => {
      const [id, others, base, rate, cur] = el.dataset.fgoalpct.split(':');
      inlineVal(el, 'num', async v => {
        const p = v / 100;
        if (!(p > 0) || p >= 0.995) {
          alert('Доля в целях — от 0 до 99%. «100%» значит «всё в одну позицию»: тогда сначала убери цели у остальных.');
          return;
        }
        const rest = +others;
        const eur = rest > 0.5 ? rest * p / (1 - p) : p * +base;   // первой цели в части делиться не с кем
        await finApi.patch('tgt', +id, { target_pct: null,
          target_value: Math.round((cur === '$' ? eur * +rate : eur) * 100) / 100 });
      });
    }));
  // ----- ставки на рост -----
  document.querySelectorAll('[data-betkind]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, kind] = el.dataset.betkind.split(':');
      await finApi.patch('bets', +id, { kind: BET_NEXT[kind] || 'invest' });
      window.loadFin();
    }));
  document.querySelectorAll('[data-betsure]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, conf] = el.dataset.betsure.split(':');
      await finApi.patch('bets', +id, { confidence: betSureNext(+conf) });
      window.loadFin();
    }));
  document.querySelectorAll('[data-betcur]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, cur] = el.dataset.betcur.split(':');
      await finApi.patch('bets', +id, { currency: cur === '€' ? '$' : '€' });
      window.loadFin();
    }));
  document.querySelectorAll('[data-betwon]').forEach(el =>
    el.addEventListener('click', async () => {
      // сколько принесла на самом деле — это и есть проверка ожиданий, поэтому спрашиваем
      const v = prompt('Сколько ставка принесла на самом деле? (в её валюте, можно 0)');
      if (v == null) return;
      const n = parseNum(v);
      await finApi.patch('bets', +el.dataset.betwon, { status: 'won', actual: n ?? 0 });
      window.loadFin();
    }));
  document.querySelectorAll('[data-betlost]').forEach(el =>
    el.addEventListener('click', async () => {
      await finApi.patch('bets', +el.dataset.betlost, { status: 'lost', actual: 0 });
      window.loadFin();
    }));
  document.querySelectorAll('[data-betopen]').forEach(el =>
    el.addEventListener('click', async () => {
      await finApi.patch('bets', +el.dataset.betopen, { status: 'open', actual: null });
      window.loadFin();
    }));
  document.querySelectorAll('[data-betdel]').forEach(el =>
    el.addEventListener('click', async () => {
      await finApi.del('bets', +el.dataset.betdel);
      window.loadFin();
    }));
  $('betAdd')?.addEventListener('click', async () => {
    const title = ($('betTitle')?.value || '').trim();
    if (!title) { alert('Назови ставку: что ты сделал, от чего ждёшь прироста.'); return; }
    const when = ($('betWhen')?.value || '').trim();
    await finApi.add('bets', { title, upside: parseNum($('betUp')?.value || ''),
      currency: $('betCur')?.value === '$' ? '$' : '€',
      confidence: parseNum($('betConf')?.value || '') ?? 50,
      horizon: /^\d{4}-\d{2}$/.test(when) ? when : null });
    window.loadFin();
  });
  document.querySelectorAll('[data-fdig]').forEach(el =>
    el.addEventListener('click', () => toggleFlag(el.dataset.fdig, 'digest', 'отметка в сведение капитала')));
  document.querySelectorAll('[data-fclosed]').forEach(el =>
    el.addEventListener('click', () => toggleFlag(el.dataset.fclosed, 'closed', 'замок на позиции')));
  // блок верхнего уровня переезжает между частями: активы ⇄ пассивы
  document.querySelectorAll('[data-fside]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, cur] = el.dataset.fside.split(':');
      await finApi.patch('tgt', +id, { side: SIDE_NEXT[cur][0] });
      window.loadFin();
    }));
  document.querySelectorAll('[data-monside]').forEach(el =>
    el.addEventListener('click', () => {
      localStorage.monSide = el.dataset.monside;
      monPath = [];   // части разные — путь провала из прошлой к новой не относится
      renderFin();
    }));
  // «↦ переложить» раскрывает форму строкой под позицией; повторный клик закрывает
  // Разрезы, провал внутрь и возврат по крошке
  document.querySelectorAll('[data-moncut]').forEach(el =>
    el.addEventListener('click', () => {
      monCut = localStorage.monCut = el.dataset.moncut;
      monPath = [];   // провал имеет смысл только внутри блоков — при смене разреза сбрасываем
      renderFin();
    }));
  document.querySelectorAll('[data-mondrill]').forEach(el =>
    el.addEventListener('click', () => { monPath = [...monPath, +el.dataset.mondrill]; renderFin(); }));
  document.querySelectorAll('[data-moncrumb]').forEach(el =>
    el.addEventListener('click', () => { monPath = monPath.slice(0, +el.dataset.moncrumb + 1); renderFin(); }));
  // Перетаскивание строк мониторинга: группировка на усмотрение пользователя.
  // Порядок живёт в localStorage — это вид, а не данные, и синхронизировать его между устройствами незачем.
  let catDrag = null;
  const catClear = () => document.querySelectorAll('.brow.dropbefore,.brow.dropafter')
    .forEach(x => x.classList.remove('dropbefore', 'dropafter'));
  document.querySelectorAll('.brow[draggable]').forEach(row => {
    row.addEventListener('dragstart', e => { catDrag = row.dataset.cat; e.dataTransfer.effectAllowed = 'move'; });
    row.addEventListener('dragover', e => {
      if (catDrag == null || row.dataset.cat === catDrag) return;
      e.preventDefault();
      const r = row.getBoundingClientRect();
      row.classList.remove('dropbefore', 'dropafter');
      row.classList.add((e.clientY - r.top) / r.height < 0.5 ? 'dropbefore' : 'dropafter');
    });
    row.addEventListener('dragleave', () => row.classList.remove('dropbefore', 'dropafter'));
    row.addEventListener('drop', e => {
      e.preventDefault();
      const after = row.classList.contains('dropafter');
      catClear();
      if (catDrag == null || row.dataset.cat === catDrag) return;
      // порядок задаём от того, что видно на экране: иначе строки без ручной позиции прыгали бы
      const shown = [...document.querySelectorAll('.brow[data-cat]')].map(x => x.dataset.cat);
      const next = shown.filter(c => c !== catDrag);
      next.splice(next.indexOf(row.dataset.cat) + (after ? 1 : 0), 0, catDrag);
      catOrder = next; saveCatOrder(); catDrag = null; renderFin();
    });
    row.addEventListener('dragend', () => { catClear(); catDrag = null; });
  });
  document.getElementById('catOrderReset')?.addEventListener('click', () => {
    catOrder = []; saveCatOrder(); renderFin();
  });
  // наведение связывает сектор бублика и строку мониторинга — цвет перестаёт быть единственной нитью
  document.querySelectorAll('[data-cat]').forEach(el => {
    const mark = on => document.querySelectorAll('[data-cat]').forEach(x => {
      if (x.dataset.cat === el.dataset.cat) x.classList.toggle('hi', on);
    });
    el.addEventListener('mouseenter', () => mark(true));
    el.addEventListener('mouseleave', () => mark(false));
  });
  document.querySelectorAll('[data-tgtmove]').forEach(el =>
    el.addEventListener('click', () => {
      const id = +el.dataset.tgtmove;
      tgtMove = tgtMove?.from === id ? null : { from: id, to: null, amount: null };
      renderFin();
    }));
  const mvRerender = (focusAmt) => {
    renderFin();
    if (!focusAmt) return;
    const a = document.getElementById('tgtMoveAmt');
    if (a) { a.focus(); a.setSelectionRange(a.value.length, a.value.length); }   // перерисовка не должна выбивать курсор
  };
  document.getElementById('tgtMoveTo')?.addEventListener('change', e => {
    tgtMove.spend = e.target.value === 'spend';
    tgtMove.to = tgtMove.spend ? null : +e.target.value;
    renderFin();
  });
  document.getElementById('tgtMoveNote')?.addEventListener('input', e => { tgtMove.note = e.target.value; });
  document.getElementById('tgtMoveAmt')?.addEventListener('input', e => { tgtMove.amount = parseNum(e.target.value); mvRerender(true); });
  document.querySelectorAll('[data-mvq]').forEach(el =>
    el.addEventListener('click', () => { tgtMove.amount = +el.dataset.mvq; mvRerender(true); }));
  document.getElementById('tgtMoveCancel')?.addEventListener('click', () => { tgtMove = null; renderFin(); });
  document.getElementById('tgtMoveGo')?.addEventListener('click', async () => {
    if (!(tgtMove.amount > 0)) return;
    if (tgtMove.spend) {
      const note = (document.getElementById('tgtMoveNote')?.value || '').trim();
      if (!note) { alert('Впиши, на что тратим — иначе в списке будет непонятная строка'); return; }
      await finApi.add('move', { from_id: tgtMove.from, to_id: null, amount: tgtMove.amount, to_note: note });
      tgtMove = null; window.loadFin(); return;
    }
    const to = tgtMove.to ?? +document.getElementById('tgtMoveTo')?.value;
    if (!to) return;
    await finApi.add('move', { from_id: tgtMove.from, to_id: to, amount: tgtMove.amount });
    tgtMove = null;
    window.loadFin();
  });
  document.querySelectorAll('[data-movedel]').forEach(el =>
    el.addEventListener('click', async () => { await finApi.del('move', +el.dataset.movedel); window.loadFin(); }));
  document.querySelectorAll('[data-findel]').forEach(el =>
    el.addEventListener('click', async () => {
      const [ent, id] = el.dataset.findel.split(':');
      if (confirm('Удалить запись (с вложенными, если есть)?')) { await finApi.del(ent, +id); window.loadFin(); }
    }));
  document.querySelectorAll('[data-stepdone]').forEach(el =>
    el.addEventListener('click', async () => {
      const st = finData.steps.find(x => x.id === +el.dataset.stepdone);
      await finApi.patch('steps', st.id, { status: st.status === 'done' ? 'planned' : 'done' });
      window.loadFin();
    }));
  document.querySelectorAll('[data-steptask]').forEach(el =>
    el.addEventListener('click', async () => {
      const r = await finApi.toTask(+el.dataset.steptask);
      if (r.error) alert(r.error);
      window.loadFin();
    }));
  document.querySelectorAll('[data-stepopen]').forEach(el =>
    el.addEventListener('click', () => window.openNode(+el.dataset.stepopen)));
  document.querySelectorAll('[data-oblpay]').forEach(el =>
    el.addEventListener('click', async () => { await finApi.pay(+el.dataset.oblpay); window.loadFin(); }));
  document.querySelectorAll('[data-obldt]').forEach(el =>
    el.addEventListener('click', async e => {   // дата + время платежа (как срок задачи)
      e.stopPropagation();
      const cur = (el.textContent.trim().match(/^\d{4}-\d{2}-\d{2}/) || [null])[0];
      const curTime = /^\d{2}:\d{2}$/.test(el.dataset.obltime || '') ? el.dataset.obltime : '';
      const v = await window.pickDate(cur, { title: 'Дата и время платежа', withTime: true, time: curTime });
      if (v === undefined) return;
      await fetch('/api/fin/obligations/' + el.dataset.obldt, { method: 'PATCH',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ next_date: v.date || null, due_time: v.date ? (v.time || null) : null }) });
      window.loadFin();
    }));
  // займы, типы, автоцена
  document.querySelectorAll('[data-loanflag]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, cur] = el.dataset.loanflag.split(':');
      await finApi.patch('items', +id, { is_loan: cur === '1' ? 0 : 1 });
      window.loadFin();
    }));
  document.querySelectorAll('[data-ftype]').forEach(el =>
    el.addEventListener('click', () => {
      const id = +el.dataset.ftype;
      const ent = 'tgt';   // дерево одно
      const sel = document.createElement('select');
      sel.innerHTML = '<option value="">— тип актива —</option>'
        + ATYPES.map(t => `<option>${t}</option>`).join('') + '<option value="__none">убрать тип</option>';
      el.replaceWith(sel);
      sel.focus();
      sel.addEventListener('change', async () => {
        await finApi.patch(ent, id, { asset_type: sel.value === '__none' ? null : (sel.value || null) });
        window.loadFin();
      });
      sel.addEventListener('blur', () => window.loadFin());
    }));
  document.querySelectorAll('[data-fregion]').forEach(el =>
    el.addEventListener('click', () => {
      const id = +el.dataset.fregion;
      const ent = 'tgt';   // дерево одно
      const sel = document.createElement('select');
      sel.innerHTML = '<option value="">— регион —</option>'
        + REGIONS.map(r => `<option>${r}</option>`).join('') + '<option value="__none">убрать</option>';
      el.replaceWith(sel);
      sel.focus();
      sel.addEventListener('change', async () => {
        await finApi.patch(ent, id, { region: sel.value === '__none' ? null : (sel.value || null) });
        window.loadFin();
      });
      sel.addEventListener('blur', () => window.loadFin());
    }));
  const finEnt = () => 'tgt';   // дерево одно
  // Количество принимаем текстом: золото вписывают граммами («50 г»), а хранится оно в унциях
  document.querySelectorAll('[data-fqty]').forEach(el =>
    el.addEventListener('click', () => {
      const [id, sym] = el.dataset.fqty.split(':');
      inlineVal(el, 'text', v => {
        const q = parseQty(v, sym);
        if (q == null) { alert(isMassSym(sym) ? 'Не понял сколько: напиши «50 г» или «1.6 oz».' : 'Нужно число.'); return; }
        return finApi.patch(finEnt(), +id, { qty: q });
      });
    }));
  document.querySelectorAll('[data-frate]').forEach(el =>
    el.addEventListener('click', () => {
      const id = +el.dataset.frate;
      const sel = document.createElement('select');
      sel.innerHTML = '<option value="">— тикер автоцены —</option>'
        + RSYMS.map(t => `<option>${t}</option>`).join('') + '<option value="__none">убрать автоцену</option>';
      el.replaceWith(sel);
      sel.focus();
      sel.addEventListener('change', async () => {
        if (sel.value === '__none') await finApi.patch(finEnt(), id, { rate_symbol: null, qty: null });
        else if (sel.value) {
          const raw = prompt(isMassSym(sel.value)
            ? 'Сколько золота? «50 г» или «1.6 oz» — без единицы считаю граммами:'
            : `Количество (${sel.value}):`);
          if (raw == null) { window.loadFin(); return; }                       // отменили — не трогаем
          const q = String(raw).trim() === '' ? null : parseQty(raw, sel.value);   // пусто — тикер без количества
          if (q == null && String(raw).trim() !== '') {
            alert(isMassSym(sel.value) ? 'Не понял сколько: напиши «50 г» или «1.6 oz».' : 'Нужно число.');
            window.loadFin(); return;
          }
          await finApi.patch(finEnt(), id, { rate_symbol: sel.value, qty: q });
          // курса ещё нет — подтягиваем сразу, чтобы автоцена посчиталась
          const known = finData.rates.find(r => r.symbol === sel.value)?.price;
          if (!known) await finApi.ratesRefresh().catch(() => {});
        }
        window.loadFin();
      });
      sel.addEventListener('blur', () => window.loadFin());
    }));
  // долги
  document.querySelectorAll('[data-ddir]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, dir] = el.dataset.ddir.split(':');
      await finApi.patch('debts', +id, { direction: dir === 'i_owe' ? 'owed_to_me' : 'i_owe' });
      window.loadFin();
    }));
  document.querySelectorAll('[data-dcur]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, cur] = el.dataset.dcur.split(':');
      await finApi.patch('debts', +id, { currency: cur === '€' ? '$' : '€' });
      window.loadFin();
    }));
  $('dbAdd')?.addEventListener('click', async () => {
    if (!$('dbName').value.trim()) return;
    await finApi.add('debts', { name: $('dbName').value.trim(), direction: $('dbDir').value,
      amount: parseNum($('dbAmount').value) ?? 0, currency: $('dbCur').value,
      due_date: /^\d{4}-\d{2}-\d{2}$/.test($('dbDate').value) ? $('dbDate').value : null });
    window.loadFin();
  });
  // расходы
  const shiftYm = (ym, dd) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + dd, 1)).toISOString().slice(0, 7); };
  $('txPrev')?.addEventListener('click', () => { finTxMonth = shiftYm(finTxMonth, -1); window.loadFin(); });
  $('txNext')?.addEventListener('click', () => { finTxMonth = shiftYm(finTxMonth, 1); window.loadFin(); });
  $('monefyToggle')?.addEventListener('click', () => { showMonefy = !showMonefy; renderFin(); });
  $('txBudget')?.addEventListener('click', async () => {
    const v = prompt('Базовый минимум на месяц, € (еда, быт, обязательные траты):', finData.budget ?? '');
    if (v == null) return;
    const n = parseNum(v);
    await fetch('/api/setting', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: 'monthly_budget', value: n ?? '' }) });
    window.loadFin();
  });
  $('monefyGo')?.addEventListener('click', async () => {
    const csv = $('monefyCsv').value;
    if (!csv.trim()) return;
    const r = await finApi.monefy(csv);
    alert(r.error ? r.error : `Импортировано транзакций: ${r.imported}`);
    showMonefy = false;
    window.loadFin();
  });
  $('txAdd')?.addEventListener('click', async () => {
    const amount = parseNum($('txAmount').value);
    if (amount == null) return;
    await finApi.add('tx', { date: /^\d{4}-\d{2}-\d{2}$/.test($('txDate').value) ? $('txDate').value : undefined,
      direction: $('txDir').value, category: $('txCat').value.trim() || 'прочее',
      amount, note: $('txNote').value.trim() });
    window.loadFin();
  });
  // прогнозы
  document.querySelectorAll('[data-fcres]').forEach(el =>
    el.addEventListener('click', async () => {
      const [id, out] = el.dataset.fcres.split(':');
      await fetch(`/api/fin/forecasts/${id}/resolve`, { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ outcome: out === '1' }) });
      window.loadFin();
    }));
  document.querySelectorAll('[data-fcdel]').forEach(el =>
    el.addEventListener('click', async () => {
      if (confirm('Удалить прогноз?')) {
        await fetch('/api/fin/forecasts/' + el.dataset.fcdel, { method: 'DELETE' });
        window.loadFin();
      }
    }));
  $('fcAdd')?.addEventListener('click', async () => {
    const statement = $('fcText').value.trim();
    if (!statement) return;
    await fetch('/api/fin/forecasts', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ statement, confidence: parseInt($('fcConf').value, 10) || 50,
        due_date: /^\d{4}-\d{2}-\d{2}$/.test($('fcDue').value) ? $('fcDue').value : null }) });
    window.loadFin();
  });
  // FIRE и макро
  document.querySelectorAll('[data-fireset]').forEach(el =>
    el.addEventListener('click', () => inlineVal(el, 'num', async v => { await finApi.fire({ [el.dataset.fireset]: v }); })));
  $('mcAdd')?.addEventListener('click', async () => {
    if (!$('mcThesis').value.trim()) return;
    await finApi.macroAdd({ phase: $('mcPhase').value, thesis: $('mcThesis').value.trim() });
    window.loadFin();
  });
  document.querySelectorAll('[data-mcdel]').forEach(el =>
    el.addEventListener('click', async () => {
      if (confirm('Удалить запись из истории тезисов?')) { await finApi.macroDel(+el.dataset.mcdel); window.loadFin(); }
    }));
  // прочее
  $('finUndo')?.addEventListener('click', async () => {
    const r = await finApi.undo();
    if (r.error) alert(r.error);
    window.loadFin();
  });
  $('ratesRefresh')?.addEventListener('click', async () => {
    $('ratesRefresh').textContent = '…';
    const r = await finApi.ratesRefresh();
    if (r.error) alert(r.error);
    else if (r.errors?.length && r.rates?.some(x => x.price == null))
      alert('Часть курсов не обновилась:\n' + r.errors.join('\n'));
    window.loadFin();
  });
  $('accAdd')?.addEventListener('click', async () => {
    if (!$('accName').value.trim()) return;
    await finApi.add('accounts', { name: $('accName').value.trim(), type: $('accType').value,
      currency: $('accCur').value, balance: parseNum($('accBal').value) ?? 0 });
    window.loadFin();
  });
  $('stAdd')?.addEventListener('click', async () => {
    if (!$('stTitle').value.trim()) return;
    await finApi.add('steps', { kind: $('stKind').value, title: $('stTitle').value.trim() });
    window.loadFin();
  });
  $('obAdd')?.addEventListener('click', async () => {
    if (!$('obName').value.trim()) return;
    await finApi.add('obligations', { kind: $('obKind').value, name: $('obName').value.trim(),
      amount: parseNum($('obAmount').value) ?? 0, period: $('obPeriod').value, currency: '€',
      next_date: /^\d{4}-\d{2}-\d{2}$/.test($('obDate').value) ? $('obDate').value : null });
    window.loadFin();
  });
}
