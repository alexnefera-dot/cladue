/* «Сегодня» — по макету: месяц активности · рутины · задачи дня · события · люди · зоны · движение */
let tdData = null;

// Активна ли рутина сегодня по расписанию дней (ISO Пн=1..Вс=7; пусто/daily = каждый день).
// Самодостаточно — не зависит от загрузки life.js, иначе фильтр дней мог отключаться и показывать ВСЕ рутины.
function tdRoutineToday(days) {
  if (window.rtActiveToday) return window.rtActiveToday(days);
  if (!days || days === 'daily') return true;
  const set = days === 'workdays' ? new Set([1, 2, 3, 4, 5])
    : new Set(String(days).split(',').map(s => +s.trim()).filter(n => n >= 1 && n <= 7));
  if (!set.size) return true;
  return set.has((new Date().getDay() + 6) % 7 + 1);
}

const tdApi = {
  get: () => fetch('/api/today').then(r => r.json()),
  toggle: id => fetch(`/api/nodes/${id}/toggle`, { method: 'POST' }),
  routineCheck: id => fetch(`/api/routines/${id}/check`, { method: 'POST' }),
  contacted: id => fetch(`/api/people/${id}/contacted`, { method: 'POST' }),
  add: b => fetch('/api/nodes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }),
  setSetting: (key, value) => fetch('/api/setting', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, value }) }),
  setCheckin: (mood, note) => fetch('/api/track/checkin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mood, note }) }),
  practiceLog: id => fetch(`/api/psy/practices/${id}/log`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ note: '' }) }),
  metricVal: (id, value) => fetch(`/api/track/metrics/${id}/value`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value }) }),
};

const tesc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const WD = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const MON = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

const TDSPH_COL = ['var(--green)', 'var(--red)', 'var(--amber)', 'var(--violet)', 'var(--blue)', 'var(--nav)'];
// метка типа записи в списках дня (task/без типа — без метки, это обычная задача)
const TD_KIND_LABEL = { decision: 'решение', question: 'вопрос', idea: 'идея', worry: 'тревога', principle: 'принцип' };
window.loadToday = async function () {
  let d, sph = [], rest = [], psy = {}, finx = {};
  [d, sph, rest, psy, finx] = await Promise.all([
    tdApi.get().catch(e => ({ error: String(e) })),
    fetch('/api/spheres').then(r => r.json()).then(x => Array.isArray(x) ? x : []).catch(() => []),
    fetch('/api/rest').then(r => r.json()).then(x => (x && x.ideas) ? x : { ideas: Array.isArray(x) ? x : [], log: [] }).catch(() => ({ ideas: [], log: [] })),
    fetch('/api/psy').then(r => r.json()).catch(() => ({})),
    fetch('/api/fin').then(r => r.json()).catch(() => ({})),
  ]);
  // План недели берём из той же ленты, что календарь. Неделя может лечь на два месяца —
  // тогда тянем оба и склеиваем, иначе половина дней окажется пустой.
  const wkStart = tdWeekStart();
  const months = [...new Set([0, 6].map(k => {
    const x = new Date(wkStart); x.setDate(x.getDate() + k); return tdIso(x).slice(0, 7);
  }))];
  window.tdWeek = (await Promise.all(months.map(m =>
    fetch('/api/calendar?month=' + m).then(r => r.json()).then(x => x.items || []).catch(() => []))))
    .flat();
  window.tdSpheres = sph; window.tdRestData = rest; window.tdRestList = rest.ideas;
  window.tdPracticeList = Array.isArray(psy.practices) ? psy.practices : [];
  window.tdFin = finx || {};
  const el = document.getElementById('screen-today');
  // не белый экран: если /api/today не отдал нормальные данные — показываем причину
  if (!d || d.error || !d.progress || !Array.isArray(d.routines)) {
    if (el) el.innerHTML = `<h2 style="margin-bottom:8px">Сегодня</h2>
      <div class="card" style="color:var(--red)">Не удалось загрузить «Сегодня».<br>
      <span class="meta">${tesc(d && d.error ? d.error : 'нет данных от /api/today')}</span></div>`;
    return;
  }
  tdData = d;
  try { renderToday(); }
  catch (e) {
    if (el) el.innerHTML = `<h2 style="margin-bottom:8px">Сегодня</h2>
      <div class="card" style="color:var(--red)">Ошибка отрисовки: <span class="meta">${tesc(String(e && e.message || e))}</span></div>`;
  }
};
// Блок «Кайф»: не список, а три вещи — что сделать сегодня, чем давно не занимался
// и сколько раз отдыхал на неделе. Виды нужны, чтобы видеть перекос: «восстановиться»
// набирается само, а «играть» без напоминания не случается никогда.
const REST_KINDS = [
  ['play', '🧒', 'играть'], ['restore', '😴', 'восстановиться'], ['people', '👥', 'люди'],
  ['create', '🎨', 'творить'], ['trip', '🌍', 'вылазка'], ['couple', '💞', 'вдвоём'],
];
// Набор идей — это контент, а не логика, поэтому он живёт во фронте: список правится
// и приезжает без пересборки. Дубли отсекаем по тексту здесь же. [текст, вид, когда, минуты]
const REST_PACK = [
  ['КС или катка: 40–60 минут по таймеру и без «ещё одну»', 'play', 'weekday', 50],
  ['Дэмку разобрать или aim_botz — ради движения рук', 'play', 'weekday', 30],
  ['Старая игра из детства на эмуляторе', 'play', 'weekday', 40],
  ['Покататься на Мазде вечером без цели', 'play', 'weekday', 40],
  ['Дурацкое видео, выбранное заранее', 'play', 'weekday', 15],
  ['Длинная сессия CS без чувства вины', 'play', 'weekend', 180],
  ['Картинг', 'play', 'weekend', 120],
  ['Стрельбище', 'play', 'weekend', 120],
  ['Серпантины на Мазде полдня', 'play', 'weekend', 240],
  ['Зал в удовольствие вместо программы — потягать, что хочется', 'play', 'weekend', 90],
  ['20 минут тишины без телефона', 'restore', 'weekday', 20],
  ['Дневной сон 20 минут', 'restore', 'weekday', 20],
  ['Горячий душ не спеша', 'restore', 'weekday', 25],
  ['Растяжка после зала', 'restore', 'weekday', 15],
  ['Прогулка без цели и без наушников', 'restore', 'weekday', 30],
  ['Кофеин до полудня', 'restore', 'weekday', null],
  ['Термалка — их рядом полно и это дёшево', 'restore', 'weekend', 180],
  ['Сауна', 'restore', 'weekend', 120],
  ['Массаж', 'restore', 'weekend', 90],
  ['Выспаться без будильника — один раз, а не два', 'restore', 'weekend', null],
  ['День без auto.ria и без подсчёта портфеля', 'restore', 'weekend', null],
  ['Анализы: ферритин, железо, D, B12, ТТГ, Т4', 'restore', 'global', null],
  ['Найти терапевта под ГТР', 'restore', 'global', null],
  ['Позвонить другу просто так, а не по вопросу', 'people', 'weekday', 20],
  ['Катка в голосовом — это тоже общение', 'people', 'weekday', 60],
  ['Ужин без телефонов', 'people', 'weekday', 60],
  ['Кофе с кем-то и ни слова про квартиры, растаможку и переборы', 'people', 'weekday', 45],
  ['Спортзал с напарником', 'people', 'weekday', 90],
  ['Написать тому, с кем не общался полгода', 'people', 'weekday', 10],
  ['Позвать гостей или пойти в гости', 'people', 'weekend', 180],
  ['Час с близкими без дел и планов', 'people', 'weekend', 60],
  ['Шашлык', 'people', 'weekend', 180],
  ['Встретиться с кем-то из своих, кто осел рядом', 'people', 'weekend', 120],
  ['Разговор, где ты не решаешь чужой вопрос и никого не тянешь', 'people', 'weekend', 60],
  ['20 минут музыки целиком, а не фоном', 'create', 'weekday', 20],
  ['Три строчки в стол о том, что в голове', 'create', 'weekday', 10],
  ['Набросать идею проекта без обязательства её делать', 'create', 'weekday', 25],
  ['Повозиться с железом или настройками ПК ради процесса', 'create', 'weekday', 45],
  ['Приготовить блюдо, которого не готовил', 'create', 'weekend', 60],
  ['Помыть и вылизать машину руками, а не на мойке', 'create', 'weekend', 90],
  ['Починить или доделать что-то по дому', 'create', 'weekend', 120],
  ['Поснимать в поездке', 'create', 'weekend', 60],
  ['Разобрать старые фото', 'create', 'weekend', 60],
  ['Другой маршрут домой', 'trip', 'weekday', 20],
  ['Район, где не был', 'trip', 'weekday', 40],
  ['Кофе не в привычном месте', 'trip', 'weekday', 30],
  ['Вечером к воде на полчаса', 'trip', 'weekday', 30],
  ['Татры или любой холм, где видно далеко', 'trip', 'weekend', 300],
  ['60–80 км по серпантинам без цели', 'trip', 'weekend', 180],
  ['Соседний город на день без плана и без брони', 'trip', 'weekend', 300],
  ['Замок по дороге', 'trip', 'weekend', 120],
  ['Дунай или озеро', 'trip', 'weekend', 180],
  ['Ночёвка одну ночь где-то рядом', 'trip', 'weekend', null],
  ['Массаж друг другу — по очереди, без спешки', 'couple', 'weekday', 30],
  ['Душ вдвоём', 'couple', 'weekday', 20],
  ['Свидание дома: ужин, свечи, телефоны в другой комнате', 'couple', 'weekday', 90],
  ['Лечь раньше вместе — не спать, а побыть', 'couple', 'weekday', 40],
  ['Обняться и помолчать десять минут', 'couple', 'weekday', 10],
  ['Целоваться так, будто всё только начинается', 'couple', 'weekday', 10],
  ['Спросить, чего хочется — и правда послушать', 'couple', 'weekday', 20],
  ['Близость без спешки и без плана', 'couple', 'weekend', 90],
  ['Вечер только вдвоём: без гостей, без экранов', 'couple', 'weekend', 180],
  ['Завтрак в постели и никуда не вставать', 'couple', 'weekend', 90],
  ['Ванна вдвоём', 'couple', 'weekend', 45],
  ['Ночь в отеле неподалёку', 'couple', 'weekend', null],
  ['Поговорить о желаниях: что хотим попробовать', 'couple', 'weekend', 60],
  ['Свидание как в начале: новое место, только вдвоём', 'couple', 'weekend', 150],
];
const REST_GOAL = { weekday: 3, weekend: 2 };   // мягкая цель на неделю: не сгорает, не штрафует
const restKind = k => REST_KINDS.find(x => x[0] === k) || REST_KINDS[1];

function tdRest() {
  const data = window.tdRestData || { ideas: [], log: [] };
  const all = data.ideas || [], log = data.log || [];
  const today = data.today || tdIso(new Date());
  const wkEnd = [0, 6].includes(new Date().getDay());
  const ctx = wkEnd ? 'weekend' : 'weekday', ctxLabel = wkEnd ? 'выходные' : 'будни';
  const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

  // сколько дней молчит каждый вид: пустой сегмент и есть сигнал про перекос
  const byKind = {};
  REST_KINDS.forEach(([k]) => byKind[k] = { n: 0, last: null });
  log.forEach(l => { const b = byKind[l.kind]; if (!b) return; b.n++; if (!b.last || l.date > b.last) b.last = l.date; });
  const silent = REST_KINDS
    .map(([k, ico, name]) => ({ k, ico, name, since: byKind[k].last ? days(byKind[k].last, today) : 99 }))
    .sort((a, b) => b.since - a.since)[0];

  // Подбор на сегодня — случайный, но не равномерный: чем дольше не делал, тем выше шанс,
  // а длинное в будни почти не выпадает. Один слот отдаём молчащему виду, иначе «играть»
  // никогда не выиграет у пяти вариантов «восстановиться».
  const pool = all.filter(r => r.scope === ctx || r.scope === 'global');
  const weight = r => Math.max(1, r.last_at ? days(r.last_at, today) : 30)
    * (ctx === 'weekday' && (r.mins || 0) > 60 ? 0.15 : 1);
  const takeOne = arr => {
    const tot = arr.reduce((a, r) => a + weight(r), 0);
    let x = Math.random() * tot;
    for (const r of arr) { x -= weight(r); if (x <= 0) return r; }
    return arr[arr.length - 1];
  };
  const roll = () => {
    const out = [];
    const silentPool = pool.filter(r => r.kind === silent.k);
    if (silent.since > 3 && silentPool.length) out.push(takeOne(silentPool));
    while (out.length < 3) {
      const left = pool.filter(r => !out.includes(r));
      if (!left.length) break;
      // второй и третий — из ещё не выпавших видов, чтобы карточки не были однотипными
      const fresh = left.filter(r => !out.some(o => o.kind === r.kind));
      out.push(takeOne(fresh.length ? fresh : left));
    }
    return out;
  };
  // выпавшее держим до конца дня: иначе тройка прыгала бы после каждой отметки
  let saved = null;
  try { saved = JSON.parse(localStorage.restPick || 'null'); } catch (e) { saved = null; }
  let pick = (saved && saved.date === today ? saved.ids : []).map(id => pool.find(r => r.id === id)).filter(Boolean);
  if (pick.length < Math.min(3, pool.length)) {
    pick = roll();
    try { localStorage.restPick = JSON.stringify({ date: today, ids: pick.map(r => r.id) }); } catch (e) { /* приватный режим */ }
  }

  // неделя: точки по дням, цель мягкая — просто видно, сколько было
  const wk = tdWeekStart(), dots = [];
  let doneWeek = 0;
  for (let i = 0; i < 7; i++) {
    const d = new Date(wk); d.setDate(wk.getDate() + i);
    const iso = tdIso(d), was = log.some(l => l.date === iso);
    if (was) doneWeek++;
    dots.push(`<i class="restdot${was ? ' on' : ''}${iso === today ? ' now' : ''}" title="${iso}"></i>`);
  }
  const goal = REST_GOAL.weekday + REST_GOAL.weekend;
  const quiet = log.length && days(log[log.length - 1].date, today) >= 3 ? days(log[log.length - 1].date, today) : 0;

  const card = r => {
    const [, ico, name] = restKind(r.kind);
    const ago = r.last_at ? (r.last_at === today ? 'сегодня' : `${days(r.last_at, today)} дн. назад`) : 'ни разу';
    return `<div class="restcard${r.done_today ? ' done' : ''}">
      <div class="restt">${ico} ${tesc(r.text)}
        <span class="rowbtn del" data-restdel="${r.id}" title="убрать идею из списка">✕</span></div>
      <div class="meta">${name}${r.mins ? ` · ${r.mins} мин` : ''} · ${ago}</div>
      <span class="pill btn ${r.done_today ? 'ok' : ''}" data-restdone="${r.id}">${r.done_today ? '✓ отдохнул' : '✓ сделал'}</span>
    </div>`;
  };
  const row = r => `<div class="task${r.done_today ? ' restdone' : ''}">
    <span class="pill btn" data-restkind="${r.id}:${r.kind || 'restore'}" title="вид отдыха — клик">${restKind(r.kind)[1]} ${restKind(r.kind)[2]}</span>
    <span class="t">${tesc(r.text)}</span>
    <span class="meta">${r.mins ? r.mins + ' мин' : ''}</span>
    <span class="pill btn" data-restscope="${r.id}:${r.scope}" title="когда — клик">${r.scope === 'global' ? 'глобально' : r.scope === 'weekend' ? 'выходные' : 'будни'}</span>
    <span class="pill btn ${r.done_today ? 'ok' : ''}" data-restdone="${r.id}" title="${r.done_today ? 'снять отметку за сегодня' : 'отметить: отдохнул этим сегодня'}">${r.done_today ? '✓ сегодня' : '✓'}</span>
    <span class="rowbtn del" data-restdel="${r.id}" title="удалить идею">✕</span></div>`;

  return `<div class="sec">🌿 Кайф · ${ctxLabel} <span class="muted" style="font-weight:400">· отдых не догоняют, его планируют</span></div>
    <div class="card">
      ${quiet ? `<div class="restquiet">${quiet} дн. без отдыха — возьми самое короткое</div>` : ''}
      <div class="restcards">${pick.length ? pick.map(card).join('')
        : `<div class="empty">добавь, чем восстановишься в ${ctxLabel} ↓</div>`}</div>
      ${pool.length > 3 ? `<div style="margin:2px 0 8px"><span class="pill btn" id="tdRestDice"
        title="перебросить: выпадет другая тройка из ${pool.length} идей на ${ctxLabel}">🎲 другие варианты</span></div>` : ''}
      <div class="restbal">
        ${REST_KINDS.map(([k, ico, name]) => {
          const b = byKind[k], since = b.last ? days(b.last, today) : null;
          return `<span class="restseg${b.n ? '' : ' zero'}" title="${name}: ${b.n} раз за 14 дней${since != null ? `, последний ${since} дн. назад` : ', ни разу'}">
            ${ico} <b>${b.n}</b></span>`;
        }).join('')}
        <span class="meta" style="margin-left:auto">${silent.since > 3 ? `${silent.ico} ${silent.name} — ${silent.since > 90 ? 'ни разу' : silent.since + ' дн. молчит'}` : 'виды в балансе'}</span>
      </div>
      <div class="restweek"><span class="meta">неделя</span>${dots.join('')}
        <span class="meta">${doneWeek} из ${goal}${doneWeek >= goal ? ' · норма' : ''}</span></div>
      <details class="restpool">
        <summary class="meta">все идеи · ${all.length}</summary>
        ${all.map(row).join('') || '<div class="empty">пусто</div>'}
        <div class="task finadd" style="margin-top:6px">
          <input id="tdRestInput" placeholder="＋ способ отдохнуть / кайфануть">
          <select id="tdRestKind">${REST_KINDS.map(([k, ico, name]) => `<option value="${k}">${ico} ${name}</option>`).join('')}</select>
          <input id="tdRestMins" placeholder="мин" style="width:60px">
          <select id="tdRestScope"><option value="weekday"${ctx === 'weekday' ? ' selected' : ''}>будни</option><option value="weekend"${ctx === 'weekend' ? ' selected' : ''}>выходные</option><option value="global">глобально</option></select>
          <span class="pill btn ok" id="tdRestAdd">＋</span>
        </div>
        <div style="margin-top:4px"><span class="pill btn" id="tdRestSeed"
          title="добавит недостающие идеи по всем видам; заведённые не продублируются">＋ набор идей</span></div>
      </details>
    </div>`;
}

// эмодзи-иконка сферы по названию (автоподбор по ключевым словам)
function sphEmoji(name) {
  const n = (name || '').toLowerCase();
  const map = [
    [/здоров|спорт|тел[оа]|фитнес|трениров|питани|диет/, '💪'],
    [/финанс|деньг|капитал|инвест|бюджет|доход|богат/, '💰'],
    [/семь|дет[ие]|родител|жен[аы]|муж|брак/, '👨‍👩‍👧'],
    [/социал|друз|общени|связи|нетворк/, '👥'],
    [/дом|быт|жиль|квартир|ремонт|уют/, '🏠'],
    [/психолог|майндсет|ментал|эмоци|тревог|осознан|медитац/, '🧠'],
    [/работ|карьер|бизнес|дел[оа]|проект|професс/, '💼'],
    [/будущ|перспектив|план|мечт|визи|стратег/, '🔭'],
    [/отдых|хобби|кайф|развлеч|досуг|восстанов/, '🌴'],
    [/развит|обучен|учеб|знани|образ|навык|курс|рост/, '📚'],
    [/духов|смысл|вера|ценност/, '🕊️'],
    [/отношен|любов|партн[её]р|пара|романт/, '❤️'],
    [/путешеств|поездк|стран/, '✈️'],
    [/творч|искусств|музык|креатив/, '🎨'],
  ];
  for (const [re, e] of map) if (re.test(n)) return e;
  return null;
}
// иконка сферы: эмодзи на лёгком цветном фоне; если название не распознано — буква. Без оценок (не накручивать себя)
function tdSphIcon(name, col, size = 36) {
  const e = sphEmoji(name);
  if (e) return `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${col}22;display:flex;align-items:center;justify-content:center;font-size:${Math.round(size * 0.5)}px;flex:0 0 auto">${e}</div>`;
  const ch = (name || '?').trim().charAt(0).toUpperCase();
  return `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${col};color:var(--onfill);display:flex;align-items:center;justify-content:center;font:700 ${Math.round(size * 0.42)}px var(--mono);flex:0 0 auto">${tesc(ch)}</div>`;
}
// Фокус дня: по одной сфере — иконка слева, название + шаг справа. Клик — внутрь сферы.
// Фокус дня: активные вехи («путь к 10») из всех сфер — что добиваем. Клик — внутрь сферы.
function tdSphStrip() {
  const spheres = Array.isArray(window.tdSpheres) ? window.tdSpheres : [];
  const items = [];
  let hasOpen = false;
  spheres.forEach((s, i) => (s.milestones || []).forEach(m => {
    const p = Math.max(0, Math.min(10, m.progress ?? 0));
    if (p >= 10) return;   // закрытые вехи не показываем
    hasOpen = true;
    if (!m.pinned) return;   // на главной — только закреплённые ⭐
    items.push({ mid: m.id, sid: s.id, sphere: s.name, col: TDSPH_COL[i % TDSPH_COL.length], title: m.title, p });
  }));
  ensureTdSphStyle();
  if (!items.length) return hasOpen
    ? `<div class="sec" style="margin-top:0">🗺 Фокус дня · вехи</div><div class="card"><div class="empty">закрепи вехи ⭐ в сферах — появятся здесь</div></div>`
    : '';
  // ручной порядок «фокуса» (настройка focus_order) — перетаскиванием; вехи вне списка уходят в конец
  const order = String(tdData?.focusOrder || '').split(',').filter(Boolean).map(Number);
  if (order.length) items.sort((a, b) => (order.indexOf(a.mid) + 1 || 1e9) - (order.indexOf(b.mid) + 1 || 1e9));
  return `<div class="sec" style="margin-top:0">🗺 Фокус дня · вехи (путь к 10) <span class="hintstar">тащи, чтобы расставить</span></div>
    <div class="card">${items.map(m => `<div class="tdfoc" draggable="true" data-mid="${m.mid}" data-sphopen="${m.sid}">
      ${tdSphIcon(m.sphere, m.col, 30)}
      <div class="tdfoc-txt">
        <div class="tdfoc-n">${m.title ? tesc(m.title) : '<span class="muted">без названия</span>'}</div>
        <div class="tdfoc-s">${tesc(m.sphere)} · ${m.p}/10</div>
      </div>
      <span class="tdfoc-bar"><i style="width:${m.p * 10}%;background:${m.col}"></i></span>
      <span class="tdfoc-arr">›</span></div>`).join('')}</div>`;
}
// 🎓 Навыки за год на главной: вехи, отмеченные 🎓 в сферах. Здесь — только ближайшие
// по сроку и только незакрытые: главная напоминает, к чему идёшь, а вся лента и правка
// живут на экране сфер. Данные те же, что у «Фокуса дня», — второй раз никуда не ходим.
const TD_SKMON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const tdSkillMonth = ym => {
  const m = /^(\d{4})-(\d{2})$/.exec(String(ym || ''));
  return m ? `${TD_SKMON[+m[2] - 1]} ${m[1]}` : 'без срока';
};
function tdSkills() {
  const spheres = Array.isArray(window.tdSpheres) ? window.tdSpheres : [];
  const items = [];
  spheres.forEach((s, i) => (s.milestones || []).forEach(m => {
    if (!m.skill) return;
    const p = Math.max(0, Math.min(10, m.progress ?? 0));
    if (p >= 10) return;   // навык уже есть — не напоминаем о нём каждый день
    items.push({ sid: s.id, sphere: s.name, col: TDSPH_COL[i % TDSPH_COL.length],
      title: m.title || '', p, by: m.skill_by || '' });
  }));
  if (!items.length) return '';
  ensureTdSphStyle();
  items.sort((a, b) => (a.by || '9999').localeCompare(b.by || '9999'));
  const show = items.slice(0, 3), rest = items.length - show.length;
  return `<div class="sec">🎓 Навыки за год · ${items.length}</div>
    <div class="card">${show.map(k => `<div class="tdfoc" data-sphopen="${k.sid}">
      ${tdSphIcon(k.sphere, k.col, 30)}
      <div class="tdfoc-txt">
        <div class="tdfoc-n">${k.title ? tesc(k.title) : '<span class="muted">без названия</span>'}</div>
        <div class="tdfoc-s">${tesc(k.sphere)} · ${tdSkillMonth(k.by)} · ${k.p}/10</div>
      </div>
      <span class="tdfoc-bar"><i style="width:${k.p * 10}%;background:${k.col}"></i></span>
      <span class="tdfoc-arr">›</span></div>`).join('')}${
      rest > 0 ? `<div class="meta" style="padding-top:6px">и ещё ${rest} — вся лента в сферах</div>` : ''}</div>`;
}
function ensureTdSphStyle() {
  if (document.getElementById('tdsph-style')) return;
  const st = document.createElement('style'); st.id = 'tdsph-style';
  st.textContent = `.tdsph{display:flex;gap:9px;overflow-x:auto;padding-bottom:6px;margin-bottom:16px}
    .tdsph::-webkit-scrollbar{display:none}
    .tdsph-c{flex:0 0 auto;width:185px;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:10px 12px;box-shadow:var(--shadow-sm);cursor:pointer;transition:.12s}
    .tdsph-c:hover{border-color:var(--green-dim);transform:translateY(-1px)}
    .tdsph-top{display:flex;align-items:center;gap:8px}.tdsph-s{width:28px;height:28px;border-radius:8px;color:var(--onfill);font:700 13px var(--mono);display:flex;align-items:center;justify-content:center;flex:0 0 auto}
    .tdsph-n{font-weight:700;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tdsph-x{font-size:12px;color:var(--muted);margin-top:6px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tdsph-bar{height:5px;border-radius:99px;background:var(--bg2);overflow:hidden;margin-top:7px}.tdsph-bar i{display:block;height:100%}
    .tdsph-m{font:600 10.5px var(--mono);color:var(--green);margin-top:4px}
    .tdfoc{display:flex;align-items:center;gap:12px;padding:10px 4px;border-top:1px solid var(--bg2);cursor:pointer}
    .tdfoc:first-child{border-top:0}
    .tdfoc-txt{flex:1;min-width:0}
    .tdfoc-n{font-size:14.5px;font-weight:700;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tdfoc-s{font-size:12.5px;color:var(--muted);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .tdfoc-bar{width:48px;height:5px;border-radius:99px;background:var(--bg2);overflow:hidden;flex:0 0 auto}.tdfoc-bar i{display:block;height:100%}
    .tdfoc-arr{color:var(--muted);font-size:20px;flex:0 0 auto;line-height:1}
    .tdfoc[draggable=true]{cursor:grab}
    .tdfoc.dropbefore{box-shadow:inset 0 2px 0 var(--green)}.tdfoc.dropafter{box-shadow:inset 0 -2px 0 var(--green)}
    @media(max-width:768px){.tdsph-c{width:158px;padding:9px 10px}.tdsph-n{font-size:12.5px}}`;
  document.head.appendChild(st);
}

// Практики дня (психология) — прямо на главной с отметкой (раньше было под замком 🔒).
function tdPractices() {
  const all = Array.isArray(window.tdPracticeList) ? window.tdPracticeList : [];
  const today = all.filter(p => p.today && !p.archived);
  if (!today.length) return '';
  const done = today.filter(p => p.done).length;
  return `<div class="sec">🧠 Практики сегодня · ${done}/${today.length}</div>
    <div class="card">${today.map(p => `<div class="task">
      <span class="cb ${p.done ? 'done' : ''}"${p.done ? '' : ` data-tdpractice="${p.id}"`}></span>
      ${p.time ? `<span class="meta num">${tesc(p.time)}</span>` : ''}
      <span class="t ${p.done ? 'done' : ''}" data-tdgoto="psy" style="cursor:pointer" title="открыть в Психологии">${tesc(p.name)}</span>
      ${p.streak ? `<span class="meta">🔥 ${p.streak}</span>` : ''}
    </div>`).join('')}</div>`;
}

// Финансы на главной: платежи недели + просроченные долги (с суммами). Клик → раздел Финансы.
function tdFinance() {
  const f = window.tdFin || {};
  const money = (n, c) => n == null ? '' : Math.round(Number(n) || 0).toLocaleString('ru-RU') + (c || '€');
  const obs = Array.isArray(f.obligations) ? f.obligations : [];
  const debts = Array.isArray(f.debts) ? f.debts : [];
  const week = obs.filter(o => o.days_left != null && o.days_left >= 0 && o.days_left <= 7);
  const overdue = debts.filter(x => (x.overdue_days ?? 0) > 0);
  const rowsW = week.map(o => `<div class="task" data-tdgoto="fin" style="cursor:pointer">
      <span class="t">${tesc(o.name)}</span>
      <span class="meta num">${money(o.amount, o.currency)}</span>
      <span class="meta ${o.days_left <= 2 ? 'amber' : ''}">${o.days_left === 0 ? 'сегодня' : o.days_left + 'д'}</span></div>`).join('');
  const rowsD = overdue.map(x => `<div class="task" data-tdgoto="fin" style="cursor:pointer">
      <span class="t amber">${tesc(x.name)}</span>
      <span class="meta num">${money(x.amount, x.currency)}</span>
      <span class="meta">просрочка ${x.overdue_days}д</span></div>`).join('');
  const body = (week.length || overdue.length)
    ? (week.length ? `<div class="meta" style="margin-bottom:4px">Платежи на неделе</div>${rowsW}` : '')
      + (overdue.length ? `<div class="meta" style="margin:6px 0 4px;color:var(--red)">Просроченные долги</div>${rowsD}` : '')
    : '<div class="empty" data-tdgoto="fin" style="cursor:pointer">платежей и долгов на неделе нет · открыть раздел →</div>';
  return `<div class="sec" data-tdgoto="fin" style="margin-top:0;cursor:pointer">💰 Финансы · неделя <span class="muted" style="font-weight:400">· весь раздел →</span></div>
    <div class="card">${body}</div>`;
}

// Оценить сегодня: метрики-оценки к внесению — дневные каждый день, недельные в воскресенье.
// Результат пишется в метрику (mVal без даты → ключ периода), итоги месяца видны в Трекинге/отчётах.
function tdMetricsDue() {
  const spheres = Array.isArray(window.tdSpheres) ? window.tdSpheres : [];
  const isSunday = new Date().getDay() === 0;
  const seen = new Set(), due = [];
  spheres.forEach((s, si) => (s.tracking || []).forEach(m => {
    if (!m.own) return;                                  // только метрики, ЯВНО привязанные к сфере (не общие, подтянутые по дефолту секции)
    if (seen.has(m.id)) return;
    seen.add(m.id);
    if (m.computed) return;                              // авто-счётчики не оцениваются вручную
    if (m.cur !== null && m.cur !== undefined) return;   // уже оценено за текущий период
    const meta = { id: m.id, name: m.name, type: m.type, sphere: s.name, col: TDSPH_COL[si % TDSPH_COL.length] };
    if (m.cadence === 'daily') due.push({ ...meta, period: 'день' });
    else if (m.cadence === 'weekly' && isSunday) due.push({ ...meta, period: 'неделя' });
  }));
  if (!due.length) return '';
  return `<div class="sec">📊 Оценить сегодня · ${due.length}</div>
    <div class="card">${due.map(m => `<div class="task" style="gap:10px">
      ${tdSphIcon(m.sphere, m.col, 24)}
      <span class="t">${tesc(m.name)} <span class="meta">· ${tesc(m.sphere)} · ${m.period}</span></span>
      ${m.type === 'bool'
        ? `<span class="pill btn" data-tdmcheck="${m.id}">отметить ✓</span>`
        : `<span class="pill btn ok" data-tdmval="${m.id}" data-scale="${m.type === 'scale' ? '1' : '0'}">оценить</span>`}
    </div>`).join('')}</div>`;
}

// wait: 'in' — кнопка «вынести в ожидание», 'out' — «вернуть в просроченное»
function taskLine(t, hideDate, wait) {
  return `<div class="task">
    <span class="cb ${t.kind === 'decision' ? 'dec' : ''}" data-tdtoggle="${t.id}"></span>
    ${t.priority ? `<span class="pill ${t.priority}">${t.priority}</span>` : ''}
    ${TD_KIND_LABEL[t.kind] ? `<span class="pill ${t.kind === 'decision' ? 'dec' : ''}">${TD_KIND_LABEL[t.kind]}</span>` : ''}
    <span class="t" data-tdopen="${t.id}" style="cursor:pointer">${tesc(t.title)}</span>
    ${t.repeat ? '<span class="meta">🔁</span>' : ''}
    ${hideDate ? (t.due_time ? `<span class="meta">${tesc(t.due_time)}</span>` : '')
      : `<span class="meta ed" data-tddate="${t.id}" data-tdtime="${t.due_time ?? ''}" title="изменить срок и время">${t.due_date ? t.due_date + (t.due_time ? ' · ' + t.due_time : '') : '＋ срок'}</span>`}
    ${waitBtn('task', t.id, wait)}
  </div>`;
}

// Перенос между «Просрочено» и «Ожидает решения» — одной кнопкой в строке
function waitBtn(type, id, wait) {
  if (wait === 'in') return `<span class="rowbtn" data-tdwait="${type}:${id}:1" title="вынести в «Ожидает решения»">⏳</span>`;
  if (wait === 'out') return `<span class="rowbtn" data-tdwait="${type}:${id}:0" title="убрать из ожидания">↩</span>`;
  return '';
}

// обязательство (платёж) — наравне с задачей: «оплатить» двигает дату на следующий период
function obLine(o, wait) {
  const amt = Math.round(Number(o.amount) || 0).toLocaleString('ru-RU');
  return `<div class="task">
    <span class="pill p2" title="финансовое обязательство">◈ платёж</span>
    <span class="t" data-tdopen-ob="${o.id}" style="cursor:pointer">${tesc(o.name)}</span>
    <span class="meta num">${amt} ${tesc(o.currency || '€')}</span>
    ${o.overdue_days ? `<span class="meta" style="color:var(--red)">просрочено ${o.overdue_days}д</span>` : ''}
    <span class="meta ed" data-obdate="${o.id}" data-obtime="${o.due_time ?? ''}" title="изменить дату и время">${o.next_date || '＋ дата'}${o.due_time ? ' · ' + o.due_time : ''}</span>
    <span class="pill btn ok" data-obpay="${o.id}" title="оплачено — сдвинуть на следующий период">оплатить ✓</span>
    ${waitBtn('ob', o.id, wait)}
  </div>`;
}

// pre-flight для P0/P1 (данные приоритета — в today payload)
window.preflightTodayOk = async function (id) {
  const all = [...(tdData?.overdue ?? []), ...(tdData?.dueToday ?? [])];
  const t = all.find(x => x.id === id);
  if (!t || t.kind !== 'task' || !['P0', 'P1'].includes(t.priority)) return true;
  const s = await fetch('/api/suggest/' + id).then(r => r.json()).catch(() => null);
  if (!s) return true;
  const lines = [
    ...(s.blockers ?? []).map(b => `⛔ ${b.title}`),
    ...(s.context?.decisions ?? []).map(d => `◆ ${d.title}`),
    ...(s.context?.payments ?? []).map(o => `◈ ${o.name} (${o.next_date})`),
  ];
  return !lines.length || confirm(`🛫 Pre-flight «${t.title}»:\n\n${lines.join('\n')}\n\nВсё учтено — закрываем?`);
};

const tdIsMobile = () => window.matchMedia('(max-width: 768px)').matches;

const tdIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const tdWeekStart = () => {   // неделя с понедельника
  const d = new Date(); const sh = (d.getDay() + 6) % 7;
  d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - sh); return d;
};
const TD_WD = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const TD_TYPE = { task: 'ev-task', money: 'ev-money', step: 'ev-step', event: 'ev-cal', practice: 'ev-psy' };

// Первого числа всплывает напоминание отложить процент дохода. Висит, пока не отложил:
// пропустить месяц молча нельзя, в этом вся затея.
const TD_MON_RU = ['январь','февраль','март','апрель','май','июнь','июль','август','сентябрь','октябрь','ноябрь','декабрь'];
const tdMonthName = ym => TD_MON_RU[+String(ym || '').slice(5, 7) - 1] || '';

function tdSaveDue() {
  const due = (tdData || {}).saveDue || [];
  if (!due.length) return '';
  return `<div class="sec">💰 Отложить в этом месяце</div>
  <div class="card">
    ${due.map(g => {
      const inc = g.incomeMonth || 0;
      const pct = g.pct_max != null && g.pct_max !== g.pct_min ? `${g.pct_min}–${g.pct_max}%` : `${g.pct_min}%`;
      const sum = inc && g.pct_min != null
        ? ` · ${tdMoney(inc * g.pct_min / 100)}${g.pct_max !== g.pct_min ? `–${tdMoney(inc * g.pct_max / 100)}` : ''} €`
        : '';
      return `<div class="task">
        <span class="pill p1">${pct} дохода</span>
        <span class="t">${tesc(g.name)}${g.target ? ` <span class="meta">${tdMoney(g.saved || 0)} из ${tdMoney(g.target)} €</span>` : ''}</span>
        <span class="meta">${inc ? `доход за ${tdMonthName(g.incomeYm)} ${tdMoney(inc)} €${sum}` : `доход за ${tdMonthName(g.incomeYm)} не внесён`}</span>
        <span class="pill btn ok" data-savedue="${g.id}">✓ отложил</span>
      </div>`;
    }).join('')}
    <div class="empty">процент считается от дохода прошлого месяца — он уже прожит и известен</div>
  </div>`;
}
const tdMoney = n => Math.round(n || 0).toLocaleString('ru-RU');

// Единый блок: просроченное сверху без дат, сегодня — широкой панелью с полными строками,
// «1 дело · 2 дела · 5 дел» — число в сводке и в доске пишется по-русски
const tdPlural = (n, [one, few, many]) => {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b > 1 && b < 5 ? few : b === 1 ? one : many;
};

// Сколько дел на сегодня: задачи и платежи из своих списков плюс события и шаги из ленты
// недели. Считается в одном месте, чтобы плитка сводки и доска дня не спорили друг с другом.
function tdTodayCount() {
  const d = tdData || {};
  const today = tdIso(new Date());
  const extra = (window.tdWeek || []).filter(it => it.date === today && it.type !== 'task' && it.type !== 'money');
  return (d.dueToday || []).length + (d.obToday || []).length + extra.length;
}

// остальные дни недели — компактной полосой. Дела тащатся между днями и в сегодня.
function tdWeekBoard(compact) {
  const d = tdData || {};
  const items = window.tdWeek || [];
  const start = tdWeekStart(), today = tdIso(new Date());
  const byDate = {};
  items.forEach(it => (byDate[it.date] ||= []).push(it));
  const days = Array.from({ length: 7 }, (_, i) => { const x = new Date(start); x.setDate(x.getDate() + i); return x; });
  const rest = compact ? days : days.filter(x => tdIso(x) !== today);   // на узком экране сегодня остаётся в полосе
  const busiest = Math.max(1, ...rest.map(x => (byDate[tdIso(x)] || []).length));

  const wait = d.waiting || [], obWait = d.obWaiting || [];
  const over = d.overdue || [], obOver = d.obOverdue || [];
  // задачи и платежи сегодня берём из своих списков — там полные поля; шаги и события добираем из ленты
  const extra = (byDate[today] || []).filter(it => it.type !== 'task' && it.type !== 'money');
  const nToday = tdTodayCount();
  const dt = new Date();

  const chip = it => {
    const drag = it.type === 'task' || it.type === 'step' || it.type === 'money'
      || (it.type === 'event' && it.recur === 'none' && !it.bday);
    return `<div class="tdwev ${TD_TYPE[it.type] || ''}${it.done ? ' evdone' : ''}"
      ${drag ? `draggable="true" data-tdmv="${it.type}:${it.id}"` : ''}
      ${it.type === 'task' ? `data-nid="${it.id}"` : ''}
      title="${tesc(it.title)}${drag ? ' · тащи на другой день' : ''}">
      ${it.time ? `<b>${it.time}</b> ` : ''}${tesc(it.title)}</div>`;
  };

  if (compact) return `
  <div class="sec">План недели · тащи дело на другой день</div>
  <div class="tdweek">
    ${rest.map(x => {
      const date = tdIso(x), list = byDate[date] || [], past = date < today;
      return `<div class="tdwday${date === today ? ' now' : ''}${past ? ' past' : ''}" data-tdday="${date}">
        <div class="tdwhead"><span class="tdwd">${TD_WD[(x.getDay() + 6) % 7]}</span>
          <span class="tdwn">${x.getDate()}</span>
          ${list.length ? `<span class="tdwcount">${list.length}</span>` : ''}</div>
        <div class="tdwload"><i style="width:${(list.length / busiest * 100).toFixed(0)}%"></i></div>
        <div class="tdwlist">${list.map(chip).join('') || '<div class="tdwempty">—</div>'}</div>
      </div>`;
    }).join('')}
  </div>`;

  return `
  ${tdSaveDue()}
  <div class="sec">План недели · тащи дело на другой день</div>
  <div class="tdboard">
    ${wait.length || obWait.length ? `<div class="tdover" data-tdday="${today}">
      <div class="tdoverhead">⏳ Ожидает решения · ${wait.length + obWait.length}</div>
      ${wait.map(t => taskLine(t, true, 'out')).join('')}${obWait.map(o => obLine(o, 'out')).join('')}
    </div>` : ''}

    <div class="tdnow${nToday ? '' : ' quiet'}" data-tdday="${today}">
      <div class="tdnowhead">
        <span class="tdnowd">Сегодня</span>
        <span class="meta">${TD_WD[(dt.getDay() + 6) % 7]}, ${dt.getDate()} ${MON[dt.getMonth()]}</span>
        <span class="meta" style="margin-left:auto">${nToday ? nToday + ' ' + tdPlural(nToday, ['дело', 'дела', 'дел']) : 'свободно'}</span>
      </div>
      ${(d.dueToday || []).map(t => taskLine(t, true)).join('')}
      ${(d.obToday || []).map(obLine).join('')}
      ${extra.map(chip).join('')}
      ${nToday ? '' : '<div class="empty">сроков на сегодня нет — поставь дедлайны или перетащи дело сюда</div>'}
    </div>

    <div class="tdweek">
      ${rest.map(x => {
        const date = tdIso(x), list = byDate[date] || [], past = date < today;
        return `<div class="tdwday${past ? ' past' : ''}" data-tdday="${date}">
          <div class="tdwhead">
            <span class="tdwd">${TD_WD[(x.getDay() + 6) % 7]}</span>
            <span class="tdwn">${x.getDate()}</span>
            ${list.length ? `<span class="tdwcount">${list.length}</span>` : ''}
          </div>
          <div class="tdwload"><i style="width:${(list.length / busiest * 100).toFixed(0)}%"></i></div>
          <div class="tdwlist">${list.map(chip).join('') || '<div class="tdwempty">—</div>'}</div>
        </div>`;
      }).join('')}
    </div>
  </div>`;
}

// Сводка дня одним рядом: четыре числа, по которым состояние дня видно, не читая списков.
// Раньше эти же числа были размазаны по четырём разнокалиберным карточкам внизу экрана
// и по подзаголовку, а «сколько дел сегодня» не показывалось вовсе.
function tdStats() {
  const d = tdData;
  const rts = d.routines.filter(r => !r.archived && tdRoutineToday(r.days));
  const rDone = rts.filter(r => r.done).length;
  const rDue = rts.filter(r => r.due && !r.done).length;
  const late = d.overdue.length + (d.obOverdue || []).length;
  const todo = tdTodayCount();
  const pct = d.progress.total ? Math.round(d.progress.typed / d.progress.total * 100) : 0;
  const tile = (val, lab, sub, cls = '') => `<div class="tdstat${cls ? ' ' + cls : ''}">
    <b>${val}</b><span class="tdstat-l">${lab}</span><span class="tdstat-s">${sub}</span></div>`;
  return `<div class="tdstats">
    ${tile(todo, `${tdPlural(todo, ['дело', 'дела', 'дел'])} на сегодня`,
      late ? `просрочено: ${late}` : 'просроченного нет', late ? 'bad' : '')}
    ${tile(`${rDone}<i>/${rts.length}</i>`, 'рутины', rDue ? `пора: ${rDue}` : 'по расписанию')}
    ${tile(`${d.weekGoals.done}<i>/${d.weekGoals.total}</i>`, 'цели недели', 'со сроком на этой неделе')}
    ${tile(d.inbox, 'в инбоксе', `разобрано ${pct}%`)}
  </div>`;
}

function renderToday() {
  if (tdIsMobile()) return renderTodayMobile();
  const d = tdData;
  const dt = new Date(d.date + 'T00:00:00');
  const rts = d.routines.filter(r => !r.archived && tdRoutineToday(r.days));   // только активные рутины на сегодня
  const rDone = rts.filter(r => r.done).length;

  document.getElementById('screen-today').innerHTML = `
  <h2>Сегодня</h2>
  <div class="muted">${WD[dt.getDay()]}, ${dt.getDate()} ${MON[dt.getMonth()]}</div>

  ${tdStats()}
  ${tdWeekBoard()}

  ${d.overdue.length || (d.obOverdue || []).length ? `
  <div class="sec" style="color:var(--red)">⚠ Просрочено · ${d.overdue.length + (d.obOverdue || []).length}
    <span class="muted" style="font-weight:400">· ⏳ выносит наверх, в «Ожидает решения»</span></div>
  <div class="card">${d.overdue.map(t => taskLine(t, false, 'in')).join('')}${(d.obOverdue || []).map(o => obLine(o, 'in')).join('')}</div>` : ''}

  <div class="addbar" style="margin:0 0 6px">
    <input id="tdQuick" placeholder="＋ Новая задача или мысль — Enter без срока в Инбокс, или укажи дату ниже">
    <span class="pill btn" id="tdRoll" title="рулетка спонтанности: случайная идея из твоих же списков">🎲</span>
  </div>
  <div class="addbar tdwhen" style="margin:0 0 6px">
    <input type="date" id="tdQuickDate" title="дата (пусто — задача уйдёт в Инбокс)">
    <input type="time" id="tdQuickTime" title="время (учитывается только с датой)">
    <span class="pill btn ok" id="tdQuickAdd" title="создать задачу">＋ добавить</span>
  </div>
  <div id="tdRollBox" style="margin:0 0 14px"></div>

  ${tdSphStrip()}

  <div class="fingrid">
    <div class="card"><div class="meta">МЕСЯЦ АКТИВНОСТИ</div>
      <div class="bignum" style="font-size:16px"><span class="ed" id="tdActivity" title="клик — задать тему месяца">${d.activityMonth ? tesc(d.activityMonth) : '＋ задать тему'}</span></div>
      <div class="meta">тема, под которую подбираются дела</div></div>
    <div class="card"><div class="meta">ЧЕК-ИН ДНЯ</div>
      ${d.checkin
        ? `<div class="bignum">${['', '😞', '😐', '🙂'][d.checkin.mood]}</div>
           <div class="meta">${tesc(d.checkin.note) || 'отмечено'} · <span class="ed" id="tdCheckinRedo">изменить</span></div>`
        : `<div class="btnrow" style="margin:6px 0">
             <span class="pill btn" data-tdmood="1" style="font-size:16px">😞</span>
             <span class="pill btn" data-tdmood="2" style="font-size:16px">😐</span>
             <span class="pill btn" data-tdmood="3" style="font-size:16px">🙂</span></div>
           <div class="meta">какой день? 10 секунд · 📊 Трекинг</div>`}</div>
    <div class="card"><div class="meta">РУТИНЫ · ${rDone}/${rts.length} · по времени</div>
      ${rts.slice(0, 5).map(r => `
        <div class="task" style="padding:4px 0">
          <span class="cb ${r.done ? 'done' : ''}" data-tdroutine="${r.id}"></span>
          ${r.time ? `<span class="meta num ${r.due ? 'amber' : ''}">${r.time}</span>` : ''}
          <span class="t ${r.done ? 'done' : ''}">${tesc(r.name)}</span>
          ${r.due ? '<span class="pill p1">пора!</span>' : ''}
          ${r.streak ? `<span class="meta">🔥 ${r.streak}</span>` : ''}
        </div>`).join('') || '<div class="empty">добавь рутины в разделе ↻</div>'}
      ${rts.length > 5 ? `<div class="meta" style="cursor:pointer" data-tdgoto="routines">все ${rts.length} →</div>` : ''}</div>
  </div>

  ${tdRest()}
  ${tdMetricsDue()}
  ${tdPractices()}

  <div class="fingrid" style="grid-template-columns:1fr 1fr">
    <div>
      <div class="sec" style="margin-top:0">События · сегодня и завтра</div>
      <div class="card">
        ${d.events.map(e => `<div class="task">
          <span class="meta num">${e.date === d.date ? 'сегодня' : 'завтра'}${e.time ? ' ' + e.time : ''}</span>
          <span class="t">${tesc(e.title)}</span>
          ${typeof e.id === 'number' ? `<span class="pill btn ok" data-tdevent="${e.id}" data-date="${e.date}" title="прошёл — закрыть (повтор не удаляется)">✓</span>` : ''}</div>`).join('') || '<div class="empty">тихо</div>'}
      </div>
      <div class="sec">Люди</div>
      <div class="card">
        ${d.people.birthdays.map(p => `<div class="task">
          <span class="t">🎂 ${tesc(p.name)}</span>
          <span class="meta ${p.days_to_birthday <= 7 ? 'amber' : ''}">${p.days_to_birthday === 0 ? 'СЕГОДНЯ!' : 'через ' + p.days_to_birthday + ' дн'}</span></div>`).join('')}
        ${d.people.overdueContacts.map(p => `<div class="task">
          <span class="t amber">☎ ${tesc(p.name)} — пора связаться</span>
          <span class="meta">молчим ${p.since_contact ?? '∞'} дн</span>
          <span class="pill btn ok" data-tdcontact="${p.id}">связались ✓</span></div>`).join('')}
        ${!d.people.birthdays.length && !d.people.overdueContacts.length
          ? '<div class="empty">ДР и созвоны под контролем · добавить людей — раздел ☻</div>' : ''}
      </div>
    </div>
    <div>
      ${tdFinance()}
    </div>
  </div>
  ${tdSkills()}
  <div class="footer-hint">Отметки синхронизируются со списком, шагами и календарём. Рутины: пропуск не висит долгом — день закрылся и всё.</div>`;

  bindToday();
}

// ===== Мобильный дашборд: одна колонка, по приоритету действий, крупные тач-таргеты =====
function renderTodayMobile() {
  const d = tdData;
  const dt = new Date(d.date + 'T00:00:00');
  const pct = d.progress.total ? Math.round(d.progress.typed / d.progress.total * 100) : 0;
  const rts = d.routines.filter(r => !r.archived && tdRoutineToday(r.days));   // только активные рутины на сегодня
  const rDone = rts.filter(r => r.done).length;
  const moods = ['', '😞', '😐', '🙂'];

  // строка задачи на сегодня — та же, что на десктопе: дату не показываем, она и есть «сегодня».
  // Своя копия строки тут жила с опечаткой (hideDate без объявления) и роняла весь экран,
  // как только на сегодня появлялась хоть одна задача.
  const mTask = t => taskLine(t, true);

  const checkin = d.checkin
    ? `<div class="tdcheck done" id="tdCheckinRedo">
         <span class="tdc-mood">${moods[d.checkin.mood]}</span>
         <span class="tdc-txt">${tesc(d.checkin.note) || 'день отмечен'}</span>
         <span class="meta">изменить</span></div>`
    : `<div class="tdcheck">
         <span class="tdc-q">Как день?</span>
         <span class="tdc-moods">
           <span class="pill btn" data-tdmood="1">😞</span>
           <span class="pill btn" data-tdmood="2">😐</span>
           <span class="pill btn" data-tdmood="3">🙂</span></span></div>`;

  document.getElementById('screen-today').innerHTML = `
  <h2>Сегодня</h2>
  <div class="muted" style="margin-bottom:12px">${WD[dt.getDay()]}, ${dt.getDate()} ${MON[dt.getMonth()]}</div>

  ${tdStats()}
  ${tdWeekBoard(true)}

  ${checkin}

  <div class="addbar" style="margin:14px 0 6px">
    <input id="tdQuick" placeholder="＋ Задача или мысль — Enter без срока в Инбокс">
    <span class="pill btn" id="tdRoll" title="случайная идея из твоих списков">🎲</span>
  </div>
  <div class="addbar tdwhen" style="margin:0 0 6px">
    <input type="date" id="tdQuickDate" title="дата (пусто — задача уйдёт в Инбокс)">
    <input type="time" id="tdQuickTime" title="время (учитывается только с датой)">
    <span class="pill btn ok" id="tdQuickAdd" title="создать задачу">＋ добавить</span>
  </div>
  <div id="tdRollBox" style="margin:0 0 8px"></div>

  ${(d.waiting || []).length || (d.obWaiting || []).length ? `<div class="sec">⏳ Ожидает решения</div>
  <div class="card">${(d.waiting || []).map(t => taskLine(t, true, 'out')).join('')}${(d.obWaiting || []).map(o => obLine(o, 'out')).join('')}</div>` : ''}
  ${d.overdue.length || (d.obOverdue || []).length ? `<div class="sec" style="color:var(--red)">⚠ Просрочено <span class="muted" style="font-weight:400">· ⏳ переносит в «Ожидает решения»</span></div>
  <div class="card">${d.overdue.map(t => taskLine(t, false, 'in')).join('')}${(d.obOverdue || []).map(o => obLine(o, 'in')).join('')}</div>` : ''}

  <div class="sec">Задачи на сегодня</div>
  <div class="card">${(d.dueToday.map(mTask).join('') + (d.obToday || []).map(obLine).join('')) ||
    '<div class="empty">сроков на сегодня нет</div>'}</div>

  <div class="sec">Рутины · ${rDone}/${rts.length}</div>
  <div class="card">
    ${rts.slice(0, 6).map(r => `
      <div class="task">
        <span class="cb ${r.done ? 'done' : ''}" data-tdroutine="${r.id}"></span>
        ${r.time ? `<span class="meta num ${r.due ? 'amber' : ''}">${r.time}</span>` : ''}
        <span class="t ${r.done ? 'done' : ''}">${tesc(r.name)}</span>
        ${r.due ? '<span class="pill p1">пора!</span>' : ''}
        ${r.streak ? `<span class="meta">🔥 ${r.streak}</span>` : ''}
      </div>`).join('') || '<div class="empty">добавь рутины в разделе ↻</div>'}
    ${rts.length > 6 ? `<div class="meta" style="cursor:pointer;padding-top:6px" data-tdgoto="routines">все ${rts.length} →</div>` : ''}</div>

  ${tdSphStrip()}
  ${tdRest()}
  ${tdMetricsDue()}
  ${tdPractices()}

  ${d.events.length ? `<div class="sec">События · сегодня и завтра</div>
  <div class="card">
    ${d.events.map(e => `<div class="task">
      <span class="meta num">${e.date === d.date ? 'сегодня' : 'завтра'}${e.time ? ' ' + e.time : ''}</span>
      <span class="t">${tesc(e.title)}</span>
      ${typeof e.id === 'number' ? `<span class="pill btn ok" data-tdevent="${e.id}" data-date="${e.date}" title="прошёл — закрыть">✓</span>` : ''}</div>`).join('')}
  </div>` : ''}

  ${(d.people.birthdays.length || d.people.overdueContacts.length) ? `<div class="sec">Люди</div>
  <div class="card">
    ${d.people.birthdays.map(p => `<div class="task">
      <span class="t">🎂 ${tesc(p.name)}</span>
      <span class="meta ${p.days_to_birthday <= 7 ? 'amber' : ''}">${p.days_to_birthday === 0 ? 'СЕГОДНЯ!' : 'через ' + p.days_to_birthday + ' дн'}</span></div>`).join('')}
    ${d.people.overdueContacts.map(p => `<div class="task">
      <span class="t amber">☎ ${tesc(p.name)}</span>
      <span class="pill btn ok" data-tdcontact="${p.id}">связались ✓</span></div>`).join('')}
  </div>` : ''}

  ${tdFinance()}

  <div class="sec">Фокус месяца · цели недели</div>
  <div class="card">
    <div class="task"><span class="t"><span class="ed" id="tdActivity" title="тема месяца">${d.activityMonth ? tesc(d.activityMonth) : '＋ задать тему месяца'}</span></span></div>
    <div class="task"><span class="t">Недельные цели</span><span class="meta num">${d.weekGoals.done} / ${d.weekGoals.total}</span></div>
    <div class="bar"><i style="width:${d.weekGoals.total ? d.weekGoals.done / d.weekGoals.total * 100 : 0}%"></i></div>
    <div class="meta" style="margin-top:6px">разобрано: ${pct}% · инбокс: ${d.inbox}</div>
  </div>

  ${tdSkills()}
`;

  bindToday();
}

// Перетаскивание дел между днями недели: дата меняется в первоисточнике —
// в задаче, шаге, платеже или событии, как и в календаре.
function bindTdWeek() {
  let drag = null;
  const clear = () => document.querySelectorAll('#screen-today .tdwday.dropinto')
    .forEach(x => x.classList.remove('dropinto'));
  document.querySelectorAll('#screen-today [data-tdmv]').forEach(el =>
    el.addEventListener('dragstart', e => { drag = el.dataset.tdmv; e.stopPropagation(); }));
  document.querySelectorAll('#screen-today .tdwday[data-tdday]').forEach(cell => {
    cell.addEventListener('dragover', e => { if (drag) { e.preventDefault(); cell.classList.add('dropinto'); } });
    cell.addEventListener('dragleave', () => cell.classList.remove('dropinto'));
    cell.addEventListener('drop', async e => {
      e.preventDefault(); clear();
      if (!drag) return;
      const [type, id] = drag.split(':'); drag = null;
      const date = cell.dataset.tdday;
      const req = {
        task: [`/api/nodes/${id}`, { due_date: date }],
        event: [`/api/events/${id}`, { date }],
        step: [`/api/fin/steps/${id}`, { planned_date: date }],
        money: [`/api/fin/obligations/${id}`, { next_date: date }],
      }[type];
      if (!req) return;
      const r = await fetch(req[0], { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req[1]) }).then(x => x.json()).catch(() => ({}));
      if (r?.error) alert(r.error);
      window.loadToday();
    });
    cell.addEventListener('dragend', clear);
  });
}

function bindToday() {
  bindTdWeek();
  document.querySelectorAll('#screen-today [data-sphopen]').forEach(el =>
    el.addEventListener('click', () => window.openSphere?.(+el.dataset.sphopen)));
  // Фокус дня: drag&drop вех для ручного приоритета (порядок сохраняется в настройке focus_order — синхронится между устройствами)
  let tdDragM = null;
  document.querySelectorAll('#screen-today .tdfoc[data-mid]').forEach(el => {
    el.addEventListener('dragstart', e => { tdDragM = +el.dataset.mid; e.dataTransfer.effectAllowed = 'move'; });
    el.addEventListener('dragover', e => {
      if (tdDragM == null || +el.dataset.mid === tdDragM) return;
      e.preventDefault();
      const r = el.getBoundingClientRect(), after = (e.clientY - r.top) / r.height > 0.5;
      el.classList.remove('dropbefore', 'dropafter'); el.classList.add(after ? 'dropafter' : 'dropbefore');
    });
    el.addEventListener('dragleave', () => el.classList.remove('dropbefore', 'dropafter'));
    el.addEventListener('drop', async e => {
      e.preventDefault();
      const after = el.classList.contains('dropafter'), target = +el.dataset.mid;
      el.classList.remove('dropbefore', 'dropafter');
      if (tdDragM == null || tdDragM === target) { tdDragM = null; return; }
      const ids = [...document.querySelectorAll('#screen-today .tdfoc[data-mid]')].map(x => +x.dataset.mid).filter(id => id !== tdDragM);
      ids.splice(ids.indexOf(target) + (after ? 1 : 0), 0, tdDragM);
      tdDragM = null;
      await tdApi.setSetting('focus_order', ids.join(','));
      window.loadToday();
    });
    el.addEventListener('dragend', () => { el.classList.remove('dropbefore', 'dropafter'); tdDragM = null; });
  });
  // отдых/восстановление
  const restAdd = async () => {
    const inp = document.getElementById('tdRestInput'); const text = inp?.value.trim(); if (!text) return;
    const mins = parseInt(document.getElementById('tdRestMins')?.value, 10);
    await fetch('/api/rest', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, scope: document.getElementById('tdRestScope').value,
        kind: document.getElementById('tdRestKind')?.value || 'restore',
        mins: Number.isFinite(mins) ? mins : null }) });
    window.loadToday();
  };
  document.getElementById('tdRestAdd')?.addEventListener('click', restAdd);
  document.getElementById('tdRestInput')?.addEventListener('keydown', e => { if (e.key === 'Enter') restAdd(); });
  document.querySelectorAll('#screen-today [data-restdel]').forEach(el =>
    el.addEventListener('click', async e => {
      e.stopPropagation();
      const list = (window.tdRestData && window.tdRestData.ideas) || [];
      const it = list.find(x => x.id === +el.dataset.restdel);
      if (!confirm(`Удалить идею${it ? ` «${it.text}»` : ''}? Отметки об отдыхе по ней тоже уйдут.`)) return;
      await fetch('/api/rest/' + el.dataset.restdel, { method: 'DELETE' });
      window.loadToday();
    }));
  const restPatch = async (id, body) => {
    await fetch('/api/rest/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    window.loadToday();
  };
  document.querySelectorAll('#screen-today [data-restkind]').forEach(el =>
    el.addEventListener('click', () => {
      const [id, kind] = el.dataset.restkind.split(':');
      const i = REST_KINDS.findIndex(k => k[0] === kind);
      restPatch(id, { kind: REST_KINDS[(i + 1) % REST_KINDS.length][0] });
    }));
  document.querySelectorAll('#screen-today [data-restscope]').forEach(el =>
    el.addEventListener('click', () => {
      const [id, scope] = el.dataset.restscope.split(':');
      const next = { weekday: 'weekend', weekend: 'global', global: 'weekday' }[scope] || 'weekday';
      restPatch(id, { scope: next });
    }));
  document.getElementById('tdRestDice')?.addEventListener('click', () => {
    try { delete localStorage.restPick; } catch (e) { /* приватный режим */ }
    window.loadToday();
  });
  document.getElementById('tdRestSeed')?.addEventListener('click', async el => {
    const have = new Set(((window.tdRestData || {}).ideas || []).map(r => (r.text || '').trim().toLowerCase()));
    const missing = REST_PACK.filter(([text]) => !have.has(text.trim().toLowerCase()));
    if (!missing.length) { alert('Все идеи из набора уже заведены.'); return; }
    const btn = document.getElementById('tdRestSeed');
    if (btn) btn.textContent = `＋ добавляю ${missing.length}…`;
    for (const [text, kind, scope, mins] of missing) {
      await fetch('/api/rest', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, kind, scope, mins }) }).catch(() => {});
    }
    window.loadToday();
  });
  document.querySelectorAll('#screen-today [data-savedue]').forEach(el =>
    el.addEventListener('click', async () => {
      const g = ((tdData || {}).saveDue || []).find(x => x.id === +el.dataset.savedue);
      if (!g) return;
      const inc = g.incomeMonth || 0;
      const sug = inc && g.pct_min != null ? Math.round(inc * g.pct_min / 100) : '';
      const raw = prompt(`Сколько отложил в «${g.name}»?`
        + (inc ? `\nДоход за ${tdMonthName(g.incomeYm)} ${tdMoney(inc)} € · ${g.pct_min}% = ${tdMoney(inc * g.pct_min / 100)} €`
               : `\nДоход за ${tdMonthName(g.incomeYm)} не внесён — впиши сумму руками`), String(sug));
      if (raw == null) return;
      const v = parseFloat(String(raw).replace(/\s/g, '').replace(',', '.'));
      if (!Number.isFinite(v)) return;
      await fetch(`/api/fin/save/${g.id}/put`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: v }) });
      window.loadToday();
    }));
  document.querySelectorAll('#screen-today [data-tdwait]').forEach(el =>
    el.addEventListener('click', async e => {
      e.stopPropagation();
      const [type, id, on] = el.dataset.tdwait.split(':');
      const url = type === 'task' ? `/api/nodes/${id}` : `/api/fin/obligations/${id}`;
      await fetch(url, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ waiting: +on }) });
      window.loadToday();
    }));
  document.querySelectorAll('#screen-today [data-restdone]').forEach(el =>
    el.addEventListener('click', async () => {
      await fetch('/api/rest/' + el.dataset.restdone + '/done', { method: 'POST' });
      window.loadToday();
    }));
  document.querySelectorAll('#screen-today [data-tdtoggle]').forEach(el =>
    el.addEventListener('click', async e => {
      e.stopPropagation();
      if (window.preflightTodayOk && !await window.preflightTodayOk(+el.dataset.tdtoggle)) return;
      await tdApi.toggle(+el.dataset.tdtoggle);
      window.loadToday();
    }));
  document.querySelectorAll('#screen-today [data-tdroutine]').forEach(el =>
    el.addEventListener('click', async () => { await tdApi.routineCheck(+el.dataset.tdroutine); window.loadToday(); }));
  document.querySelectorAll('#screen-today [data-tdpractice]').forEach(el =>
    el.addEventListener('click', async () => { await tdApi.practiceLog(+el.dataset.tdpractice); window.loadToday(); }));
  document.querySelectorAll('#screen-today [data-tdmval]').forEach(el =>
    el.addEventListener('click', async () => {
      const scale = el.dataset.scale === '1';
      const v = prompt(scale ? 'Оценка 1–10:' : 'Значение:'); if (v == null) return;
      let n = parseFloat(String(v).replace(',', '.')); if (isNaN(n)) return;
      if (scale) n = Math.max(1, Math.min(10, Math.round(n)));
      await tdApi.metricVal(+el.dataset.tdmval, n); window.loadToday();
    }));
  document.querySelectorAll('#screen-today [data-tdmcheck]').forEach(el =>
    el.addEventListener('click', async () => { await tdApi.metricVal(+el.dataset.tdmcheck, 1); window.loadToday(); }));
  document.querySelectorAll('#screen-today [data-tdcontact]').forEach(el =>
    el.addEventListener('click', async () => { await tdApi.contacted(+el.dataset.tdcontact); window.loadToday(); }));
  document.querySelectorAll('#screen-today [data-tdevent]').forEach(el =>
    el.addEventListener('click', async () => {   // закрыть дату как «выполнено», событие/повтор остаётся
      await fetch('/api/events/' + el.dataset.tdevent + '/done', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ date: el.dataset.date }) });
      window.loadToday();
    }));
  document.querySelectorAll('#screen-today [data-tdopen]').forEach(el =>
    el.addEventListener('click', () => window.openNode(+el.dataset.tdopen)));
  document.querySelectorAll('#screen-today [data-tddate]').forEach(el =>
    el.addEventListener('click', async e => {
      e.stopPropagation();
      const cur = (el.textContent.trim().match(/^\d{4}-\d{2}-\d{2}/) || [null])[0];
      const curTime = /^\d{2}:\d{2}$/.test(el.dataset.tdtime || '') ? el.dataset.tdtime : '';
      const v = await window.pickDate(cur, { title: 'Срок и время задачи', withTime: true, time: curTime });
      if (v === undefined) return;   // отмена — ничего не меняем
      const body = { due_date: v.date || null, due_time: v.date ? (v.time || null) : null };  // время без даты не имеет смысла
      await fetch('/api/nodes/' + el.dataset.tddate, { method: 'PATCH',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      window.loadToday();
    }));
  document.querySelectorAll('#screen-today [data-obpay]').forEach(el =>
    el.addEventListener('click', async () => {   // оплачено — сдвинуть дату на следующий период (или снять, если разовое)
      await fetch('/api/fin/obligations/' + el.dataset.obpay + '/pay', { method: 'POST' });
      window.loadToday();
    }));
  document.querySelectorAll('#screen-today [data-obdate]').forEach(el =>
    el.addEventListener('click', async e => {
      e.stopPropagation();
      const cur = (el.textContent.trim().match(/^\d{4}-\d{2}-\d{2}/) || [null])[0];
      const curTime = /^\d{2}:\d{2}$/.test(el.dataset.obtime || '') ? el.dataset.obtime : '';
      const v = await window.pickDate(cur, { title: 'Дата и время платежа', withTime: true, time: curTime });
      if (v === undefined) return;
      const body = { next_date: v.date || null, due_time: v.date ? (v.time || null) : null };  // время без даты не имеет смысла
      await fetch('/api/fin/obligations/' + el.dataset.obdate, { method: 'PATCH',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      window.loadToday();
    }));
  document.querySelectorAll('#screen-today [data-tdopen-ob]').forEach(el =>
    el.addEventListener('click', () => showScreen('fin')));
  document.querySelectorAll('#screen-today [data-tdgoto]').forEach(el =>
    el.addEventListener('click', () => showScreen(el.dataset.tdgoto)));
  document.querySelectorAll('#screen-today [data-tdmood]').forEach(el =>
    el.addEventListener('click', async () => {
      const note = prompt('Заметка к дню (опционально):') ?? '';
      await tdApi.setCheckin(+el.dataset.tdmood, note);
      window.loadToday();
    }));
  document.getElementById('tdCheckinRedo')?.addEventListener('click', async () => {
    const mood = prompt('День: 1 — плохой, 2 — нормальный, 3 — хороший');
    if (!['1', '2', '3'].includes(mood?.trim())) return;
    await tdApi.setCheckin(+mood, prompt('Заметка (опционально):') ?? '');
    window.loadToday();
  });
  document.getElementById('tdActivity')?.addEventListener('click', async () => {
    const v = prompt('Тема месяца (например: 🎾 Июнь — падл):', tdData.activityMonth ?? '');
    if (v != null) { await tdApi.setSetting('activity_month', v.trim()); window.loadToday(); }
  });
  document.getElementById('tdRoll')?.addEventListener('click', rollIdea);
  // быстрый ввод: Enter или кнопка ＋. Указана дата → задача со сроком (видна в «Задачи на сегодня»/календаре); пусто → в Инбокс
  const tdQuickCreate = async () => {
    const inp = document.getElementById('tdQuick'); const title = inp?.value.trim(); if (!title) return;
    const date = document.getElementById('tdQuickDate')?.value || '';
    const time = document.getElementById('tdQuickTime')?.value || '';
    const node = await tdApi.add({ title, parent_id: tdData.inboxId }).then(r => r.json()).catch(() => null);
    if (date && node && node.id) {   // время без даты не имеет смысла → шлём срок только при выбранной дате
      await fetch('/api/nodes/' + node.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'task', due_date: date, due_time: time || null }) });
    }
    window.loadToday();
  };
  document.getElementById('tdQuick')?.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.value.trim()) tdQuickCreate(); });
  document.getElementById('tdQuickAdd')?.addEventListener('click', tdQuickCreate);
}

// ===== Рулетка спонтанности: случайная идея из своих списков против шаблонных выходных =====
async function rollIdea() {
  const box = document.getElementById('tdRollBox');
  const { idea } = await fetch('/api/roulette').then(r => r.json());
  if (!idea) {
    box.innerHTML = `<div class="suggest">🎲 Живых идей нет — кидай хотелки в <b>⚡ Энергия жизни → Банк впечатлений</b>
      (тип «идея»), и рулетке будет что доставать.</div>`;
    return;
  }
  box.innerHTML = `<div class="suggest">🎲 А как насчёт: <b>${tesc(idea.title)}</b>
    <span class="meta">${tesc(idea.path)}${idea.days ? ` · лежит ${idea.days} дн` : ' · свежая'}</span>
    <span class="btnrow" style="display:inline-flex;margin-left:8px">
      <span class="pill btn ok" id="tdRollTake">беру на выходные</span>
      <span class="pill btn" id="tdRollAgain">ещё 🎲</span>
      <span class="pill btn" id="tdRollClose">✕</span>
    </span></div>`;
  document.getElementById('tdRollAgain').addEventListener('click', rollIdea);
  document.getElementById('tdRollClose').addEventListener('click', () => { box.innerHTML = ''; });
  document.getElementById('tdRollTake').addEventListener('click', async () => {
    const now = new Date();
    const sat = (d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`)(new Date(Date.now() + ((6 - now.getDay() + 7) % 7) * 864e5));
    await fetch('/api/nodes/' + idea.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'task', due_date: sat }) });
    box.innerHTML = `<div class="suggest">🎉 «${tesc(idea.title)}» запланировано на субботу ${sat.slice(8)}.${sat.slice(5, 7)} — увидишь в задачах и календаре.</div>`;
    window.loadToday && setTimeout(() => { document.getElementById('tdRollBox') && window.loadToday(); }, 1600);
  });
}

// «Сегодня» — стартовый экран
showScreen('today');
// после перезагрузки фронта (новый фронт по Wi-Fi / рестарт WebView) возвращаемся на тот
// же экран, где был, — синхрон не должен «скидывать на главную»
try {
  const s = sessionStorage.pbScreen;
  if (s && s !== 'today' && typeof SCREENS !== 'undefined' && s in SCREENS) showScreen(s);
} catch {}
