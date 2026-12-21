'use strict';
// Contrast check for the Electron smokes (karty, 21 Dec 2026: hovering a row in the UTR report in light mode washed the
// text out, and the other way round in dark mode). Runs inside the page: every text on screen is measured against the
// colour really behind it, first as it is, then with each hoverable thing (rows, buttons, tabs, sidebar items) hovered.
// Hover is copied from the page's own :hover rules onto a test class, so no mouse is needed.
// Fails under 4.5:1 for normal text and 3:1 for large text (WCAG AA). Disabled controls are left out.

const PAGE_AUDIT = String.raw`(() => {
  const HV = '__hv';
  // 1. A copy of every :hover rule that answers to the test class, placed right after the original.
  if (!window.__hvReady) {
    const copy = (list) => {
      for (let i = list.cssRules.length - 1; i >= 0; i--) {
        const r = list.cssRules[i];
        if (r.cssRules && !r.selectorText) { copy(r); continue; }
        if (!r.selectorText || !r.selectorText.includes(':hover')) continue;
        const sel = r.selectorText.replace(/:hover/g, '.' + HV);
        try { list.insertRule(sel + '{' + r.style.cssText + '}', i + 1); } catch { /* a selector this engine can't copy */ }
      }
    };
    for (const s of document.styleSheets) { try { copy(s); } catch { /* not readable */ } }
    window.__hvReady = true;
  }
  const subjects = new Set();
  const collect = (list) => {
    for (const r of list.cssRules) {
      if (r.cssRules && !r.selectorText) { collect(r); continue; }
      if (!r.selectorText || !r.selectorText.includes(':hover')) continue;
      for (const part of r.selectorText.split(',')) {
        const at = part.indexOf(':hover');
        if (at < 0) continue;
        const base = part.slice(0, at).trim() || '*';
        subjects.add(/[\s>+~]$/.test(base) ? base + '*' : base);
      }
    }
  };
  for (const s of document.styleSheets) { try { collect(s); } catch { /* not readable */ } }

  // 2. Colour maths.
  const parse = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c || ''); if (!m) return null; const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1]; };
  const over = (top, bottom) => { const a = top[3]; return [0, 1, 2].map((k) => top[k] * a + bottom[k] * (1 - a)).concat(1); };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const behind = (el) => {
    const stack = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const c = parse(getComputedStyle(e).backgroundColor);
      if (c && c[3] > 0) { stack.push(c); if (c[3] >= 1) break; }
    }
    let base = [255, 255, 255, 1];
    for (let i = stack.length - 1; i >= 0; i--) base = over(stack[i], base);
    return base;
  };
  const faded = (el) => { for (let e = el; e && e.nodeType === 1; e = e.parentElement) { if (Number(getComputedStyle(e).opacity) < 1) return true; } return false; };
  const shown = (el) => { if (!el.isConnected) return false; const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none'; };
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const off = (el) => el.closest('button:disabled, input:disabled, select:disabled, [aria-disabled="true"]') || faded(el);
  const where = (el) => { const bits = []; for (let e = el; e && e.nodeType === 1 && bits.length < 4; e = e.parentElement) bits.unshift(e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).filter((c) => c !== HV).join('.') : '')); return bits.join(' > '); };
  const big = (s) => { const px = parseFloat(s.fontSize); const w = Number(s.fontWeight) || 400; return px >= 24 || (px >= 18.66 && w >= 600); };
  const scope = (() => { const d = [...document.querySelectorAll('dialog')].filter((x) => x.open); return d.length ? d[d.length - 1] : document.body; })();
  const bad = new Map();
  const measure = (el, state) => {
    if (!shown(el) || !ownText(el) || off(el)) return;
    const s = getComputedStyle(el);
    const bg = behind(el);
    const fg0 = parse(s.color); if (!fg0) return;
    const fg = over(fg0, bg);
    const r = ratio(fg, bg);
    const need = big(s) ? 3 : 4.5;
    if (r + 0.005 < need) {
      const key = where(el) + '|' + hex(fg) + '|' + hex(bg) + '|' + state.split(':')[0];
      if (!bad.has(key)) bad.set(key, { state, at: where(el), text: el.textContent.trim().slice(0, 40), fg: hex(fg), bg: hex(bg), ratio: Math.round(r * 100) / 100, need });
    }
  };
  // 3. As it is.
  const texts = [...scope.querySelectorAll('*')].filter((el) => ownText(el) && shown(el));
  texts.forEach((el) => measure(el, 'rest'));
  // 4. Each hoverable thing hovered (with its parents, as a real mouse would), then its own texts measured.
  const targets = new Set();
  for (const sel of subjects) { try { scope.querySelectorAll(sel).forEach((el) => { if (shown(el)) targets.add(el); }); } catch { /* not a plain selector */ } }
  let n = 0;
  for (const t of targets) {
    if (n++ > 600) break;
    if (t.matches('button:disabled')) continue;
    const chain = []; for (let e = t; e && e.nodeType === 1; e = e.parentElement) chain.push(e);
    chain.forEach((e) => e.classList.add(HV));
    [t, ...t.querySelectorAll('*')].forEach((el) => measure(el, 'hover:' + where(t)));
    chain.forEach((e) => e.classList.remove(HV));
  }
  return { checked: texts.length, hovered: targets.size, bad: [...bad.values()] };
})()`;

module.exports = { PAGE_AUDIT };
