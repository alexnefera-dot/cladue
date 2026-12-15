import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Тёмная тема держится на одном правиле: цвет задаётся только токеном.
// Любой сырой #hex или rgba() ниже блока токенов — это пятно, которое не потемнеет,
// и заметить его можно лишь глазами на нужном экране. Поэтому проверяем механически.

const dir = fileURLToPath(new URL('../public/', import.meta.url));
const read = f => readFileSync(dir + f, 'utf8');
const css = { 'style.css': read('style.css'), 'mobile.css': read('mobile.css') };
const js = readdirSync(dir).filter(f => f.endsWith('.js'));

// блок токенов = от начала файла до первого обычного правила
const TOKENS_END = css['style.css'].indexOf('*{box-sizing:border-box');
const tokenBlock = css['style.css'].slice(0, TOKENS_END);
// без флага g: с ним .test() запоминает позицию и через раз пропускает совпадения
const RAW = /#[0-9a-fA-F]{3,8}\b|\brgba?\(\s*\d/;

test('ниже блока токенов в CSS нет сырых цветов', () => {
  for (const [name, text] of Object.entries(css)) {
    const body = name === 'style.css' ? text.slice(TOKENS_END) : text;
    const bad = body.split('\n')
      .map((l, i) => [i + 1, l])
      .filter(([, l]) => RAW.test(l) && !l.includes('text-shadow'))   // тень под текстом на цветной заливке — не тема
      .map(([n, l]) => `${name}:${n}: ${l.trim().slice(0, 70)}`);
    assert.deepEqual(bad, [], 'цвет мимо токенов — в тёмной теме останется светлым');
  }
});

test('во фронтовом JS нет сырых цветов', () => {
  const bad = [];
  for (const f of js) {
    read(f).split('\n').forEach((l, i) => {
      if (RAW.test(l)) bad.push(`${f}:${i + 1}: ${l.trim().slice(0, 70)}`);
    });
  }
  assert.deepEqual(bad, [], 'разметка задаёт цвет мимо токенов');
});

test('каждый используемый токен объявлен', () => {
  const declared = new Set([...tokenBlock.matchAll(/(--[a-z0-9-]+)\s*:/g)].map(m => m[1]));
  const used = new Set();
  [...Object.values(css), ...js.map(read)].forEach(text =>
    [...text.matchAll(/var\((--[a-z0-9-]+)/g)].forEach(m => used.add(m[1])));
  const missing = [...used].filter(t => !declared.has(t) && t !== '--d');   // --d: глубина вложенности, ставится инлайном
  assert.deepEqual(missing, [], 'используется токен, которого нет в :root');
});

test('тёмная тема переопределяет все поверхности и текст', () => {
  const dark = tokenBlock.slice(tokenBlock.indexOf(':root[data-theme="dark"]'));
  assert.ok(dark.length > 200, 'блок тёмной темы не найден');
  for (const t of ['--bg', '--bg2', '--panel', '--panel2', '--line', '--line2',
    '--text', '--muted', '--nav', '--green', '--amber', '--red', '--blue', '--hover', '--onfill']) {
    assert.ok(new RegExp(`${t}\\s*:`).test(dark), `в тёмной теме не переопределён ${t}`);
  }
});

test('тему выбирает скрипт до первой отрисовки', () => {
  const html = read('index.html');
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.includes('applyTheme'), 'выбор темы ушёл из <head> — экран будет моргать белым');
  assert.ok(head.includes('prefers-color-scheme'), 'системная тема не учитывается');
  assert.ok(head.indexOf('applyTheme') > head.indexOf('style.css'), 'скрипт темы стоит до стилей');
});
