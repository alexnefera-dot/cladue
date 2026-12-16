// Мини-браузер для тестов отрисовки: ровно столько DOM, сколько трогает фронт.
//
// Зачем он есть. `node --check` ловит только синтаксис, а шаблоны падают на вызове:
// опечатка в имени переменной внутри `${...}` живёт в файле месяцами и вылезает
// у тебя на экране. Здесь экраны отрисовываются по-настоящему — на данных из живого
// сервера, — поэтому любая такая опечатка роняет тест, а не день.
//
// Стабы намеренно простые и явные: если экран вызовет DOM-метод, которого тут нет,
// тест упадёт, и метод надо дописать осознанно. Молчаливый «ответим на всё» прокси
// прятал бы ровно те ошибки, ради которых всё это и затевалось.
import vm from 'node:vm';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const PUB = fileURLToPath(new URL('../../public/', import.meta.url));

// порядок как в index.html: файлы делят одну глобальную область, как в браузере
export const SCRIPTS = ['app.js', 'fin.js', 'cal.js', 'life.js', 'notes.js',
  'psy.js', 'track.js', 'today.js', 'spheres.js', 'reports.js'];

function makeEl(tag = 'div') {
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [], dataset: {}, style: { cssText: '', setProperty() {} },
    innerHTML: '', textContent: '', value: '', checked: false, hidden: false, id: '', className: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    addEventListener() {}, removeEventListener() {},
    appendChild(c) { el.children.push(c); return c; },
    append() {}, prepend() {}, insertBefore(c) { return c; }, after() {}, before() {},
    remove() {}, replaceWith() {}, cloneNode: () => makeEl(tag),
    querySelector: () => makeEl(), querySelectorAll: () => [], closest: () => null, contains: () => false,
    getAttribute: () => null, setAttribute() {}, removeAttribute: () => {}, hasAttribute: () => false,
    focus() {}, blur() {}, select() {}, click() {}, scrollIntoView() {}, scrollTo() {},
    getBoundingClientRect: () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }),
    setSelectionRange() {},
  };
  return el;
}

// Один «браузер» на прогон: экраны живут по id, как в index.html
export function makeWindow({ base, mobile = false } = {}) {
  const byId = new Map();
  const el = id => {
    if (!byId.has(id)) { const e = makeEl(); e.id = id; byId.set(id, e); }
    return byId.get(id);
  };
  const store = () => { const m = {}; return { getItem: k => m[k] ?? null, setItem(k, v) { m[k] = String(v); },
    removeItem(k) { delete m[k]; }, clear() { for (const k of Object.keys(m)) delete m[k]; } }; };

  const ctx = {
    document: {
      getElementById: el,
      // В настоящей странице селекторы из index.html всегда что-то находят, поэтому
      // querySelector отдаёт элемент-заглушку, а не null: иначе экраны спотыкаются
      // о разметку, которая у пользователя есть.
      querySelector: () => makeEl(), querySelectorAll: () => [],
      createElement: makeEl, createTextNode: () => makeEl('#text'),
      addEventListener() {}, removeEventListener() {}, execCommand: () => true,
      head: makeEl('head'), body: makeEl('body'), documentElement: makeEl('html'),
      activeElement: null, getSelection: () => null, hidden: false,
    },
    console: { log() {}, warn() {}, error() {}, info() {} },
    localStorage: store(), sessionStorage: store(),
    location: { protocol: 'http:', href: base + '/', pathname: '/', search: '' },
    history: { replaceState() {}, pushState() {} },
    navigator: {},
    MutationObserver: class { observe() {} disconnect() {} },
    matchMedia: () => ({ matches: mobile, addEventListener() {}, addListener() {} }),
    alert() {}, confirm: () => false, prompt: () => null,
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval, queueMicrotask,
    requestAnimationFrame: fn => setTimeout(fn, 0),
    URL, URLSearchParams, Date, Math, JSON, Intl, AbortController,
    // запросы уходят в настоящий сервер: экраны рисуются на настоящих данных
    fetch: (url, opt) => fetch(String(url).startsWith('http') ? url : base + url, opt),
  };
  ctx.window = ctx; ctx.globalThis = ctx; ctx.self = ctx;
  vm.createContext(ctx);
  for (const f of SCRIPTS) vm.runInContext(readFileSync(PUB + f, 'utf8'), ctx, { filename: f });
  ctx.__screenHtml = id => el('screen-' + id).innerHTML;
  ctx.__elHtml = id => el(id).innerHTML;
  return ctx;
}

export const publicScripts = () => readdirSync(PUB).filter(f => f.endsWith('.js') && f !== 'sw.js');
