'use strict';
// Themes (0.20.0, karty 21 Dec 2026): Graphite (the simple block look, the default), Black, Blue and green, and Custom,
// each in dark and light except Custom, whose light or dark follows the background picked. Graphite's colours live
// in style.css; the others are worked out here from three colours (background, primary, highlight) so that every
// text keeps at least 4.5:1 against what is behind it, hovered or not. Loaded by the main, sign-in and license windows,
// and by the unit tests (module.exports).
(function (root) {
  const hexOk = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim());
  const rgb = (h) => { const v = h.replace('#', ''); return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)); };
  const hex = (c) => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
  const mix = (a, b, t) => { const x = rgb(a); const y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
  const lum = (h) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; const [r, g, b] = rgb(h); return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const contrast = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // The text colour (of a few) that reads best on bg.
  const bestOn = (bg, list) => list.reduce((best, c) => (contrast(c, bg) > contrast(best, bg) ? c : best), list[0]);
  // Moves colour c toward `to` in small steps until it reaches `min` against every background; `to` must pass.
  function reach(c, backs, min, to) {
    for (let t = 0; t <= 1.0001; t += 0.04) {
      const x = mix(c, to, Math.min(t, 1));
      if (backs.every((b) => contrast(x, b) >= min)) return x;
    }
    return to;
  }
  // Backs off a tint (from base toward colour) until text still reads at `min` on it.
  function tint(base, colour, amount, texts, min) {
    for (let t = amount; t > 0; t -= 0.02) {
      const x = mix(base, colour, t);
      if (texts.every((tx) => contrast(tx, x) >= min)) return x;
    }
    return base;
  }

  const PALETTES = {
    graphite: { name: 'Graphite', note: 'The standard look' },
    black: { name: 'Black', note: 'Pure black and white',
      dark: { bg: '#000000', primary: '#ffffff', highlight: '#7fb0ff' },
      light: { bg: '#ffffff', primary: '#000000', highlight: '#1659c4' } },
    ocean: { name: 'Blue and green', note: 'Blue-black with light green',
      dark: { bg: '#0a1220', primary: '#8ee6b0', highlight: '#5fa8ff' },
      light: { bg: '#e3eefa', primary: '#0f3a63', highlight: '#1d7a4c' } },
    custom: { name: 'Custom', note: 'Your own colours' },
  };
  const CUSTOM_DEFAULT = { bg: '#1b1a17', primary: '#e8b04a', highlight: '#58a6c9' };
  const BASE = {
    dark: { text: '#f2f1ee', danger: '#ff6259', warn: '#f2a516' },
    light: { text: '#101014', danger: '#b3261e', warn: '#8a5800' },
  };

  // Light or dark for a background colour.
  const modeFor = (bg) => (contrast('#f2f1ee', bg) >= contrast('#101014', bg) ? 'dark' : 'light');

  // Every --t-* token (and the light theme's dark bands) from three colours.
  function derive({ bg, primary, highlight }, modeIn) {
    const mode = modeIn || modeFor(bg);
    const dark = mode === 'dark';
    let text = bestOn(bg, [BASE[mode].text, BASE.dark.text, BASE.light.text]);
    if (contrast(text, bg) < 7) text = bestOn(bg, ['#ffffff', '#000000']);
    // A step lighter or darker for panels, unless that would bring them too close to the text (mid-tone backgrounds).
    const away = contrast(text, '#000000') > contrast(text, '#ffffff') ? '#000000' : '#ffffff';
    const step = (to, t) => { const x = mix(bg, to, t); return contrast(text, x) >= 4.6 ? x : mix(bg, away, t); };
    const surface = dark ? bg : step('#ffffff', 0.7);
    const raised = step('#ffffff', dark ? 0.045 : 0.85);
    const sunken = dark ? mix(bg, '#000000', 0.45) : step('#ffffff', 1);
    const page = [bg, surface, raised, sunken];
    const hover = tint(surface, highlight, dark ? 0.1 : 0.08, [text], 7);
    const selected = tint(surface, highlight, dark ? 0.24 : 0.2, [text], 7);
    const self = contrast(text, mix(surface, text, 0.05)) >= 4.6 ? mix(surface, text, 0.05) : mix(surface, away, 0.05);
    const brandSoft = tint(surface, highlight, dark ? 0.16 : 0.13, [text], 7);
    const muted = reach(mix(text, bg, 0.34), [...page, hover, selected, self, brandSoft], 4.6, text);
    const brand = reach(highlight, [...page, brandSoft, selected, hover, self], 4.6, text);
    const brandInk = bestOn(primary, ['#f2f1ee', '#0b0b0c', '#ffffff', '#000000']);
    const brandHover = tint(primary, brandInk, 0.14, [brandInk], 4.5);
    const dangerSoft = tint(surface, BASE[mode].danger, dark ? 0.12 : 0.14, [text], 7);
    const danger = reach(BASE[mode].danger, [...page, dangerSoft, selected, hover], 4.6, text);
    const warnSoft = tint(surface, BASE[mode].warn, dark ? 0.12 : 0.18, [text], 7);
    const warn = reach(BASE[mode].warn, [...page, warnSoft, selected], 4.6, text);
    const dangerRow = tint(surface, BASE[mode].danger, dark ? 0.3 : 0.26, [text], 7);
    const t = {
      bg, surface, raised, sunken,
      line: mix(bg, text, dark ? 0.15 : 0.18), 'line-strong': mix(bg, text, dark ? 0.4 : 0.55),
      text, muted, placeholder: reach(mix(text, bg, 0.5), [sunken], 3.2, text), link: brand,
      brand, 'brand-fill': primary, 'brand-ink': brandInk, 'brand-hover': brandHover,
      'brand-soft': brandSoft, 'brand-line': mix(surface, highlight, 0.5),
      danger, 'danger-ink': bestOn(danger, ['#ffffff', '#0b0b0c']), 'danger-soft': dangerSoft,
      'danger-line': mix(surface, BASE[mode].danger, 0.5), 'danger-row': dangerRow,
      'danger-row-text': reach(danger, [dangerRow], 4.6, text),
      warn, 'warn-soft': warnSoft, 'warn-line': mix(surface, BASE[mode].warn, 0.5),
      hover, selected, self, scrim: dark ? 'rgba(0,0,0,.8)' : 'rgba(10,10,14,.5)',
    };
    const vars = {};
    for (const [k, v] of Object.entries(t)) vars[`--t-${k}`] = v;
    // Light themes keep a dark sidebar, top bar and table heads (karty, 19 Dec 2026: light was too white).
    if (!dark) {
      const band = reach(mix(primary, '#000000', 0.35), ['#f2f1ee'], 12, '#0b0b0c');
      const bandText = '#f2f1ee';
      Object.assign(vars, {
        '--band': band, '--band-2': mix(band, '#ffffff', 0.07), '--band-text': bandText,
        '--band-muted': reach(mix(bandText, band, 0.35), [band, mix(band, '#ffffff', 0.07)], 4.6, bandText),
        '--band-line': mix(band, bandText, 0.16), '--band-line-strong': mix(band, bandText, 0.36),
        '--band-accent': reach(highlight, [band], 4.6, bandText), '--band-hover': bandText, '--band-hover-ink': band,
      });
    }
    return { mode, vars };
  }

  // Saved choice: brc-theme (dark | light; old day | night), brc-palette, brc-custom ({bg, primary, highlight}).
  function cleanCustom(c) {
    const o = { ...CUSTOM_DEFAULT };
    if (c && typeof c === 'object') for (const k of Object.keys(o)) if (hexOk(c[k])) o[k] = c[k].trim().toLowerCase();
    return o;
  }
  function clean(p) {
    const mode = p && (p.mode === 'light' || p.mode === 'day') ? 'light' : 'dark';
    const palette = p && Object.hasOwn(PALETTES, p.palette) ? p.palette : 'graphite';
    return { mode, palette, custom: cleanCustom(p && p.custom) };
  }
  // The colours that go on the page for a choice (none for Graphite: style.css has them).
  function resolve(p) {
    const c = clean(p);
    if (c.palette === 'graphite') return { mode: c.mode, palette: c.palette, vars: {} };
    const seeds = c.palette === 'custom' ? c.custom : PALETTES[c.palette][c.mode];
    const d = derive(seeds, c.palette === 'custom' ? null : c.mode);
    return { mode: d.mode, palette: c.palette, vars: d.vars };
  }

  const api = { PALETTES, CUSTOM_DEFAULT, derive, resolve, clean, contrast, modeFor, mix };

  if (typeof document !== 'undefined') {
    const doc = document.documentElement;
    let set = [];
    let current = null;
    const load = () => {
      try {
        let custom = null;
        try { custom = JSON.parse(localStorage.getItem('brc-custom') || 'null'); } catch { /* default */ }
        return clean({ mode: localStorage.getItem('brc-theme'), palette: localStorage.getItem('brc-palette'), custom });
      } catch { return clean({}); }
    };
    api.load = load;
    api.current = () => ({ ...current, custom: { ...current.custom } });
    api.apply = (p, save) => {
      const c = clean(p);
      const r = resolve(c);
      set.forEach((k) => doc.style.removeProperty(k));
      set = Object.keys(r.vars);
      for (const [k, v] of Object.entries(r.vars)) doc.style.setProperty(k, v);
      doc.dataset.theme = r.mode;
      doc.dataset.palette = r.palette;
      current = { ...c, mode: c.palette === 'custom' ? r.mode : c.mode };
      if (save) {
        try {
          localStorage.setItem('brc-theme', current.mode);
          localStorage.setItem('brc-palette', c.palette);
          localStorage.setItem('brc-custom', JSON.stringify(c.custom));
        } catch { /* not saved; the theme still applies */ }
      }
      try { root.dispatchEvent(new CustomEvent('brc-theme', { detail: api.current() })); } catch { /* no listeners */ }
      return api.current();
    };
    api.apply(load(), false);
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BRCTheme = api;
}(typeof window !== 'undefined' ? window : globalThis));
