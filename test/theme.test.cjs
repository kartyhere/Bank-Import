'use strict';
const test = require('node:test');
const assert = require('node:assert');
const T = require('../src/theme.js');

// The text and background pairs the page uses (style.css), resting and hovered.
const PAIRS = [
  ['text', 'bg'], ['text', 'surface'], ['text', 'raised'], ['text', 'sunken'], ['text', 'hover'], ['text', 'selected'],
  ['text', 'self'], ['text', 'brand-soft'], ['text', 'warn-soft'], ['text', 'danger-soft'],
  ['muted', 'bg'], ['muted', 'surface'], ['muted', 'raised'], ['muted', 'sunken'], ['muted', 'hover'], ['muted', 'selected'], ['muted', 'brand-soft'],
  ['brand', 'surface'], ['brand', 'brand-soft'], ['brand', 'selected'], ['link', 'raised'],
  ['brand-ink', 'brand-fill'], ['brand-ink', 'brand-hover'], ['danger-ink', 'danger'],
  ['danger', 'surface'], ['danger', 'danger-soft'], ['warn', 'surface'], ['warn', 'warn-soft'],
  ['danger-row-text', 'danger-row'],
];
const BAND_PAIRS = [['band-text', 'band'], ['band-text', 'band-2'], ['band-muted', 'band'], ['band-muted', 'band-2'], ['band-accent', 'band'], ['band-hover-ink', 'band-hover']];

function check(vars, label) {
  const v = (k) => vars[`--t-${k}`] || vars[`--${k}`];
  for (const [fg, bg] of PAIRS) {
    const r = T.contrast(v(fg), v(bg));
    assert.ok(r >= 4.5, `${label}: ${fg} ${v(fg)} on ${bg} ${v(bg)} is ${r.toFixed(2)}:1`);
  }
  if (vars['--band']) for (const [fg, bg] of BAND_PAIRS) {
    const r = T.contrast(v(fg), v(bg));
    assert.ok(r >= 4.5, `${label}: ${fg} on ${bg} is ${r.toFixed(2)}:1`);
  }
}

test('every preset palette keeps text readable, dark and light', () => {
  for (const key of ['black', 'ocean']) for (const mode of ['dark', 'light']) {
    const r = T.resolve({ palette: key, mode });
    assert.strictEqual(r.mode, mode);
    check(r.vars, `${key} ${mode}`);
  }
  assert.deepStrictEqual(T.resolve({ palette: 'graphite', mode: 'light' }).vars, {}, 'Graphite comes from style.css');
});

test('custom colours: any three colours keep text readable, light or dark from the background', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const col = () => `#${[0, 0, 0].map(() => Math.floor(rnd() * 256).toString(16).padStart(2, '0')).join('')}`;
  const awkward = [['#777777', '#777777', '#777777'], ['#ffffff', '#ffffff', '#ffffff'], ['#000000', '#000000', '#000000'], ['#ff0000', '#00ff00', '#0000ff'], ['#fff6c8', '#ffe100', '#ffffff'], ['#3b2a1e', '#d9822b', '#c8a27a']];
  const sets = awkward.concat(Array.from({ length: 400 }, () => [col(), col(), col()]));
  for (const [bg, primary, highlight] of sets) {
    const r = T.resolve({ palette: 'custom', custom: { bg, primary, highlight } });
    assert.strictEqual(r.mode, T.modeFor(bg));
    assert.strictEqual(r.vars['--t-bg'], bg, 'the background picked is the one used');
    assert.strictEqual(r.vars['--t-brand-fill'], primary, 'the primary picked fills the buttons');
    check(r.vars, `custom ${bg} ${primary} ${highlight}`);
  }
});

test('saved choices are cleaned: old day and night, unknown palettes, bad colours', () => {
  assert.deepStrictEqual(T.clean({ mode: 'day', palette: 'nope' }), { mode: 'light', palette: 'graphite', custom: T.CUSTOM_DEFAULT });
  assert.strictEqual(T.clean({ mode: 'night' }).mode, 'dark');
  assert.strictEqual(T.clean({}).mode, 'dark');
  assert.deepStrictEqual(T.clean({ palette: 'custom', custom: { bg: 'red', primary: '#ABCDEF', highlight: '#12345' } }).custom, { ...T.CUSTOM_DEFAULT, primary: '#abcdef' });
  assert.strictEqual(T.clean({ palette: '__proto__' }).palette, 'graphite');
});
