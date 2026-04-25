// Dashed-Circle Barcode Maker
// -----------------------------------------------------------------------------
// Each function below is independently editable. The pipeline is:
//
//   readOptions()  ->  encodeCode39()  ->  layoutBars()  ->  barsToCircles()
//                                                            |
//                                                            v
//                                                        renderSVG()
//
// Re-render is triggered on any input change via `bind()`.
// -----------------------------------------------------------------------------

// 1. Code 39 symbol table -----------------------------------------------------
// Each glyph is 9 modules: bar, space, bar, space, bar, space, bar, space, bar.
// '1' = wide module, '0' = narrow. A 1-module narrow space separates glyphs.
const CODE39 = {
  '0': '000110100', '1': '100100001', '2': '001100001', '3': '101100000',
  '4': '000110001', '5': '100110000', '6': '001110000', '7': '000100101',
  '8': '100100100', '9': '001100100',
  'A': '100001001', 'B': '001001001', 'C': '101001000', 'D': '000011001',
  'E': '100011000', 'F': '001011000', 'G': '000001101', 'H': '100001100',
  'I': '001001100', 'J': '000011100', 'K': '100000011', 'L': '001000011',
  'M': '101000010', 'N': '000010011', 'O': '100010010', 'P': '001010010',
  'Q': '000000111', 'R': '100000110', 'S': '001000110', 'T': '000010110',
  'U': '110000001', 'V': '011000001', 'W': '111000000', 'X': '010010001',
  'Y': '110010000', 'Z': '011010000',
  '-': '010000101', '.': '110000100', ' ': '011000100',
  '$': '010101000', '/': '010100010', '+': '010001010', '%': '000101010',
  '*': '010010100', // start/stop
};

// Mod-43 checksum alphabet (positions match the value used by the algorithm).
const CHECK_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';

// 2. Encoding -----------------------------------------------------------------
// Returns { ok, message, raw, encoded } where `encoded` is a string of '0'/'1'
// modules (1 = ink, 0 = gap), already wrapped with start/stop and inter-char
// gaps. `raw` is the full character string actually drawn beneath the bars.
function encodeCode39(input, { includeChecksum }) {
  const upper = (input || '').toUpperCase();
  const bad = [...upper].filter(c => !(c in CODE39) || c === '*');
  if (bad.length) {
    return { ok: false, message: `Unsupported character(s): ${[...new Set(bad)].join(' ')}` };
  }
  let payload = upper;
  if (includeChecksum && payload.length > 0) {
    let sum = 0;
    for (const ch of payload) sum += CHECK_ALPHABET.indexOf(ch);
    payload += CHECK_ALPHABET[sum % 43];
  }
  const framed = `*${payload}*`;
  const parts = [];
  for (let i = 0; i < framed.length; i++) {
    parts.push(CODE39[framed[i]]);
    if (i < framed.length - 1) parts.push('0'); // 1-narrow inter-character gap
  }
  return { ok: true, raw: payload, framed, parts };
}

// 3. Bar layout ---------------------------------------------------------------
// Walks the encoded segments and produces bar rectangles in user units.
// A "bar" entry is { x, w, ink } where ink is true for foreground bars.
function layoutBars(encoded, { narrow, ratio }) {
  const wide = narrow * ratio;
  const bars = [];
  let x = 0;
  for (let p = 0; p < encoded.parts.length; p++) {
    const seg = encoded.parts[p];
    if (seg.length === 1) {
      // Inter-character gap: one narrow space (no ink).
      bars.push({ x, w: narrow, ink: false });
      x += narrow;
      continue;
    }
    for (let i = 0; i < seg.length; i++) {
      const isBar = i % 2 === 0;
      const w = seg[i] === '1' ? wide : narrow;
      bars.push({ x, w, ink: isBar });
      x += w;
    }
  }
  return { bars, totalWidth: x };
}

// 4. Bars -> circle dots ------------------------------------------------------
// For every "ink" bar, fill the column with a vertical stack of circles.
// Diameter = bar width * (circleSize/100), spacing = diameter * (spacing/100).
// Stagger shifts every other column down by `staggerPct` of the pitch.
function barsToCircles(bars, { barHeight, circleSizePct, spacingPct, staggerPct }) {
  const dots = [];
  let columnIndex = 0;
  for (const bar of bars) {
    if (!bar.ink) continue;
    const diameter = bar.w * (circleSizePct / 100);
    if (diameter <= 0) { columnIndex++; continue; }
    const r = diameter / 2;
    const gap = diameter * (spacingPct / 100);
    const pitch = diameter + gap;
    const offset = (columnIndex % 2 === 1) ? pitch * (staggerPct / 100) : 0;

    // Center circles within the bar width.
    const cx = bar.x + bar.w / 2;

    // Place rows so the stack is centered vertically; clip to bar height.
    const rows = Math.max(1, Math.floor((barHeight + gap) / pitch));
    const stackHeight = rows * pitch - gap;
    let yStart = (barHeight - stackHeight) / 2 + r + offset;
    // If the stagger pushed us past the end, wrap one row up.
    if (yStart + (rows - 1) * pitch + r > barHeight + 0.0001) yStart -= pitch;

    for (let i = 0; i < rows; i++) {
      const cy = yStart + i * pitch;
      if (cy - r < -0.0001 || cy + r > barHeight + 0.0001) continue;
      dots.push({ cx, cy, r });
    }
    columnIndex++;
  }
  return dots;
}

// 5. Render to SVG ------------------------------------------------------------
function renderSVG(dots, layout, opts) {
  const {
    quiet, narrow, barHeight, fg, bg, transparent,
    showText, raw, hollow, stroke,
  } = opts;
  const padding = quiet * narrow;
  const textPadding = showText ? Math.max(14, narrow * 6) : 0;
  const width = layout.totalWidth + padding * 2;
  const height = barHeight + padding * 2 + textPadding;

  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('xmlns', svgNS);
  svg.setAttribute('viewBox', `0 0 ${fmt(width)} ${fmt(height)}`);
  svg.setAttribute('width', fmt(width));
  svg.setAttribute('height', fmt(height));
  svg.setAttribute('shape-rendering', 'geometricPrecision');

  if (!transparent) {
    const rect = document.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', '0');
    rect.setAttribute('y', '0');
    rect.setAttribute('width', fmt(width));
    rect.setAttribute('height', fmt(height));
    rect.setAttribute('fill', bg);
    svg.appendChild(rect);
  }

  const g = document.createElementNS(svgNS, 'g');
  g.setAttribute('transform', `translate(${fmt(padding)}, ${fmt(padding)})`);
  if (hollow) {
    g.setAttribute('fill', 'none');
    g.setAttribute('stroke', fg);
    g.setAttribute('stroke-width', fmt(stroke));
  } else {
    g.setAttribute('fill', fg);
  }
  for (const d of dots) {
    const c = document.createElementNS(svgNS, 'circle');
    c.setAttribute('cx', fmt(d.cx));
    c.setAttribute('cy', fmt(d.cy));
    c.setAttribute('r', fmt(d.r));
    g.appendChild(c);
  }
  svg.appendChild(g);

  if (showText && raw) {
    const t = document.createElementNS(svgNS, 'text');
    t.setAttribute('x', fmt(width / 2));
    t.setAttribute('y', fmt(barHeight + padding + textPadding * 0.85));
    t.setAttribute('text-anchor', 'middle');
    t.setAttribute('fill', fg);
    t.setAttribute('font-family', 'ui-monospace, SFMono-Regular, Menlo, monospace');
    t.setAttribute('font-size', fmt(textPadding * 0.78));
    t.setAttribute('letter-spacing', fmt(narrow * 0.4));
    t.textContent = `* ${raw} *`;
    svg.appendChild(t);
  }

  return svg;
}

// 6. Helpers ------------------------------------------------------------------
function fmt(n) {
  // Trim numbers to 3 decimals for compact, deterministic SVG output.
  if (!isFinite(n)) return '0';
  const r = Math.round(n * 1000) / 1000;
  return String(r);
}

function readOptions() {
  return {
    text: $('text').value,
    includeChecksum: $('includeChecksum').checked,
    showText: $('showText').checked,
    narrow: parseFloat($('narrow').value),
    ratio: parseFloat($('ratio').value),
    barHeight: parseFloat($('height').value),
    quiet: parseInt($('quiet').value, 10),
    circleSizePct: parseFloat($('circleSize').value),
    spacingPct: parseFloat($('spacing').value),
    staggerPct: parseFloat($('stagger').value),
    hollow: $('hollow').checked,
    stroke: parseFloat($('stroke').value),
    fg: $('fg').value,
    bg: $('bg').value,
    transparent: $('transparent').checked,
  };
}

function $(id) { return document.getElementById(id); }

// 7. Pipeline orchestrator ----------------------------------------------------
function rebuild() {
  const opts = readOptions();
  // Live-update slider value labels.
  $('narrowVal').textContent = `${opts.narrow.toFixed(1)} px`;
  $('ratioVal').textContent = `${opts.ratio.toFixed(1)}×`;
  $('heightVal').textContent = `${opts.barHeight} px`;
  $('quietVal').textContent = `${opts.quiet} modules`;
  $('circleSizeVal').textContent = `${opts.circleSizePct}%`;
  $('spacingVal').textContent = `${opts.spacingPct}%`;
  $('staggerVal').textContent = `${opts.staggerPct}%`;
  $('strokeVal').textContent = `${opts.stroke.toFixed(1)} px`;
  $('strokeWrap').style.display = opts.hollow ? '' : 'none';

  const enc = encodeCode39(opts.text, { includeChecksum: opts.includeChecksum });
  const errBox = $('errors');
  if (!enc.ok) {
    errBox.textContent = enc.message;
    $('stage').replaceChildren();
    $('stats').textContent = '—';
    $('encoded').textContent = '—';
    currentSVG = null;
    return;
  }
  errBox.textContent = '';

  const layout = layoutBars(enc, { narrow: opts.narrow, ratio: opts.ratio });
  const dots = barsToCircles(layout.bars, {
    barHeight: opts.barHeight,
    circleSizePct: opts.circleSizePct,
    spacingPct: opts.spacingPct,
    staggerPct: opts.staggerPct,
  });
  const svg = renderSVG(dots, layout, { ...opts, raw: enc.raw });
  $('stage').replaceChildren(svg);

  $('stats').textContent =
    `${dots.length} circles · ${layout.bars.filter(b => b.ink).length} bars · `
    + `${fmt(layout.totalWidth)} × ${opts.barHeight} px`;
  $('encoded').textContent = `*${enc.raw}*`;
  currentSVG = svg;
}

// 8. Export -------------------------------------------------------------------
let currentSVG = null;

function svgToString(svg) {
  // Ensure a standalone, namespaced document.
  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  const xml = new XMLSerializer().serializeToString(clone);
  return '<?xml version="1.0" encoding="UTF-8"?>\n' + xml;
}

function downloadSVG() {
  if (!currentSVG) return;
  const text = svgToString(currentSVG);
  const blob = new Blob([text], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const name = ($('text').value || 'barcode')
    .replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 40) || 'barcode';
  a.href = url;
  a.download = `${name}.svg`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function copySVG() {
  if (!currentSVG) return;
  const text = svgToString(currentSVG);
  try {
    await navigator.clipboard.writeText(text);
    flash($('copySvg'), 'Copied!');
  } catch {
    flash($('copySvg'), 'Copy failed');
  }
}

function flash(btn, label) {
  const old = btn.textContent;
  btn.textContent = label;
  setTimeout(() => { btn.textContent = old; }, 1100);
}

// 9. Defaults / reset ---------------------------------------------------------
const DEFAULTS = {
  text: 'HELLO-123',
  includeChecksum: false,
  showText: true,
  narrow: 3,
  ratio: 2.5,
  height: 120,
  quiet: 10,
  circleSize: 95,
  spacing: 20,
  stagger: 0,
  hollow: false,
  stroke: 1.5,
  fg: '#111111',
  bg: '#ffffff',
  transparent: false,
};

function applyDefaults() {
  for (const [k, v] of Object.entries(DEFAULTS)) {
    const el = $(k);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = v;
    else el.value = v;
  }
}

// 10. Wiring ------------------------------------------------------------------
function bind() {
  const ids = [
    'text', 'includeChecksum', 'showText',
    'narrow', 'ratio', 'height', 'quiet',
    'circleSize', 'spacing', 'stagger',
    'hollow', 'stroke',
    'fg', 'bg', 'transparent',
  ];
  for (const id of ids) {
    const el = $(id);
    const evt = (el.type === 'range' || el.type === 'color') ? 'input' : 'input';
    el.addEventListener(evt, rebuild);
    if (el.type === 'checkbox') el.addEventListener('change', rebuild);
  }
  $('downloadSvg').addEventListener('click', downloadSVG);
  $('copySvg').addEventListener('click', copySVG);
  $('reset').addEventListener('click', () => { applyDefaults(); rebuild(); });
}

bind();
rebuild();
