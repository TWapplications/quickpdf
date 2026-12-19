'use strict';
/* pdFU (browser edition) - a fast, offline PDF annotator in one HTML file.
 *
 * Rendering: pdf.js draws each page onto a canvas. Zooming first just stretches what is already drawn
 * (instant), then the visible pages are re-drawn sharply a moment later. Annotations are SVG on top of
 * the page, in PDF points, so they are always crisp.
 *
 * Saving: pdf-lib appends the annotations to each page as ordinary page content (so every viewer and
 * printer shows them). The list of streams we added, plus the annotation data, is stored in the PDF's
 * info dictionary, so pdFU can lift them off again and keep them editable when the file is reopened.
 */

/* ============================== constants ============================== */
const TOOLS = [            // the toolbar; 'shapes' is the drop-down of SHAPES below
  ['select', 'Select', 'V'], ['hand', 'Hand', 'H'], ['text', 'Text', 'T'], ['edittext', 'Edit text', 'D'], ['highlight', 'Highlight', ''],
  ['pen', 'Pen', 'P'], ['shapes', 'Shapes', ''], ['signature', 'Sign', 'S'], ['stamp', 'Stamp', 'C'], ['note', 'Comment', 'O'], ['hide', 'Hide', ''],
];
const HIDES = [                       // the Hide ▾ drop-down: draw a box, or select the words to cover
  ['whiteout', 'Whiteout – Draw', 'W'], ['whiteoutsel', 'Whiteout – Select text', 'Q'],
  ['redact', 'Redact – Draw', 'X'], ['redactsel', 'Redact – Select text', 'Z'],
];
const HLS = [['highlight', 'Highlight – Box', 'G'], ['highlightsel', 'Highlight – Select text', 'F'], ['hlpen', 'Highlight – Draw', 'I']];   // the Highlight ▾ drop-down
// select-text tools -> the kind of box they make
const HIDE_SEL = { whiteoutsel: 'whiteout', redactsel: 'redact', highlightsel: 'highlight' };
const SHAPES = [                    // the Shapes ▾ drop-down, in two columns (null = gap at the end of the first)
  ['rect', 'Box', 'R'], ['ellipse', 'Circle', 'E'], ['line', 'Line', 'L'], ['arrow', 'Arrow', 'A'],
  ['check', 'Check mark', 'Y'], ['cross', 'Cross', 'N'], ['bubble', 'Speech bubble', 'B'], ['cloud', 'Revision cloud', 'K'], ['marker', 'Numbered marker', 'M'],
];
const SHAPE_COL1 = 4, SHAPE_ROWS = 5;            // first column: the outlines; second: the click-to-place marks
const KEYED_TOOLS = [...TOOLS, ...SHAPES, ...HIDES, ...HLS].filter((t) => t[2]);
const TOOL_TIPS = {
  field: 'Add a form field: click on the page, or drag a box. Click a field to pick it. Esc stops',
  select: 'Select: click an item, drag to move, drag a corner to resize, Del to delete, double-click text to edit',
  hand: 'Hand: drag to scroll the page (middle mouse button works in any tool)',
  text: 'Text: click where you want to type. Esc or click elsewhere to finish',
  edittext: "Edit text: click a line of the PDF's own text to change it (same font and size when possible). Drag an edited line to move it",
  highlight: 'Highlight – Box: drag a see-through box over anything',
  highlightsel: 'Highlight – Select text: drag across words (double-click a word, triple-click a line) and they are highlighted line by line',
  rect: 'Box: drag an outline (hold Shift for a square). Corners in Style rounds them', ellipse: 'Circle: drag an outline (hold Shift for a circle)',
  line: 'Line: drag (hold Shift to snap to 45°)', underline: 'Underline: drag along the text',
  strike: 'Strikethrough: drag along the middle of the text',
  arrow: 'Arrow: drag from tail to point (hold Shift to snap to 45°)',
  bubble: 'Speech bubble: drag a box (or click), then type. Drag the round handle at the tail tip to point it',
  pen: 'Pen: draw freehand with the mouse',
  hlpen: 'Highlight – Draw: draw a wide see-through stroke freehand, to mark or circle anything',
  cloud: 'Revision cloud: drag a cloud outline around a change (hold Shift for a square)',
  check: 'Check mark: click to place one, or drag to set the size', cross: 'Cross: click to place one, or drag to set the size',
  marker: 'Numbered marker: click to place 1, 2, 3… Double-click a marker to change its number',
  stamp: 'Stamp: click to place, or drag to size it. Stamp ▾ picks a stamp, makes your own (date, signature line) and sets the size. Double-click a stamp to change it',
  signature: 'Signature: click to place, or drag to set the size. Esc to cancel',
  note: 'Comment: click to add a sticky note and type. Click a note to open it. Saved as real PDF comments: Adobe, Bluebeam and Edge show them too',
  whiteout: 'Whiteout: drag a white box to cover something (you can type on top of it)',
  redact: 'Redact: drag a black box. This covers content; use "Save redacted…" to permanently remove it',
  whiteoutsel: 'Whiteout – Select text: drag across words (double-click a word, triple-click a line) and they are covered in the page colour',
  redactsel: 'Redact – Select text: drag across words (double-click a word, triple-click a line) and they get a black box. Use "Save redacted copy…" to permanently remove them',
};
const DEFAULT_COLORS = {
  text: '#000000', highlight: '#ffeb3b', rect: '#e53935', rrect: '#e53935', cloud: '#e53935', hlpen: '#ffeb3b', ellipse: '#e53935', line: '#e53935', arrow: '#e53935',
  underline: '#e53935', strike: '#e53935', bubble: '#000000', pen: '#1e88e5', check: '#43a047', cross: '#e53935', marker: '#e53935', stamp: '#d32f2f',
  signature: '#0d2a8a', whiteout: '#ffffff', redact: '#000000', note: '#ffd200',
};
const SWATCHES = ['#000000', '#e53935', '#1e88e5', '#43a047', '#ffeb3b', '#ff9800', '#ec407a', '#8e24aa', '#ffffff'];
const BOX_KINDS = new Set(['rect', 'rrect', 'cloud', 'ellipse', 'highlight', 'whiteout', 'redact']);
const LINE_KINDS = new Set(['line', 'arrow', 'underline', 'strike']);
const STAMP_KINDS = new Set(['check', 'cross', 'marker', 'stamp']);     // click to place, keep proportions
const SQUARE_KINDS = new Set(['signature', ...STAMP_KINDS]);            // resize keeps proportions
const ROT_KINDS = SQUARE_KINDS;                                          // these can be turned (it.rot, degrees clockwise)
// turn a point around an item's centre (sign -1 undoes the item's turn)
function rotPt(it, x, y, sign = 1) {
  const a = (sign * (it.rot || 0) * Math.PI) / 180, cx = it.x + it.w / 2, cy = it.y + it.h / 2, c = Math.cos(a), s = Math.sin(a);
  return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
}
// corner radius of a rounded box: a fifth of the short side, at least 6pt, never more than half of it
// corner radius of a box (0 = square). 'rrect' is the old Rounded box shape, still shown for files that have one
const rrectRadius = (it) => { const m = Math.min(Math.abs(it.w), Math.abs(it.h)); return Math.min(m / 2, it.radius ?? (it.kind === 'rrect' ? Math.max(6, m * 0.2) : 0)); };
// Revision cloud: bumps (arcs bulging outwards) around the box, as cubic Béziers shared by the screen and the PDF.
const cloudBump = (it) => Math.max(6, Math.min(18, Math.min(Math.abs(it.w), Math.abs(it.h)) / 2));
function cloudSegs(it) {
  const { x, y, w, h } = it, d = cloudBump(it), pts = [];
  const side = (ax, ay, bx, by) => { const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / d)); for (let i = 0; i < n; i++) pts.push([ax + (bx - ax) * i / n, ay + (by - ay) * i / n]); };
  side(x, y, x + w, y); side(x + w, y, x + w, y + h); side(x + w, y + h, x, y + h); side(x, y + h, x, y);   // clockwise on screen
  const segs = [];
  for (let i = 0; i < pts.length; i++) {
    const A = pts[i], B = pts[(i + 1) % pts.length], c = Math.hypot(B[0] - A[0], B[1] - A[1]);
    if (c < 1e-6) continue;
    const r = c * 0.6, ux = (B[0] - A[0]) / c, uy = (B[1] - A[1]) / c, hh = Math.sqrt(r * r - c * c / 4);
    const cx = (A[0] + B[0]) / 2 - uy * hh, cy = (A[1] + B[1]) / 2 + ux * hh;         // centre on the inside
    const a0 = Math.atan2(A[1] - cy, A[0] - cx), span = 2 * Math.asin(c / (2 * r)), parts = 2, da = span / parts, k = (4 / 3) * Math.tan(da / 4) * r;
    for (let j = 0; j < parts; j++) {
      const t0 = a0 + j * da, t1 = t0 + da;
      const p0 = [cx + r * Math.cos(t0), cy + r * Math.sin(t0)], p3 = [cx + r * Math.cos(t1), cy + r * Math.sin(t1)];
      segs.push([p0, [p0[0] - k * Math.sin(t0), p0[1] + k * Math.cos(t0)], [p3[0] + k * Math.sin(t1), p3[1] - k * Math.cos(t1)], p3]);
    }
  }
  return segs;
}
// remembered Style settings: corner radius for new rounded boxes, size of new ticks / crosses / markers
const RADIUS_KEY = 'quickpdf.boxRadius.v1', MARK_SIZE_KEY = 'quickpdf.markSize.v1', MARK_KINDS = new Set(['check', 'cross', 'marker']);
function loadJson(key, dflt) { try { const v = JSON.parse(localStorage.getItem(key)); return v ?? dflt; } catch (e) { return dflt; } }
function saveJson(key, v) { try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* ignore */ } }
// Text and speech bubbles turned with their page (Pages view → Rotate): it.prot, a quarter turn
// (90 / 180 / 270, clockwise) around the centre of the item as it would be unturned.
const PROT_KINDS = new Set(['text', 'bubble']);
function protCentre(it) { if (it.pc) return it.pc; const b = bbox({ ...it, prot: 0 }); return [b.x + b.w / 2, b.y + b.h / 2]; }
// Turn an item with its page by q quarter turns clockwise; W × H is the page (as shown) before turning.
function turnPagePt(x, y, q, W, H) { for (let k = 0; k < q; k++) { [x, y] = [H - y, x]; [W, H] = [H, W]; } return [x, y]; }
function turnItemWithPage(it, q, W, H) {
  q = ((q % 4) + 4) % 4;
  if (!q) return;
  const T = (x, y) => turnPagePt(x, y, q, W, H);
  if (LINE_KINDS.has(it.kind)) { [it.x1, it.y1] = T(it.x1, it.y1); [it.x2, it.y2] = T(it.x2, it.y2); }
  else if (it.kind === 'pen') it.points = it.points.map(([x, y]) => T(x, y));
  else if (ROT_KINDS.has(it.kind)) {                  // keeps its size, turns with the page
    const [cx, cy] = T(it.x + it.w / 2, it.y + it.h / 2);
    it.x = cx - it.w / 2; it.y = cy - it.h / 2;
    it.rot = (((it.rot || 0) + 90 * q + 540) % 360) - 180;
  } else if (PROT_KINDS.has(it.kind)) {               // text and bubbles: the whole thing turns about its pivot
    const P = protCentre(it), P2 = T(...P), dx = P2[0] - P[0], dy = P2[1] - P[1];
    it.x += dx; it.y += dy;
    if (it.tx !== undefined) { it.tx += dx; it.ty += dy; }
    if (it.cover) it.cover = { ...it.cover, x: it.cover.x + dx, y: it.cover.y + dy };
    it.pc = P2; it.prot = ((it.prot || 0) + 90 * q) % 360;
    if (!it.prot) { delete it.prot; delete it.pc; }
  } else if (it.x !== undefined) {                    // boxes
    const [ax, ay] = T(it.x, it.y), [bx, by] = T(it.x + it.w, it.y + it.h);
    it.x = Math.min(ax, bx); it.y = Math.min(ay, by); it.w = Math.abs(bx - ax); it.h = Math.abs(by - ay);
  }
}
function protPt(it, x, y, sign = 1) {
  const [cx, cy] = protCentre(it), a = (sign * it.prot * Math.PI) / 180, c = Math.round(Math.cos(a)), sn = Math.round(Math.sin(a));
  return [cx + (x - cx) * c - (y - cy) * sn, cy + (x - cx) * sn + (y - cy) * c];
}
const DRAW_TOOLS = new Set([...BOX_KINDS, ...LINE_KINDS, 'bubble', 'pen', 'hlpen']);
const STAMP_SIZE = { check: 16, cross: 16, marker: 18, stamp: 26 };     // height in points
const BASE_MAX_PIXELS = 8e6;     // full-page canvas cap; above this, a sharp "detail" canvas covers the visible part
const MAX_SCALE = 16;
const FONT_CSS = 'Helvetica, Arial, sans-serif';
const BASELINE = 0.95, LINE_H = 1.2;   // text layout (same on screen and in the saved PDF)
const SIG_KEY = 'quickpdf.signatures.v1';
const META_KEY = 'QuickPDF';             // kept from the app's first name: older saved files use it

/* ============================== state ============================== */
const S = {
  pdfjs: null, pdf: null, pages: [], zoom: 1, tool: 'select',
  items: [], selected: new Set(), undo: [], redo: [], dirty: false, bm: [], bmTouched: false,
  fileName: null, fileHandle: null, baseBytes: null,
  colors: { ...DEFAULT_COLORS }, width: 2, fontSize: 12,
  sigs: { fav: null, items: [] }, activeSig: null,
  stamps: [{ id: 'copy', main: 'COPY' }],   // stamp designs (filled from storage at start)
  images: {},            // picture signatures in use: key -> PNG data URL (items refer to them by key)
  drag: null, editor: null, mouse: null, nextId: 1, docToken: 0,
};
const $ = (s) => document.querySelector(s);
const viewer = $('#viewer'), pagesEl = $('#pages');

/* ============================== embedded resources ============================== */
const resCache = new Map();
const pageRead = document.readyState === 'loading'          // the libraries sit below the app in the page
  ? new Promise((ok) => document.addEventListener('DOMContentLoaded', ok, { once: true })) : Promise.resolve();
async function resource(name) {
  if (resCache.has(name)) return resCache.get(name);
  await pageRead;
  const el = document.querySelector(`script[data-res="${name}"]`);
  if (!el) throw new Error('Missing embedded resource ' + name);
  const bin = atob(el.textContent.trim());
  const raw = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'));
  const out = new Uint8Array(await new Response(stream).arrayBuffer());
  resCache.set(name, out);
  return out;
}
function closeDoc(pdf) {
  try { (pdf.destroy ? pdf.destroy() : pdf.loadingTask?.destroy())?.catch?.(() => {}); } catch (e) { /* ignore */ }
}
const blobUrl = async (name, type) => URL.createObjectURL(new Blob([await resource(name)], { type }));

class EmbeddedData {                       // pdf.js asks this for fonts, character maps and decoders
  constructor() {}
  async fetch({ kind, filename }) {
    const folder = { cMapUrl: 'cmaps/', standardFontDataUrl: 'fonts/', wasmUrl: 'wasm/' }[kind];
    return (await resource(folder + filename)).slice();
  }
}

async function loadLibraries() {
  const [pdfUrl, workerUrl, libUrl] = await Promise.all([
    blobUrl('pdf.mjs', 'text/javascript'), blobUrl('pdf.worker.js', 'text/javascript'), blobUrl('pdf-lib.js', 'text/javascript')]);
  S.pdfjs = await import(pdfUrl);
  // classic worker: Chromium does not allow module workers on pages opened from a local file
  // One long-lived worker passed to every document, so closing a document never shuts it down.
  S.pdfWorker = S.pdfjs.PDFWorker.create({ port: new Worker(workerUrl) });
  await new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = libUrl; s.onload = ok; s.onerror = () => fail(new Error('pdf-lib failed to load'));
    document.head.appendChild(s);
  });
}
// The narrow stamp font (Oswald Bold, SIL Open Font License): on screen as a web font, stored in saved PDFs
async function loadStampFonts() {
  try { const f = new FontFace('QP Oswald', await resource('stampfont/oswald-700.woff'), { weight: '700' }); await f.load(); document.fonts.add(f); }
  catch (e) { console.warn('narrow stamp font', e); }     // stamps fall back to Arial Narrow
}
function docParams(bytes) {
  return { data: bytes, worker: S.pdfWorker, BinaryDataFactory: EmbeddedData, useWorkerFetch: false, cMapUrl: 'x/', cMapPacked: true,
           standardFontDataUrl: 'x/', useSystemFonts: false, fontExtraProperties: true, wasmUrl: 'x/', isEvalSupported: false, enableScripting: false };
}

/* ============================== small helpers ============================== */
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function dataUrlBytes(url) {
  const bin = atob(url.slice(url.indexOf(',') + 1)), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const imgUrls = new Map();             // short blob: URLs for the screen, so redrawing stays fast
function imgHref(key) {
  if (!imgUrls.has(key)) {
    if (!S.images[key]) return '';
    imgUrls.set(key, URL.createObjectURL(new Blob([dataUrlBytes(S.images[key])], { type: 'image/png' })));
  }
  return imgUrls.get(key);
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
let statusTimer = null;
function status(msg, ms = 0) {
  $('#status').textContent = msg;
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => ($('#status').textContent = TOOL_TIPS[S.tool] || ''), ms);
}
let toastTimer = null;
function toast(msg, sub = '', ms = 2200, warn = false) {   // short banner that fades away by itself
  const el = $('#toast');
  el.classList.toggle('warn', warn);
  el.innerHTML = esc(msg) + (sub ? `<span class="sub">${esc(sub)}</span>` : '');
  el.style.top = $('#main').getBoundingClientRect().top + 14 + 'px';   // just under the toolbar (and file tabs)
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}
function busy(on, text = 'Working…') { $('#busy').classList.toggle('on', on); $('#busy-text').textContent = text; }
const measureCtx = document.createElement('canvas').getContext('2d');
measureCtx.fontKerning = 'none';          // widths as the PDF will have them (PDF text isn't kerned)
const fontCss = (it) => (it.font ? `${it.font.italic ? 'italic ' : ''}${it.font.bold ? 'bold ' : ''}${it.size}px ${it.font.css}` : `${it.size}px ${FONT_CSS}`);
function textSize(it) {
  measureCtx.font = fontCss(it);
  const lines = it.text.split('\n');
  const w = Math.max(4, ...lines.map((l) => measureCtx.measureText(l).width));
  return { w, h: lines.length * it.size * LINE_H, lines };
}
function bbox(it) {
  if (BOX_KINDS.has(it.kind) || SQUARE_KINDS.has(it.kind) || it.kind === 'note' || it.kind === 'field') return { x: it.x, y: it.y, w: it.w, h: it.h };
  if (it.kind === 'bubble') {
    if (it.tx === undefined) return { x: it.x, y: it.y, w: it.w, h: it.h };
    const x = Math.min(it.x, it.tx), y = Math.min(it.y, it.ty);
    return { x, y, w: Math.max(it.x + it.w, it.tx) - x, h: Math.max(it.y + it.h, it.ty) - y };
  }
  if (it.kind === 'pen') {
    const xs = it.points.map((p) => p[0]), ys = it.points.map((p) => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  if (LINE_KINDS.has(it.kind)) {
    const x = Math.min(it.x1, it.x2), y = Math.min(it.y1, it.y2);
    return { x, y, w: Math.abs(it.x2 - it.x1), h: Math.abs(it.y2 - it.y1) };
  }
  const t = textSize(it);
  if (it.cover) {                                  // an edit of the PDF's text: its cover counts too
    const c = it.cover, x = Math.min(it.x, c.x), y = Math.min(it.y, c.y);
    return { x, y, w: Math.max(it.x + t.w, c.x + c.w) - x, h: Math.max(it.y + t.h, c.y + c.h) - y };
  }
  return { x: it.x, y: it.y, w: t.w, h: t.h };
}
function arrowHead(it) {
  const L = Math.max(9, it.width * 4), a = Math.atan2(it.y2 - it.y1, it.x2 - it.x1), d = (150 * Math.PI) / 180;
  return [[it.x2 + L * Math.cos(a + d), it.y2 + L * Math.sin(a + d)], [it.x2 + L * Math.cos(a - d), it.y2 + L * Math.sin(a - d)]];
}
// Word-wrap for speech bubbles. Arial has the same letter widths as the Helvetica used in the saved PDF.
function wrapText(text, size, maxW) {
  measureCtx.font = `${size}px ${FONT_CSS}`;
  const fits = (s) => measureCtx.measureText(s).width <= maxW;
  const out = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/(\s+)/)) {
      if (!word) continue;
      if (fits(line + word)) { line += word; continue; }
      if (line.trim()) out.push(line.trimEnd());
      line = /^\s+$/.test(word) ? '' : word;
      while (line && !fits(line)) {                    // a word longer than the bubble: break it
        let n = line.length - 1;
        while (n > 1 && !fits(line.slice(0, n))) n--;
        out.push(line.slice(0, n)); line = line.slice(n);
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}
const bubblePad = (it) => Math.max(4, it.size * 0.55);
function bubbleTextHeight(it) {
  return wrapText(it.text || ' ', it.size, Math.max(10, it.w - 2 * bubblePad(it))).length * it.size * LINE_H + 2 * bubblePad(it);
}
// Outline of a speech bubble: rounded box + tail. Returns the pieces both the screen and the PDF draw.
function bubbleGeom(it) {
  const { x, y, w, h } = it, r = Math.max(0, Math.min(8, w / 4, h / 4));
  const g = { r, tail: null };
  if (it.tx === undefined) return g;
  const tx = it.tx, ty = it.ty, inset = Math.max(1, it.width);
  let side = null;
  if (ty > y + h) side = 'b'; else if (ty < y) side = 't'; else if (tx < x) side = 'l'; else if (tx > x + w) side = 'r';
  if (!side) return g;
  const horiz = side === 'b' || side === 't', len = horiz ? w : h;
  const bw = Math.max(4, Math.min(22, Math.min(w, h) * 0.45, len - 2 * r - 2));
  if (horiz) {
    const cx = clamp(tx, x + r + bw / 2, x + w - r - bw / 2), ey = side === 'b' ? y + h : y, dir = side === 'b' ? -1 : 1;
    g.tail = { b1: [cx - bw / 2, ey], b2: [cx + bw / 2, ey], i1: [cx - bw / 2, ey + dir * inset], i2: [cx + bw / 2, ey + dir * inset], tip: [tx, ty] };
  } else {
    const cy = clamp(ty, y + r + bw / 2, y + h - r - bw / 2), ex = side === 'r' ? x + w : x, dir = side === 'r' ? -1 : 1;
    g.tail = { b1: [ex, cy - bw / 2], b2: [ex, cy + bw / 2], i1: [ex + dir * inset, cy - bw / 2], i2: [ex + dir * inset, cy + bw / 2], tip: [tx, ty] };
  }
  return g;
}
const CHECK_PTS = [[[0.12, 0.55], [0.4, 0.83], [0.9, 0.17]]];
const CROSS_PTS = [[[0.18, 0.18], [0.82, 0.82]], [[0.82, 0.18], [0.18, 0.82]]];
const stampWidth = (it) => Math.max(1, it.w * 0.13);
// The number's size by its digits, then shrunk (for this marker only) when it would not fit across the
// circle, measured in the bold font the saved PDF uses, so the screen and the file agree.
let markerBold = null;
function markerFont(it) {
  const label = String(it.n), base = it.h * (label.length >= 3 ? 0.4 : label.length === 2 ? 0.5 : 0.6);
  let w1;
  try { w1 = (markerBold ||= PDFLib.StandardFontEmbedder.for('Helvetica-Bold')).widthOfTextAtSize(label, 1); } catch (e) { w1 = label.length * 0.6; }
  return Math.min(base, (it.w * 0.8) / Math.max(w1, 0.01));
}
function contrastOn(hex) {
  const [r, g, b] = hexRgb(hex);
  return 0.299 * r + 0.587 * g + 0.114 * b > 0.6 ? '#000000' : '#ffffff';
}
// Stamps: bold wording in a rounded border, with optional smaller lines (a date, a note) and a signature line.
// Layout is in units where the main wording's font size is 1; a one-line stamp looks exactly as before.
const STAMP_SIZES = [['Small', 24], ['Medium', 36], ['Large', 52], ['Extra large', 72]];   // height of a one-line stamp, in points
const STAMP_SIZE_KEY = 'quickpdf.stampSize.v1';
const ST = { padY: 0.393, padX: 0.607, sub: 0.5, gap: 0.3, sigH: 1.25, sigMinW: 6 };
const STAMP_H1 = 2 * ST.padY + 1;                // height of a one-line stamp, in units
const stampPads = (it) => (it.dbl ? [ST.padX + 0.22, ST.padY + 0.12] : [ST.padX, ST.padY]);   // a double border needs more room
function stampDefaultH() { const v = +localStorage.getItem(STAMP_SIZE_KEY); return v >= 8 && v <= 200 ? v : 36; }
function setStampDefaultH(h) { try { localStorage.setItem(STAMP_SIZE_KEY, String(h)); } catch (e) { /* ignore */ } }
const stampLabel = (it) => stampLines(it)[0];
const stampLines = (it) => (it.lines?.length ? it.lines : [it.label || 'COPY']);
const STAMP_FONTS = { sans: ['Helvetica, Arial, sans-serif', 'Helvetica-Bold'], narrow: ["'QP Oswald', 'Arial Narrow', sans-serif", 'Oswald-Bold'], serif: ["'Times New Roman', Times, 'Liberation Serif', serif", 'Times-Bold'],
                      mono: ["'Courier New', Courier, 'Liberation Mono', monospace", 'Courier-Bold'] };
const stampFontCss = (it) => (STAMP_FONTS[it?.font] || STAMP_FONTS.sans)[0];
function stampUnits(label, it = null, ls = 0) {
  measureCtx.font = `bold 100px ${stampFontCss(it)}`;
  return measureCtx.measureText(label).width / 100 + ls * Math.max(0, [...label].length - 1);
}
const stampLineF = (it, i) => (i === 0 ? 1 : i === it.dateLine && it.bigDate ? 0.75 : ST.sub);
function stampLayout(it) {
  const lines = stampLines(it);
  const [px, py] = stampPads(it);
  let h = py + 1, w = stampUnits(lines[0], it, it.spacing || 0);
  lines.slice(1).forEach((t, j) => { const f = stampLineF(it, j + 1); h += ST.gap + f; w = Math.max(w, stampUnits(t, it) * f); });
  if (it.sigLine) { w = Math.max(w, ST.sigMinW); h += ST.gap + sigRowH(it, w); }
  return { wu: w + 2 * px, hu: h + py };
}
// Height of the signature row (units). The box width follows the wording, so a bigger signature
// only gets taller while it still fits across the stamp; with no signature it is space to sign by hand.
function sigRowH(it, innerW) {
  const want = ST.sigH * (it.sigScale || 1);
  if (!(it.img || it.sigStrokes)) return want;
  const xMark = !it.lineStyle || it.lineStyle === 'x';
  const avail = (innerW - (xMark ? stampUnits('X', it) * ST.sub + 0.12 : 0)) * 0.94;
  return Math.max(ST.sigH, Math.min(want + 0.1, avail / (it.sigAspect || 3)) - 0.1);
}
const stampAspect = (it) => { const l = stampLayout(it); return l.wu / l.hu; };
const stampHFor = (it, size) => size * stampLayout(it).hu / STAMP_H1;     // size = height a one-line stamp would have
const stampSizeOf = (it) => it.h * STAMP_H1 / stampLayout(it).hu;
// Where everything in a stamp goes, shared by the screen (SVG) and the saved PDF.
function stampParts(it) {
  const L = stampLayout(it), u = it.h / L.hu, sx = it.w / (L.wu * u), lines = stampLines(it);
  const bw = STAMP_H1 * u * (it.border === 'thin' ? 0.035 : 0.08), rr = it.square ? 0 : STAMP_H1 * u * 0.14, borders = [];
  if (it.dbl) {
    const t = bw * 0.55, g = bw * 1.5;
    borders.push({ x: it.x + t / 2, y: it.y + t / 2, w: it.w - t, h: it.h - t, r: rr, sw: t });
    borders.push({ x: it.x + g, y: it.y + g, w: it.w - 2 * g, h: it.h - 2 * g, r: Math.max(0, rr - g * 0.7), sw: t });
  } else if (it.border !== 'none') borders.push({ x: it.x + bw / 2, y: it.y + bw / 2, w: it.w - bw, h: it.h - bw, r: rr, sw: bw });
  const cx = it.x + it.w / 2, texts = [];
  const [px, py] = stampPads(it);
  let cur = it.y + py * u;
  lines.forEach((t, i) => {
    const f = stampLineF(it, i) * u;
    if (i) cur += ST.gap * u;
    const ls = i === 0 ? it.spacing || 0 : 0, w = Math.max(f * 0.2, stampUnits(t, it, ls) * f * sx);
    texts.push({ t, f, x: cx - w / 2, y: cur + 0.86 * f, w, ls, color: i === it.dateLine ? it.dateColor : null, outline: i === 0 && it.outline });
    cur += f;
  });
  let rule = null, sig = null;
  if (it.sigLine) {
    cur += ST.gap * u;
    const rowH = sigRowH(it, L.wu - 2 * px), f = ST.sub * u, x0 = it.x + px * u * sx, x2 = it.x + it.w - px * u * sx, base = cur + rowH * u - 0.05 * u;
    const xMark = !it.lineStyle || it.lineStyle === 'x';
    if (xMark) texts.push({ t: 'X', f, x: x0, y: base, w: stampUnits('X', it) * f });
    const x1 = xMark ? x0 + stampUnits('X', it) * f + 0.12 * u : x0;
    rule = { x1, x2, y: base, sw: STAMP_H1 * u * 0.036, dash: it.lineStyle === 'dash' ? [0.32 * u, 0.2 * u] : null };
    if (it.img || it.sigStrokes) {                // the signature sits on the line, dipping just below it
      const hMax = (rowH + 0.1) * u, wMax = (x2 - x1) * 0.94, a = it.sigAspect || 3;
      let h = hMax, w = h * a;
      if (w > wMax) { w = wMax; h = w / a; }
      sig = { x: x1 + (x2 - x1 - w) / 2, y: base + 0.18 * u - h, w, h };
      if (it.sigDx || it.sigDy) {                 // moved by hand in the stamp maker; its middle stays inside the stamp
        const mx = clamp(sig.x + w / 2 + (it.sigDx || 0) * u * sx, it.x, it.x + it.w), my = clamp(sig.y + h / 2 + (it.sigDy || 0) * u, it.y, it.y + it.h);
        sig.x = mx - w / 2; sig.y = my - h / 2;
      }
    }
  }
  return { borders, texts, rule, sig };
}
// ---- saved stamp designs (Stamp ▾ menu and the stamp creator) ----
const STAMPS_KEY = 'quickpdf.stamps.v1', STAMP_CUR_KEY = 'quickpdf.stampCur.v1', STAMP_WORD_KEY = 'quickpdf.stampWord.v1';
const STAMP_COLORS = ['#d32f2f', '#1e40af', '#2e7d32', '#222222'];
// stamps offer each month-name format twice: DEC 19/26 and Dec 19/26
const stampDateFmts = () => DATE_FMTS.flatMap((f) => (f.includes('MMM') ? [f, f.replace('MMM', 'Mmm')] : [f]));
const DATE_FMTS = ['MMM D/YY', 'MMM DD YYYY', 'MMM D, YYYY', 'D MMM YYYY', 'MM/DD/YYYY', 'DD/MM/YYYY', 'YYYY-MM-DD'];
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
// The date put on stamps: today, unless changed in the Stamp menu (for back- or post-dating; until pdFU closes)
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const stampDateNow = () => (S.stampDate && S.stampDate !== todayISO() ? new Date(S.stampDate + 'T12:00:00') : new Date());
function fmtDate(fmt, d = stampDateNow()) {
  const p2 = (n) => String(n).padStart(2, '0'), mon = MONTHS[d.getMonth()];
  const v = { YYYY: d.getFullYear(), YY: p2(d.getFullYear() % 100), MMM: mon, Mmm: mon[0] + mon.slice(1).toLowerCase(), MM: p2(d.getMonth() + 1), DD: p2(d.getDate()), D: d.getDate() };
  return fmt.replace(/YYYY|YY|MMM|Mmm|MM|DD|D/g, (k) => v[k]);
}
function loadStamps() {
  try { const v = JSON.parse(localStorage.getItem(STAMPS_KEY)); if (Array.isArray(v) && v.length) return v; } catch (e) { /* ignore */ }
  const list = [{ id: 'copy', main: 'COPY' }, { id: 'received', main: 'RECEIVED' }, { id: 'paid', main: 'PAID' },
                { id: 'received-signed', main: 'RECEIVED', date: 'MMM D/YY', sigLine: true },
                { id: 'received-dater', main: 'RECEIVED', date: 'MMM DD YYYY', bigDate: true, color: '#1e40af', dateColor: '#d32f2f',
                  outline: true, square: true, border: 'thin', sigLine: true, lineStyle: 'dash' }];
  const old = localStorage.getItem(STAMP_WORD_KEY);     // wording picked before stamp designs existed
  if (old) {
    let s = list.find((x) => x.main === old && !x.date);
    if (!s) list.push(s = { id: 's' + Date.now(), main: old });
    try { localStorage.setItem(STAMP_CUR_KEY, s.id); } catch (e) { /* ignore */ }
  }
  return list;
}
function saveStamps() { try { localStorage.setItem(STAMPS_KEY, JSON.stringify(S.stamps)); } catch (e) { /* ignore */ } }
const curStamp = () => S.stamps.find((s) => s.id === localStorage.getItem(STAMP_CUR_KEY)) || S.stamps[0];
function setCurStamp(id) { try { localStorage.setItem(STAMP_CUR_KEY, id); } catch (e) { /* ignore */ } updateStampButton(); }
// A design -> the fields of a stamp item. The date is today's, written in as plain text.
function stampFromDesign(d, withSigData = true) {
  // each line in capitals (the default) or as typed; the date's case comes with its format
  const lines = [d.lower ? d.main || 'COPY' : (d.main || 'COPY').toUpperCase()];
  if (d.date) lines.push(fmtDate(d.date));
  if (d.extra) lines.push(d.extraLower ? d.extra : d.extra.toUpperCase());
  const out = { label: lines[0], lines, sigLine: !!d.sigLine, dbl: d.border === 'double' || !!d.dbl };
  if (d.color) out.color = d.color;
  if (d.date) { out.dateLine = 1; if (d.bigDate) out.bigDate = true; if (d.dateColor) out.dateColor = d.dateColor; }
  if (d.border === 'thin' || d.border === 'none') out.border = d.border;
  if (d.square) out.square = true;
  if (d.outline) out.outline = true;
  if (d.sigLine && d.lineStyle && d.lineStyle !== 'x') out.lineStyle = d.lineStyle;
  if (d.sigLine && d.sigScale && d.sigScale !== 1) out.sigScale = d.sigScale;
  if (d.id) out.design = d.id;
  if (d.lower) out.lower = true;
  if (d.font && d.font !== 'sans') out.font = d.font;
  if (d.spacing) out.spacing = d.spacing;
  if (d.ink && d.ink < 1) out.ink = d.ink;
  const rot = (d.rot || 0) + (d.tilt ? stampTilt * d.tilt : 0);      // a slightly different tilt each time, like a hand stamp
  if (rot) out.rot = +rot.toFixed(1);
  const sig = d.sigLine && d.withSig && withSigData ? (sigById(d.sigId) || sigById(S.sigs.fav) || S.sigs.items[0]) : null;
  if (sig) {
    out.sigAspect = sig.aspect; out.sigColor = S.colors.signature;
    if (d.sigDx) out.sigDx = d.sigDx;
    if (d.sigDy) out.sigDy = d.sigDy;
    if (sig.img) { S.images[sig.imgKey] = sig.img; out.img = sig.imgKey; } else out.sigStrokes = sig.strokes;
  }
  return out;
}
let stampTilt = Math.random() * 2 - 1;                // -1..1, picked again after each stamp
const designName = (d) => [d.main, d.date && 'date', d.extra && d.extra.toLowerCase(), d.sigLine && (d.withSig ? 'signed' : 'signature line')].filter(Boolean).join(' + ');
const designH = (d) => d.h || stampHFor(stampFromDesign(d, false), stampDefaultH());   // each stamp has its own height (points)
const stampSizeFor = (kind) => (kind === 'stamp' ? designH(curStamp()) : S.markSize?.[kind] || STAMP_SIZE[kind]);
const sizeText = (pt) => `${(pt / 72).toFixed(2)} in · ${Math.round(pt * 25.4 / 72)} mm`;
const stampKindAspect = (kind) => (kind === 'stamp' ? stampAspect(stampFromDesign(curStamp(), false)) : 1);
function roundRectPath(x, y, w, h, r) {        // [svg path, list of pdf-lib ops builder]
  return `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
}
// ---- stamp box: wording, and which pages get a copy ----
const STAMP_SCOPE_KEY = 'quickpdf.stampScope.v1';
function parsePages(txt, n) {                 // "1-3, 5" -> Set of page indexes, or an error message
  const out = new Set();
  for (const part of txt.split(/[,;\s]+/).filter(Boolean)) {
    const m = part.match(/^(\d+)(?:-(\d+))?$/);
    if (!m) return `"${part}" isn't a page number or range like 2-4`;
    let a = +m[1], b = m[2] ? +m[2] : a;
    if (a > b) [a, b] = [b, a];
    if (a < 1 || b > n) return `This file has pages 1 to ${n}`;
    for (let i = a; i <= b; i++) out.add(i - 1);
  }
  return out.size ? out : 'Type the pages, e.g. 1-3, 5';
}
function stampGroup(it) { return it.group ? S.items.filter((i) => i.kind === 'stamp' && i.group === it.group) : [it]; }
function stampDialog(it, isNew) {
  const dlg = $('#dlg-stamp'), n = S.pages.length, group = stampGroup(it);
  const onPages = [...new Set(group.map((i) => i.page))].sort((a, b) => a - b);
  let scope = 'this', list = '';
  if (isNew) {
    try { ({ scope = 'this', list = '' } = JSON.parse(localStorage.getItem(STAMP_SCOPE_KEY)) || {}); } catch (e) { /* ignore */ }
  } else if (onPages.length === n && n > 1) scope = 'all';
  else if (onPages.length > 1) { scope = 'some'; list = onPages.map((p) => p + 1).join(', '); }
  $('#st-label').value = stampLabel(it);
  dlg.classList.toggle('lower', !!it.lower);
  const hasDate = it.dateLine && it.lines?.[it.dateLine] !== undefined;
  $('#st-date-line').style.display = hasDate ? '' : 'none';
  $('#st-dateline').value = hasDate ? it.lines[it.dateLine] : '';
  stampDialog.size = null;                          // a size button only changes the size when clicked
  markStampSize(isNew ? stampDefaultH() : stampSizeOf(it));
  $('#st-pages').style.display = n > 1 ? '' : 'none';
  $('#st-count').textContent = `(${n})`;
  $('#st-list').value = list;
  dlg.querySelector(`input[name="st-scope"][value="${scope}"]`).checked = true;
  $('#st-err').textContent = '';
  dlg.dataset.isNew = isNew ? '1' : '';
  stampDialog.it = it;
  dlg.showModal();
  if (isNew && n > 1) dlg.querySelector('input[name="st-scope"]:checked').focus(); else $('#st-label').select();
}
function markStampSize(h) {
  $('#st-sizes').querySelectorAll('[data-h]').forEach((b) => b.classList.toggle('on', Math.abs(+b.dataset.h - h) < 0.5));
}
$('#st-sizes').innerHTML = STAMP_SIZES.map(([n, h]) => `<button type="button" data-h="${h}">${n}</button>`).join('');
$('#st-sizes').onclick = (e) => { const b = e.target.closest('[data-h]'); if (b) { stampDialog.size = +b.dataset.h; markStampSize(stampDialog.size); } };
$('#st-list').addEventListener('focus', () => { $('#dlg-stamp input[value="some"]').checked = true; });
$('#dlg-stamp .st-quick').onclick = (e) => { const b = e.target.closest('[data-w]'); if (b) { $('#st-label').value = b.dataset.w; $('#st-label').focus(); } };
$('#st-cancel').onclick = () => $('#dlg-stamp').close();
$('#stamp-form').addEventListener('submit', (e) => {
  const it = stampDialog.it, dlg = $('#dlg-stamp'), n = S.pages.length;
  const cap = (t) => (it.lower ? t : t.toUpperCase());
  const label = cap($('#st-label').value.trim()).slice(0, 30) || 'COPY';
  const scope = dlg.querySelector('input[name="st-scope"]:checked')?.value || 'this';
  let pages = new Set([it.page]);
  if (n > 1 && scope === 'all') pages = new Set(S.pages.map((p) => p.index));
  if (n > 1 && scope === 'some') {
    const r = parsePages($('#st-list').value, n);
    if (typeof r === 'string') { e.preventDefault(); $('#st-err').textContent = r; $('#st-list').focus(); return; }
    pages = r;
  }
  if (it.dateLine && it.lines?.[it.dateLine] !== undefined) it.lines[it.dateLine] = $('#st-dateline').value.trim().slice(0, 30) || it.lines[it.dateLine];
  if (dlg.dataset.isNew) try { localStorage.setItem(STAMP_SCOPE_KEY, JSON.stringify({ scope, list: $('#st-list').value })); } catch (err) { /* ignore */ }
  applyStamp(it, label, pages, !dlg.dataset.isNew, stampDialog.size);
});
function applyStamp(it, label, pages, takeSnapshot, newH = null) {
  if (takeSnapshot) snapshot();               // a new stamp: undo already removes it and its copies in one go
  const group = stampGroup(it);
  it.group ||= 'st' + it.id;
  const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
  const size = newH || stampSizeOf(it);
  it.label = label;
  if (it.lines?.length) it.lines = [label, ...it.lines.slice(1)];
  it.h = stampHFor(it, size); it.y = cy - it.h / 2;
  it.w = it.h * stampAspect(it); it.x = cx - it.w / 2;
  for (const g of group) if (g !== it) {         // copies on other pages: same look, each stays where it is
    const c = g.x + g.w / 2, cy2 = g.y + g.h / 2;
    Object.assign(g, { ...it, id: g.id, page: g.page, lines: it.lines && [...it.lines] }); g.x = c - g.w / 2; g.y = cy2 - g.h / 2;
  }
  const have = new Map(group.map((g) => [g.page, g]));
  for (const p of pages) {
    if (have.has(p)) continue;
    const pg = S.pages[p];
    const x = clamp(it.x, 0, Math.max(0, pg.w - it.w)), y = clamp(it.y, 0, Math.max(0, pg.h - it.h));   // same spot, kept on the page
    S.items.push({ ...it, id: S.nextId++, page: p, x, y, lines: it.lines && [...it.lines] });
  }
  const drop = new Set(group.filter((g) => !pages.has(g.page)).map((g) => g.id));
  if (drop.size) { S.items = S.items.filter((i) => !drop.has(i.id)); drop.forEach((id) => S.selected.delete(id)); }
  const des = newH && S.stamps.find((d) => d.id === it.design);
  if (des) { des.h = +it.h.toFixed(1); saveStamps(); }          // next stamps of this kind come out at this size too
  changed();
  if (pages.size > 1) status(`Stamp "${label}" is on ${pages.size} pages. Double-click any of them to change the wording or pages.`, 6000);
}
const nextMarkerNumber = () => S.items.reduce((m, i) => (i.kind === 'marker' ? Math.max(m, i.n) : m), 0) + 1;
// Thin out freehand points (Douglas-Peucker), so drawings stay light.
function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = distToSeg(pts[i][0], pts[i][1], pts[a][0], pts[a][1], pts[b][0], pts[b][1]);
      if (d > best) { best = d; bi = i; }
    }
    if (best > eps) { keep[bi] = 1; stack.push([a, bi], [bi, b]); }
  }
  return pts.filter((_, i) => keep[i]).map(([x, y]) => [+x.toFixed(2), +y.toFixed(2)]);
}
function defaultSigSize(aspect, sig = null) {
  if (sig?.w) return [sig.w, sig.w / aspect];          // the size picked for this signature
  let h = 36, w = h * aspect;
  if (w > 170) { w = 170; h = 170 / aspect; }
  return [w, h];
}

/* ============================== opening documents ============================== */
async function openFile(file, handle = null) {
  if (FORM.on) { toast('Finish the form first', 'Done or Cancel at the top right', 4000); return false; }
  if (S.dirty && !confirm('You have unsaved changes. Open another file anyway?')) return false;
  const token = ++S.docToken;
  busy(true, 'Opening…');
  try {
    await libsReady;                             // a file opened in the first moment waits for the PDF engine
    let bytes = new Uint8Array(await file.arrayBuffer()), lock = null;
    const unlock = async () => {                 // password or limits: work on a plain copy, protected again when saved
      const u = await unlockPdf(bytes, file.name);
      if (!u) return false;
      bytes = u.bytes; lock = u.lock;
      return true;
    };
    if (looksEncrypted(bytes) && !(await unlock())) return false;
    let pdf;
    try { pdf = await S.pdfjs.getDocument(docParams(bytes.slice())).promise; }
    catch (e) {                                  // protected, though the quick look didn't see it
      if (e?.name !== 'PasswordException' || lock) throw e;
      if (!(await unlock())) return false;
      pdf = await S.pdfjs.getDocument(docParams(bytes.slice())).promise;
    }
    let items = [], hf = null, wm = null;
    // Our own earlier annotations? Lift them off the pages so they are editable again.
    let custom = null;
    try {
      const c = (await pdf.getMetadata())?.info?.Custom;      // a Map in pdf.js 6, a plain object before
      custom = c instanceof Map ? c.get(META_KEY) : c?.[META_KEY];
    } catch (e) { /* ignore */ }
    if (custom) {
      try {
        const res = await liftLayer(bytes, JSON.parse(custom));
        if (res) {
          closeDoc(pdf);
          bytes = res.bytes; items = res.items; hf = res.hf || null; wm = res.wm || null; Object.assign(S.images, res.images);
          pdf = await S.pdfjs.getDocument(docParams(bytes.slice())).promise;
        }
      } catch (e) { console.warn('Could not restore annotations as editable', e); }
    }
    // Sticky-note comments (from pdFU, Adobe, Bluebeam, Edge…) become notes you can open, edit and move
    let others = [];
    try {
      const imp = await importComments(pdf, bytes);
      if (imp.bytes) { closeDoc(pdf); bytes = imp.bytes; pdf = await S.pdfjs.getDocument(docParams(bytes.slice())).promise; }
      let id = items.reduce((m, it) => Math.max(m, it.id || 0), 0);
      for (const n of imp.notes) n.id = ++id;
      items = items.concat(imp.notes); others = imp.others;
    } catch (e) { console.warn('Could not read the comments', e); }
    const bm = await readOutline(pdf);
    let outlineMode = false;
    try { outlineMode = (await pdf.getPageMode()) === 'UseOutlines'; } catch (e) { /* ignore */ }
    if (token !== S.docToken) { closeDoc(pdf); return false; }
    if (S.pdf) closeDoc(S.pdf);
    if (NOTE) closeNote(true);
    Object.assign(S, { pdf, baseBytes: bytes, fileName: file.name, fileHandle: handle, items, hf, wm, others, undo: [], redo: [],
                       dirty: false, selected: new Set(), lock: lock && { ...lock, plain: bytes }, bm, bmTouched: false });
    bmSel = bmCur = null;
    if (bm.length && outlineMode && sideTab() !== 'bm') setSideTab('bm');      // the file asks to open with its bookmarks showing
    renderBookmarks();
    showLock();
    S.nextId = items.reduce((m, it) => Math.max(m, it.id || 0), 0) + 1;
    await buildPages();
    buildThumbs();                   // before zooming: the preview panel changes the width available
    $('#empty').style.display = 'none';
    openZoom();
    viewer.scrollTop = 0;
    renderAllAnnots();
    updateTitle();
    status(`Opened ${file.name}: ${pdf.numPages} page${pdf.numPages === 1 ? '' : 's'}` +
           ((n) => (n ? `, ${n} editable annotation${n === 1 ? '' : 's'}` : ''))(items.filter((it) => it.kind !== 'note').length) +
           (noteCount() ? `, ${noteCount()} comment${noteCount() === 1 ? '' : 's'} (see the Comments tab at the right)` : '') +
           '', 5000);
    loadFormFields().then((n) => {
      if (n && token === S.docToken) toast('This PDF is a form you can fill in', 'Click a field and type · Tab goes to the next field', 5000);
    }).then(() => { if (token === S.docToken) checkSigned(); })
      .then(() => {
        if (token !== S.docToken || S.signed) return;
        if (!S.lock) { if (!S.fieldById.size) ocrHint(token); return; }
        if (S.lock.user) toast('🔒 Password-protected PDF', 'it stays protected with the same password when you save', 5000);
        else toast('🔒 The author has limited this PDF', permsText(S.lock.perms).filter(([, v]) => v !== 'allowed').map(([k, v]) => `${k}: ${v}`).join(' · '), 7000, true);
      });
    return true;
  } catch (e) {
    console.error(e);
    alert('Could not open this file:\n' + e.message);
  } finally { busy(false); }
}

async function liftLayer(bytes, meta) {
  const P = PDFLib;
  if (!meta || !meta.layer || !Array.isArray(meta.items)) return null;
  const doc = await P.PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPages();
  const plan = [];
  for (const [pi, keys] of Object.entries(meta.layer)) {
    const page = pages[+pi];
    if (!page) return null;
    const refs = contentRefs(page.node);
    const keep = refs.filter((r) => !keys.includes(refKey(r)));
    if (refs.length - keep.length !== keys.length) return null;      // file was changed elsewhere: leave as is
    plan.push([page, keep, refs.filter((r) => keys.includes(refKey(r)))]);
  }
  for (const [page, keep, drop] of plan) {
    page.node.set(P.PDFName.of('Contents'), doc.context.obj(keep));
    drop.forEach((r) => doc.context.delete(r));
  }
  for (const [page] of plan) {           // our fonts, pictures and see-through settings, so a resave doesn't add more
    const res = page.node.Resources();
    if (!res) continue;
    for (const kind of ['XObject', 'Font', 'ExtGState']) {
      const d = res.lookup(P.PDFName.of(kind));
      if (!(d instanceof P.PDFDict)) continue;
      for (const [name] of d.entries()) if (name.asString().replace(/^\//, '').startsWith('QP')) d.delete(name);
    }
  }
  const info = doc.getInfoDict(), images = {};
  const imgRef = doc.catalog.get(P.PDFName.of(META_KEY + 'Images'));
  const imgDict = imgRef ? doc.context.lookup(imgRef) : null;
  if (imgDict instanceof P.PDFDict) {
    for (const [name, ref] of imgDict.entries()) {
      const s = doc.context.lookup(ref);
      if (s instanceof P.PDFRawStream) images[name.decodeText()] = 'data:image/png;base64,' + bytesToBase64(s.contents);
      if (ref instanceof P.PDFRef) doc.context.delete(ref);
    }
  }
  if (imgRef instanceof P.PDFRef) doc.context.delete(imgRef);
  doc.catalog.delete(P.PDFName.of(META_KEY + 'Images'));
  info.delete(P.PDFName.of(META_KEY));
  pruneUnreferenced(doc);
  return { bytes: await doc.save({ useObjectStreams: false }), items: meta.items, images, hf: meta.hf || null, wm: meta.wm || null };
}
// Drop every object nothing in the file refers to any more (what we took out on reopening), so saving
// again and again doesn't make the file grow.
function pruneUnreferenced(doc) {
  const P = PDFLib, ctx = doc.context, seen = new Set(), stack = [];
  const t = ctx.trailerInfo;
  for (const k of ['Root', 'Info', 'Encrypt']) if (t[k]) stack.push(t[k]);
  while (stack.length) {
    const o = stack.pop();
    if (o instanceof P.PDFRef) {
      if (seen.has(o.tag)) continue;
      seen.add(o.tag);
      const v = ctx.lookup(o);
      if (v) stack.push(v);
    } else if (o instanceof P.PDFDict) { for (const [, v] of o.entries()) stack.push(v); }
    else if (o instanceof P.PDFArray) { for (let i = 0; i < o.size(); i++) stack.push(o.get(i)); }
    else if (o instanceof P.PDFStream) stack.push(o.dict);
  }
  if (!seen.size) return;
  for (const [ref] of ctx.enumerateIndirectObjects()) if (!seen.has(ref.tag)) ctx.delete(ref);
}
const refKey = (r) => `${r.objectNumber} ${r.generationNumber}`;
function contentRefs(node) {
  const c = node.get(PDFLib.PDFName.of('Contents'));
  if (!c) return [];
  if (c instanceof PDFLib.PDFArray) return c.asArray().filter((x) => x instanceof PDFLib.PDFRef);
  return c instanceof PDFLib.PDFRef ? [c] : [];
}

/* ============================== page layout & rendering ============================== */
async function buildPages() {
  textQueue.clear();
  pagesEl.innerHTML = '';
  S.pages = [];
  const proxies = [];
  for (let i = 0; i < S.pdf.numPages; i += 64) {      // fetch page sizes in parallel batches
    const batch = [];
    for (let j = i; j < Math.min(i + 64, S.pdf.numPages); j++) batch.push(S.pdf.getPage(j + 1));
    proxies.push(...(await Promise.all(batch)));
  }
  for (let i = 0; i < S.pdf.numPages; i++) {
    const p = proxies[i];
    const vp = p.getViewport({ scale: 1 });
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.index = i;
    el.innerHTML = `<svg class="hl" viewBox="0 0 ${vp.width} ${vp.height}" preserveAspectRatio="none"></svg>` +
                   `<svg class="ann" viewBox="0 0 ${vp.width} ${vp.height}" preserveAspectRatio="none"></svg>` +
                   `<span class="num-badge">${i + 1}</span>` +
                   `<svg class="find" viewBox="0 0 ${vp.width} ${vp.height}" preserveAspectRatio="none"></svg>`;
    pagesEl.appendChild(el);
    S.pages.push({ index: i, proxy: p, w: vp.width, h: vp.height, transform: vp.transform.slice(), el,
                   hl: el.children[0], ann: el.children[1], find: el.lastElementChild, base: null, baseScale: 0, detail: null, detailScale: 0,
                   detailRect: null });
  }
  layoutPages();
  FIND.token++; FIND.hits = []; FIND.cur = -1; FIND.q = '';
  if ($('#find').classList.contains('on') && $('#find-input').value) setTimeout(() => runFind($('#find-input').value), 0);
  else findCount();
}
// Each page box is a whole number of SCREEN pixels (not CSS pixels), so the page image can be drawn
// exactly 1:1 with the screen. Any stretching, even by one pixel, makes text look soft.
function layoutPages() {
  const dpr = window.devicePixelRatio || 1;
  pagesEl.style.setProperty('--total-scale-factor', S.zoom);         // the text layers follow the zoom by themselves
  for (const pg of S.pages) {
    pg.devW = Math.max(1, Math.round(pg.w * S.zoom * dpr));
    pg.devH = Math.max(1, Math.round(pg.h * S.zoom * dpr));
    pg.el.style.width = pg.devW / dpr + 'px';
    pg.el.style.height = pg.devH / dpr + 'px';
  }
}
let lastDpr = window.devicePixelRatio || 1;
window.addEventListener('resize', () => {        // moved to another screen, or browser zoom changed
  const d = window.devicePixelRatio || 1;
  if (d !== lastDpr) { lastDpr = d; layoutPages(); }
});
function setZoom(z, anchor = null) {
  if (!S.pages.length) return;
  z = clamp(z, 0.1, 12);
  rememberZoom(z);
  const vr = viewer.getBoundingClientRect();
  const ax = anchor ? anchor.x : vr.left + vr.width / 2, ay = anchor ? anchor.y : vr.top + vr.height / 2;
  // remember which page point is under the anchor
  let ref = null;
  for (const pg of S.pages) {
    const r = pg.el.getBoundingClientRect();
    if (ay >= r.top - 7 && ay <= r.bottom + 7) { ref = { pg, px: (ax - r.left) / S.zoom, py: (ay - r.top) / S.zoom }; break; }
  }
  if (S.editor) commitEditor();
  S.zoom = z;
  layoutPages();
  if (ref) {
    const r2 = ref.pg.el.getBoundingClientRect();
    viewer.scrollLeft += r2.left + ref.px * z - ax;
    viewer.scrollTop += r2.top + ref.py * z - ay;
  }
  $('#zoom-label').textContent = Math.round(z * 100) + '%';
  wakeNav();
  if (S.selected.size) renderAllAnnots();      // resize handles depend on zoom
  scheduleRender(120);
}
// + / − buttons and Ctrl +/− step through these; the zoom menu lists them (Ctrl + wheel stays smooth)
const ZOOM_STEPS = [25, 50, 75, 90, 100, 110, 120, 130, 140, 150, 175, 200, 250, 300, 400];
function zoomStep(dir) {
  const cur = Math.round(S.zoom * 100);
  const next = dir > 0 ? ZOOM_STEPS.find((z) => z > cur) : [...ZOOM_STEPS].reverse().find((z) => z < cur);
  if (next) setZoom(next / 100);
}
const FIT_ICONS = [`<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="1.5"/><polyline points="9,9.5 6.5,12 9,14.5"/><polyline points="15,9.5 17.5,12 15,14.5"/><line x1="7" y1="12" x2="17" y2="12"/></svg>`, `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="3" width="12" height="18" rx="1.5"/><path d="M3 7V3h4M21 7V3h-4M3 17v4h4M21 17v4h-4"/></svg>`];      // fit width, fit page (in the zoom menu)
function buildZoomMenu() {
  const m = $('#zoom-menu');
  m.innerHTML = `<div class="fits"><button data-fit="w" title="Fit width (Ctrl+1)">${FIT_ICONS[0]}Width</button><button data-fit="p" title="Fit page (Ctrl+2)">${FIT_ICONS[1]}Page</button></div>` +
    `<div class="grid">${ZOOM_STEPS.map((z) => `<button data-z="${z}">${z}%</button>`).join('')}</div>` +
    `<label class="custom">Other size <input id="zoom-custom" type="text" inputmode="numeric" placeholder="e.g. 135"> %</label>`;
  m.onclick = (e) => {
    const f = e.target.closest('[data-fit]');
    if (f) { closeZoomMenu(); f.dataset.fit === 'w' ? fitWidth() : fitPage(); return; }
    const b = e.target.closest('[data-z]'); if (b) { setZoom(+b.dataset.z / 100); closeZoomMenu(); }
  };
  $('#zoom-custom').onkeydown = (e) => {
    if (e.key === 'Enter') {
      const v = parseFloat(e.target.value);
      if (v >= 10 && v <= 1200) { setZoom(v / 100); closeZoomMenu(); } else e.target.select();
    }
    if (e.key === 'Escape') closeZoomMenu();
    e.stopPropagation();                                  // typing a number must not trigger tool shortcuts
  };
  $('#zoom-label').onclick = () => (m.classList.contains('open') ? closeZoomMenu() : openZoomMenu());
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#zoom-menu, #zoom-label')) closeZoomMenu(); }, true);
}
function openZoomMenu() {
  const cur = Math.round(S.zoom * 100);
  document.querySelectorAll('#zoom-menu [data-z]').forEach((b) => b.classList.toggle('on', +b.dataset.z === cur));
  $('#zoom-custom').value = '';
  $('#zoom-menu').classList.add('open'); $('#zoom-label').classList.add('open');
}
function closeZoomMenu() {
  $('#zoom-menu').classList.remove('open'); $('#zoom-label').classList.remove('open');
  if (document.activeElement?.closest?.('#pagenav')) $('#viewer').focus({ preventScroll: true });   // keys go back to the page
}
let navWakeTimer = null;
function wakeNav() {                  // show the zoom box clearly for a moment after the zoom changes
  const n = $('#pagenav');
  n.classList.add('wake');
  clearTimeout(navWakeTimer);
  navWakeTimer = setTimeout(() => n.classList.remove('wake'), 1200);
}
function fitWidth(keep = true) {
  if (!S.pages.length) return;
  const cur = currentPage();
  const w = Math.max(...S.pages.map((p) => p.w));
  setZoom((viewer.clientWidth - 64) / w);
  rememberZoom('width');
  if (keep) goToPage(cur);
}
function fitPage() {
  if (!S.pages.length) return;
  const cur = currentPage(), pg = S.pages[cur];
  setZoom(Math.min((viewer.clientWidth - 64) / pg.w, (viewer.clientHeight - 40) / pg.h));
  rememberZoom('page');
  goToPage(cur);
}
// How new files open: the last zoom you chose (Fit width, Fit page or a size).
// Until you choose, pages fit the width but are never shown larger than 150%.
const ZOOM_KEY = 'quickpdf.zoom.v1';
let zoomRemembering = true;
function rememberZoom(v) {
  if (!zoomRemembering) return;
  try { localStorage.setItem(ZOOM_KEY, JSON.stringify(v)); } catch (e) { /* ignore */ }
}
function openZoom() {
  let pref = null;
  try { pref = JSON.parse(localStorage.getItem(ZOOM_KEY)); } catch (e) { /* ignore */ }
  zoomRemembering = false;
  try {
    if (pref === 'width') fitWidth(false);
    else if (pref === 'page') { fitPage(); }
    else if (typeof pref === 'number' && pref > 0) setZoom(pref);
    else {
      const w = Math.max(...S.pages.map((p) => p.w));
      setZoom(Math.min((viewer.clientWidth - 64) / w, 1.5));
    }
  } finally { zoomRemembering = true; }
  viewer.scrollTop = 0;
}
function currentPage() {
  const vr = viewer.getBoundingClientRect(), cy = vr.top + vr.height / 2;
  let best = 0, bd = 1e18;
  for (const pg of S.pages) {
    const r = pg.el.getBoundingClientRect();
    const d = cy < r.top ? r.top - cy : cy > r.bottom ? cy - r.bottom : 0;
    if (d < bd) { bd = d; best = pg.index; }
  }
  return best;
}
function goToPage(i) {
  if (!S.pages.length) return;
  i = clamp(i, 0, S.pages.length - 1);
  viewer.scrollTop += S.pages[i].el.getBoundingClientRect().top - viewer.getBoundingClientRect().top - 12;
}

let renderTimer = null, rendering = false, renderAgain = false;
function scheduleRender(delay = 0) { clearTimeout(renderTimer); renderTimer = setTimeout(renderLoop, delay); }
async function renderLoop() {
  if (rendering) { renderAgain = true; return; }
  rendering = true;
  const token = S.docToken;
  try {
    for (;;) {
      const job = nextRenderJob();
      if (!job || token !== S.docToken) break;
      try { await job(); } catch (e) { if (e?.name !== 'RenderingCancelledException') console.warn(e); }
    }
    evictFarPages();
    updatePageLabel();
  } finally {
    rendering = false;
    if (renderAgain) { renderAgain = false; scheduleRender(0); }
  }
}
function visibleRectFor(pg) {     // visible part of a page, in page points
  const r = pg.el.getBoundingClientRect(), v = viewer.getBoundingClientRect();
  const x0 = Math.max(r.left, v.left), y0 = Math.max(r.top, v.top), x1 = Math.min(r.right, v.right), y1 = Math.min(r.bottom, v.bottom);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: (x0 - r.left) / S.zoom, y: (y0 - r.top) / S.zoom, w: (x1 - x0) / S.zoom, h: (y1 - y0) / S.zoom };
}
function nextRenderJob() {
  if (!S.pages.length) return null;
  const v = viewer.getBoundingClientRect(), mid = v.top + v.height / 2;
  const target = Math.min(S.zoom * (window.devicePixelRatio || 1), MAX_SCALE);
  const near = S.pages.filter((pg) => {
    const r = pg.el.getBoundingClientRect();
    return r.bottom > v.top - v.height && r.top < v.bottom + v.height;
  }).sort((a, b) => {
    const ra = a.el.getBoundingClientRect(), rb = b.el.getBoundingClientRect();
    return Math.abs((ra.top + ra.bottom) / 2 - mid) - Math.abs((rb.top + rb.bottom) / 2 - mid);
  });
  for (const pg of near) {
    const cap = Math.sqrt(BASE_MAX_PIXELS / (pg.w * pg.h));
    const want = Math.min(target, cap);
    // redraw unless the image already matches the screen exactly (a bigger image shrunk down looks soft too)
    if (Math.abs(pg.baseScale - want) > want * 1e-3 || (target <= cap && pg.base && pg.base.width !== pg.devW)) return () => renderBase(pg, want, target <= cap);
    if (target <= cap && pg.detail) { pg.detail.remove(); pg.detail = null; pg.detailScale = 0; pg.detailRect = null; }
    if (target > cap) {
      const vis = visibleRectFor(pg);
      if (vis) {
        const d = pg.detailRect;
        const covered = d && vis.x >= d.x - 0.5 && vis.y >= d.y - 0.5 && vis.x + vis.w <= d.x + d.w + 0.5 && vis.y + vis.h <= d.y + d.h + 0.5;
        if (!covered || pg.detailScale < target * 0.97 || pg.detailScale > target * 1.5) return () => renderDetail(pg, target, vis);
      }
    }
  }
  return null;
}
async function renderBase(pg, scale, dropDetail) {
  const c = document.createElement('canvas'), gen = pg.gen || 0;     // gen: a form answer changed while drawing = draw again
  let vp, transform = null;
  if (dropDetail && pg.devW) {             // normal case: exactly the page box's screen pixels
    c.width = pg.devW; c.height = pg.devH;
    vp = pg.proxy.getViewport({ scale: pg.devW / pg.w });
    transform = [1, 0, 0, (pg.devH / pg.h) / (pg.devW / pg.w), 0, 0];
  } else {                                 // very high zoom: capped size, the detail canvas does the sharp part
    vp = pg.proxy.getViewport({ scale });
    c.width = Math.max(1, Math.floor(vp.width)); c.height = Math.max(1, Math.floor(vp.height));
  }
  c.className = 'base';
  // opaque canvas: the page is white anyway, and this lets the browser use its sharpest text smoothing
  await pg.proxy.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp, transform,
                          annotationMode: AM() }).promise;
  if (pg.base) pg.base.replaceWith(c); else pg.el.prepend(c);
  pg.base = c; pg.baseScale = (pg.gen || 0) === gen ? scale : 0;
  queueTextLayer(pg);
  if (dropDetail && pg.detail) { pg.detail.remove(); pg.detail = null; pg.detailScale = 0; pg.detailRect = null; }
}
async function renderDetail(pg, scale, vis) {
  const ex = vis.w * 0.15, ey = vis.h * 0.15;
  const r = { x: Math.max(0, vis.x - ex), y: Math.max(0, vis.y - ey) };
  r.w = Math.min(pg.w, vis.x + vis.w + ex) - r.x; r.h = Math.min(pg.h, vis.y + vis.h + ey) - r.y;
  const vp = pg.proxy.getViewport({ scale }), gen = pg.gen || 0;
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(r.w * scale)); c.height = Math.max(1, Math.ceil(r.h * scale));
  c.className = 'detail';
  await pg.proxy.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp, transform: [1, 0, 0, 1, -r.x * scale, -r.y * scale],
                          annotationMode: AM() }).promise;
  Object.assign(c.style, { left: (r.x / pg.w) * 100 + '%', top: (r.y / pg.h) * 100 + '%',
                           width: (c.width / scale / pg.w) * 100 + '%', height: (c.height / scale / pg.h) * 100 + '%' });
  if (pg.detail) pg.detail.replaceWith(c); else (pg.base ? pg.base.after(c) : pg.el.prepend(c));
  pg.detail = c; pg.detailScale = (pg.gen || 0) === gen ? scale : 0; pg.detailRect = r;
}
/* ============================== magnifier ============================== */
// A round lens that follows the mouse (Q or the lens button). It only looks: clicks go through to the page.
// Underneath, a quick enlarged copy of the page; on top, a sharp drawing of the area around the mouse,
// redrawn from the PDF as the mouse moves on; and the markups, drawn crisp at any power.
const LOUPE = { on: false, power: 3, D: 240, pg: null, x: 0, y: 0, cx: 0, cy: 0, k: 0, tile: null, busy: false, base: null, dirty: true, raf: 0 };
const loupeEl = document.createElement('div');
loupeEl.id = 'loupe';
loupeEl.innerHTML = '<div class="clip"><div class="stage"><canvas class="low"></canvas><canvas class="tile"></canvas><svg class="hl" preserveAspectRatio="none"></svg><svg class="ann" preserveAspectRatio="none"></svg></div></div><span class="pow"></span><span class="tip">Scroll to zoom · Esc to close</span>';

document.body.appendChild(loupeEl);
function setLoupe(on) {
  LOUPE.on = !!on && !!S.pdf;
  document.body.classList.toggle('loupe-on', LOUPE.on);
  $('#b-loupe')?.classList.toggle('on', LOUPE.on);
  if (!LOUPE.on) { loupeEl.style.display = 'none'; LOUPE.pg = null; LOUPE.tile = null; }
  else { loupeEl.classList.remove('used'); status('Magnifier: move over the page. Scroll = stronger or weaker. Q or Esc turns it off.', 5000); drawLoupe(); }
}
function loupeAt(e) {
  LOUPE.x = e.clientX; LOUPE.y = e.clientY;
  if (LOUPE.on && !LOUPE.raf) LOUPE.raf = requestAnimationFrame(() => { LOUPE.raf = 0; drawLoupe(); });
}
function drawLoupe() {
  if (!LOUPE.on) return;
  const el = document.elementsFromPoint(LOUPE.x, LOUPE.y).find((n) => n.classList?.contains('page'));
  const pg = el && S.pages.find((p) => p.el === el);
  if (!pg || !pg.base) { loupeEl.style.display = 'none'; return; }
  const r = el.getBoundingClientRect(), k = (r.width / pg.w) * LOUPE.power, D = LOUPE.D, st = loupeEl.querySelector('.stage');
  if (pg !== LOUPE.pg || Math.abs(k - LOUPE.k) > 1e-6) { LOUPE.tile = null; st.querySelector('.tile').style.display = 'none'; }
  if (pg !== LOUPE.pg || LOUPE.base !== pg.base) {            // the quick layer: the page as it is on screen, enlarged
    const low = st.querySelector('.low');
    low.width = pg.base.width; low.height = pg.base.height;
    low.getContext('2d').drawImage(pg.base, 0, 0);
    LOUPE.base = pg.base;
  }
  if (pg !== LOUPE.pg || LOUPE.dirty) {                        // the markups, as vectors
    for (const c of ['hl', 'ann']) {
      const sv = st.querySelector('svg.' + c);
      sv.setAttribute('viewBox', pg[c].getAttribute('viewBox')); sv.innerHTML = pg[c].innerHTML;
    }
    LOUPE.dirty = false;
  }
  LOUPE.pg = pg; LOUPE.k = k;
  LOUPE.cx = ((LOUPE.x - r.left) / r.width) * pg.w; LOUPE.cy = ((LOUPE.y - r.top) / r.height) * pg.h;   // page units under the mouse
  Object.assign(st.style, { width: pg.w * k + 'px', height: pg.h * k + 'px', transform: `translate(${D / 2 - LOUPE.cx * k}px, ${D / 2 - LOUPE.cy * k}px)` });
  Object.assign(loupeEl.style, { display: 'block', left: LOUPE.x - D / 2 + 'px', top: LOUPE.y - D / 2 + 'px' });
  loupeEl.querySelector('.pow').textContent = LOUPE.power + '×';
  const t = LOUPE.tile, m = D / 2 / k;                         // a fresh sharp area once the mouse nears the edge of the last one
  if (!t || LOUPE.cx - m < t.x || LOUPE.cx + m > t.x + t.w || LOUPE.cy - m < t.y || LOUPE.cy + m > t.y + t.h) loupeTile();
}
async function loupeTile() {
  if (LOUPE.busy) { LOUPE.again = true; return; }
  const pg = LOUPE.pg, k = LOUPE.k;
  if (!pg) return;
  LOUPE.busy = true; LOUPE.again = false;
  try {
    const dpr = window.devicePixelRatio || 1, half = (LOUPE.D * 1.5) / k;      // three lens-widths across
    const x = clamp(LOUPE.cx - half, 0, pg.w), y = clamp(LOUPE.cy - half, 0, pg.h);
    const w = Math.min(pg.w, LOUPE.cx + half) - x, h = Math.min(pg.h, LOUPE.cy + half) - y, sc = k * dpr;
    if (w <= 0 || h <= 0) return;
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w * sc)); c.height = Math.max(1, Math.ceil(h * sc));
    await pg.proxy.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: pg.proxy.getViewport({ scale: sc }),
                            transform: [1, 0, 0, 1, -x * sc, -y * sc], annotationMode: AM() }).promise;
    if (!LOUPE.on || LOUPE.pg !== pg || LOUPE.k !== k) return;  // moved to another page or power meanwhile
    c.className = 'tile';
    Object.assign(c.style, { left: x * k + 'px', top: y * k + 'px', width: c.width / dpr + 'px', height: c.height / dpr + 'px' });
    loupeEl.querySelector('.tile').replaceWith(c);
    LOUPE.tile = { x, y, w, h };
  } catch (err) { /* page closed while drawing */ }
  finally { LOUPE.busy = false; if (LOUPE.again && LOUPE.on) drawLoupe(); }
}
window.addEventListener('pointermove', loupeAt, { passive: true });
viewer.addEventListener('pointerleave', () => { if (LOUPE.on) loupeEl.style.display = 'none'; });
viewer.addEventListener('scroll', () => { if (LOUPE.on) drawLoupe(); }, { passive: true });
viewer.addEventListener('wheel', (e) => {                      // the wheel sets the power while the lens shows
  if (!LOUPE.on || e.ctrlKey || loupeEl.style.display === 'none') return;
  e.preventDefault();
  LOUPE.power = clamp(LOUPE.power + (e.deltaY < 0 ? 0.5 : -0.5), 2, 6);
  loupeEl.classList.add('used');                            // the hint fades once scrolled; it shows again next time the lens is turned on
  drawLoupe();
}, { passive: false });
function evictFarPages() {
  const v = viewer.getBoundingClientRect();
  for (const pg of S.pages) {
    const r = pg.el.getBoundingClientRect();
    if (r.bottom < v.top - 3 * v.height || r.top > v.bottom + 3 * v.height) {
      if (pg.base) { pg.base.remove(); pg.base = null; pg.baseScale = 0; }
      if (pg.detail) { pg.detail.remove(); pg.detail = null; pg.detailScale = 0; pg.detailRect = null; }
      if (pg.text && !pg.el.contains(window.getSelection()?.anchorNode)) { pg.text.remove(); pg.text = null; }
    }
  }
}
// Selectable text: an invisible layer of the page's words over the picture, built once per page (at zoom 1;
// CSS scales it), only for pages near the screen and only when the page drawing is idle.
const textQueue = new Set();
let textBusy = false;
function queueTextLayer(pg) { if (!pg.text) { textQueue.add(pg); pumpTextLayers(); } }
async function pumpTextLayers() {
  if (textBusy) return;
  textBusy = true;
  const token = S.docToken;
  try {
    while (textQueue.size && token === S.docToken) {
      if (rendering || S.drag) { await sleep(60); continue; }
      const pg = textQueue.values().next().value;
      textQueue.delete(pg);
      if (pg.text || !pg.base) continue;
      const div = document.createElement('div');
      div.className = 'textLayer';
      try {
        const tl = new S.pdfjs.TextLayer({ textContentSource: pg.proxy.streamTextContent(), container: div, viewport: pg.proxy.getViewport({ scale: 1 }) });
        await tl.render();
      } catch (e) { if (token === S.docToken) console.warn('text layer', e); continue; }
      if (token !== S.docToken || pg.text) continue;
      pg.text = div;
      pg.el.appendChild(div);
      await sleep(0);
    }
  } finally { textBusy = false; }
}
function updatePageLabel() {
  if (!S.pages.length) return;
  updateNav(currentPage());
  bmMarkCurrent();
}

/* ============================== page previews & page navigator ============================== */
// Previews are drawn only while the panel is open, only for previews near its visible part, and only
// when the main view has nothing left to draw, so they never slow down scrolling or zooming.
const THUMB_W = 124, THUMB_KEY = 'quickpdf.thumbs.v1', THUMB_KEEP = 150;
const thumbsEl = $('#thumbs');
let thumbObserver = null, thumbBusy = false, navCur = -1;
const thumbQueue = new Set();
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const thumbsWanted = () => { try { return JSON.parse(localStorage.getItem(THUMB_KEY)) ?? true; } catch (e) { return true; } };
const thumbsShown = () => document.body.classList.contains('thumbs-on');
function setThumbsShown(on) {
  document.body.classList.toggle('thumbs-on', on);
  $('#nav-thumbs').classList.toggle('on', on);
  if (on) { navCur = -1; updatePageLabel(); pumpThumbs(); }
  scheduleRender(30);
}
function buildThumbs() {
  thumbObserver?.disconnect();
  thumbQueue.clear();
  thumbsEl.innerHTML = '';
  navCur = -1;
  const frag = document.createDocumentFragment();
  for (const pg of S.pages) {
    const el = document.createElement('div');
    el.className = 'thumb';
    el.dataset.index = pg.index;
    const h = Math.round(THUMB_W * Math.min(pg.h / pg.w, 2));
    el.innerHTML = `<div class="pv" style="width:${THUMB_W}px;height:${h}px"></div><div class="n">${pg.index + 1}</div>`;
    pg.thumb = { el, pv: el.firstChild, canvas: null };
    frag.appendChild(el);
  }
  thumbsEl.appendChild(frag);
  thumbObserver = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const pg = S.pages[+e.target.dataset.index];
      if (!pg || !pg.thumb || pg.thumb.el !== e.target) continue;
      if (e.isIntersecting) { if (!pg.thumb.canvas) thumbQueue.add(pg); }
      else {
        thumbQueue.delete(pg);
        if (pg.thumb.canvas && thumbsEl.querySelectorAll('canvas').length > THUMB_KEEP) { pg.thumb.canvas.remove(); pg.thumb.canvas = null; }
      }
    }
    pumpThumbs();
  }, { root: thumbsEl, rootMargin: '400px 0px' });
  for (const pg of S.pages) thumbObserver.observe(pg.thumb.el);
  const many = S.pages.length > 1;
  $('#pagenav').classList.add('on');
  $('#pagenav').classList.toggle('single', !many);
  $('#nav-total').textContent = S.pages.length;
  // A one-page file has nothing to preview, so the panel stays shut unless the Comments or Bookmarks
  // tab was in use (or the file asks to open with its bookmarks showing); its button stays either way.
  setThumbsShown(thumbsWanted() && (many || sideTab() !== 'pages'));
}
async function pumpThumbs() {
  if (thumbBusy) return;
  thumbBusy = true;
  const token = S.docToken;
  try {
    while (thumbQueue.size && token === S.docToken && thumbsShown()) {
      if (rendering || S.drag) { await sleep(80); continue; }        // the main view always goes first
      // nearest to the current page first
      const cur = navCur < 0 ? 0 : navCur;
      let pg = null;
      for (const q of thumbQueue) if (!pg || Math.abs(q.index - cur) < Math.abs(pg.index - cur)) pg = q;
      thumbQueue.delete(pg);
      if (pg.thumb.canvas) continue;
      const dpr = window.devicePixelRatio || 1, vp = pg.proxy.getViewport({ scale: (THUMB_W * dpr) / pg.w });
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.floor(vp.width)); c.height = Math.max(1, Math.floor(vp.height));
      try { await pg.proxy.render({ canvasContext: c.getContext('2d'), viewport: vp, annotationMode: AM() }).promise; }
      catch (e) { continue; }
      if (token !== S.docToken || !pg.thumb) break;
      pg.thumb.canvas = c;
      pg.thumb.pv.appendChild(c);
      await sleep(0);
    }
  } finally { thumbBusy = false; }
}
function updateNav(cur) {
  if (cur === navCur) return;
  navCur = cur;
  const input = $('#nav-input');
  if (document.activeElement !== input) input.value = cur + 1;
  $('#nav-prev').disabled = cur <= 0;
  $('#nav-next').disabled = cur >= S.pages.length - 1;
  thumbsEl.querySelector('.thumb.cur')?.classList.remove('cur');
  const th = S.pages[cur]?.thumb?.el;
  if (th) {
    th.classList.add('cur');
    if (thumbsShown()) {                       // keep the current page's preview in view
      const r = th.getBoundingClientRect(), v = thumbsEl.getBoundingClientRect();
      if (r.top < v.top || r.bottom > v.bottom) thumbsEl.scrollTop += r.top - v.top - (v.height - r.height) / 2;
    }
  }
}
thumbsEl.addEventListener('click', (e) => { const th = e.target.closest('.thumb'); if (th) goToPage(+th.dataset.index); });
function topPage() {                 // the page at the top of the window (prev/next count from here)
  const top = viewer.getBoundingClientRect().top + 20;
  const i = S.pages.findIndex((pg) => pg.el.getBoundingClientRect().bottom > top);
  return i < 0 ? S.pages.length - 1 : i;
}
$('#nav-prev').onclick = () => goToPage(topPage() - 1);
$('#nav-next').onclick = () => goToPage(topPage() + 1);
$('#nav-thumbs').onclick = () => {
  const on = !thumbsShown();
  try { localStorage.setItem(THUMB_KEY, JSON.stringify(on)); } catch (e) { /* ignore */ }
  setThumbsShown(on);
};
$('#nav-input').addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Enter') {
    const n = parseInt(e.target.value, 10);
    if (n >= 1 && n <= S.pages.length) goToPage(n - 1);
    navCur = -1; e.target.blur(); updatePageLabel();
  } else if (e.key === 'Escape') { navCur = -1; e.target.blur(); updatePageLabel(); }
});
$('#nav-input').addEventListener('focus', (e) => e.target.select());
$('#nav-input').addEventListener('blur', () => { navCur = -1; updatePageLabel(); });

/* ============================== drawing annotations (SVG) ============================== */
// underline / strikethrough bars for a text item: [x, y, w, h] per line
function textDecoBars(it, widthOf) {
  if (!it.underline && !it.strike) return [];
  const out = [], th = Math.max(0.5, it.size * 0.065);
  it.text.split('\n').forEach((l, i) => {
    const w = widthOf(l); if (!w) return;
    const base = it.y + it.size * BASELINE + i * it.size * LINE_H;
    if (it.underline) out.push([it.x, base + it.size * 0.1, w, th]);
    if (it.strike) out.push([it.x, base - it.size * 0.3, w, th]);
  });
  return out;
}
function textDecoSvg(it, c) {
  measureCtx.font = fontCss(it);
  return textDecoBars(it, (l) => measureCtx.measureText(l).width).map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${c}"/>`).join('');
}
function itemSvg(it, z, inline = false) {
  if (it.kind === 'field') return fieldSvg(it, z);
  if (it.prot && PROT_KINDS.has(it.kind)) {
    const [cx, cy] = protCentre(it);
    return `<g transform="rotate(${it.prot} ${cx} ${cy})">${itemSvg({ ...it, prot: 0 }, z, inline)}</g>`;
  }
  if (it.rot && ROT_KINDS.has(it.kind))
    return `<g transform="rotate(${it.rot} ${it.x + it.w / 2} ${it.y + it.h / 2})">${itemSvg({ ...it, rot: 0 }, z, inline)}</g>`;
  if (it.dash && LINE_STYLE_KINDS.has(it.kind)) {
    const w = it.width || 2, da = it.dash === 'dot' ? `0.01 ${w * 2}` : `${w * 3} ${w * 2.5}`;
    return `<g stroke-dasharray="${da}" stroke-linecap="round">${itemSvg({ ...it, dash: null }, z, inline)}</g>`;
  }
  const editing = S.editor && S.editor.item && S.editor.item.id === it.id;
  if (editing && it.cover) return `<rect x="${it.cover.x}" y="${it.cover.y}" width="${it.cover.w}" height="${it.cover.h}" fill="${it.cover.c}"/>`;
  if (editing && it.kind !== 'bubble') return '';
  const k = it.kind, c = esc(it.color);
  switch (k) {
    case 'highlight': return `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="${c}" fill-opacity="0.5"/>`;
    case 'whiteout': case 'redact': return `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="${c}"/>`;
    case 'cloud': {
      const sg = cloudSegs(it);
      return `<path d="M${sg[0][0].join(' ')}${sg.map((q) => `C${q[1].join(' ')} ${q[2].join(' ')} ${q[3].join(' ')}`).join('')}Z" fill="none" stroke="${c}" stroke-width="${it.width}" stroke-linejoin="round"/>`;
    }
    case 'rect': case 'rrect': { const rr = rrectRadius(it); return `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="${rr}" ry="${rr}" fill="none" stroke="${c}" stroke-width="${it.width}"/>`; }
    case 'ellipse': return `<ellipse cx="${it.x + it.w / 2}" cy="${it.y + it.h / 2}" rx="${it.w / 2}" ry="${it.h / 2}" fill="none" stroke="${c}" stroke-width="${it.width}"/>`;
    case 'line': case 'underline': case 'strike':
      return `<line x1="${it.x1}" y1="${it.y1}" x2="${it.x2}" y2="${it.y2}" stroke="${c}" stroke-width="${it.width}" stroke-linecap="round"/>`;
    case 'arrow': {
      const [h1, h2] = arrowHead(it);
      return `<g stroke="${c}" stroke-width="${it.width}" stroke-linecap="round" stroke-linejoin="round" fill="none">` +
             `<line x1="${it.x1}" y1="${it.y1}" x2="${it.x2}" y2="${it.y2}"/><polyline points="${h1} ${it.x2},${it.y2} ${h2}"/></g>`;
    }
    case 'bubble': {
      const g = bubbleGeom(it), sw = it.width;
      let s = `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" rx="${g.r}" fill="#fff" stroke="${c}" stroke-width="${sw}"/>`;
      if (g.tail) {
        const T = g.tail, P = (p) => `${p[0]},${p[1]}`;
        s += `<polygon points="${P(T.i1)} ${P(T.b1)} ${P(T.tip)} ${P(T.b2)} ${P(T.i2)}" fill="#fff"/>` +
             `<polyline points="${P(T.b1)} ${P(T.tip)} ${P(T.b2)}" fill="none" stroke="${c}" stroke-width="${sw}" stroke-linejoin="round" stroke-linecap="round"/>`;
      }
      if (!editing && it.text) {
        const pad = bubblePad(it), lines = wrapText(it.text, it.size, Math.max(10, it.w - 2 * pad));
        s += `<text font-family="${FONT_CSS}" font-size="${it.size}" fill="#000" xml:space="preserve">` +
          lines.map((l, i) => `<tspan x="${it.x + pad}" y="${it.y + pad + it.size * BASELINE + i * it.size * LINE_H}">${esc(l) || ' '}</tspan>`).join('') + '</text>';
      }
      return s;
    }
    case 'pen': {
      const pts = it.points.length === 1 ? [it.points[0], it.points[0]] : it.points;
      return `<path d="M${pts.map((p) => p.join(' ')).join('L')}" fill="none" stroke="${c}" stroke-width="${it.width}" stroke-linecap="round" stroke-linejoin="round"${it.hl ? ' stroke-opacity="0.5" style="mix-blend-mode:multiply"' : ''}/>`;
    }
    case 'note': return noteSvg(it);
    case 'check': case 'cross':
      return `<path d="${(k === 'check' ? CHECK_PTS : CROSS_PTS).map((s) => 'M' + s.map(([px, py]) => `${it.x + px * it.w} ${it.y + py * it.h}`).join('L')).join('')}" fill="none" stroke="${c}" stroke-width="${stampWidth(it)}" stroke-linecap="round" stroke-linejoin="round"/>`;
    case 'marker': {
      const fs = markerFont(it);
      return `<circle cx="${it.x + it.w / 2}" cy="${it.y + it.h / 2}" r="${it.w / 2}" fill="${c}"/>` +
             `<text x="${it.x + it.w / 2}" y="${it.y + it.h / 2 + fs * 0.36}" font-family="${FONT_CSS}" font-weight="bold" font-size="${fs}" text-anchor="middle" fill="${contrastOn(it.color)}">${esc(it.n)}</text>`;
    }
    case 'stamp': {
      const P_ = stampParts(it);
      let out = P_.borders.map((r) => `<path d="${roundRectPath(r.x, r.y, r.w, r.h, r.r)}" fill="none" stroke="${c}" stroke-width="${r.sw}"/>`).join('');
      for (const t of P_.texts) out += `<text x="${t.x}" y="${t.y}" font-family="${esc(stampFontCss(it))}" font-weight="bold" font-size="${t.f}" ` +
        `textLength="${t.w}" lengthAdjust="${t.ls ? 'spacing' : 'spacingAndGlyphs'}" ${t.outline ? `fill="none" stroke="${c}" stroke-width="${t.f * 0.035}"` : `fill="${t.color || c}"`}>${esc(t.t)}</text>`;
      if (P_.rule) out += `<line x1="${P_.rule.x1}" y1="${P_.rule.y}" x2="${P_.rule.x2}" y2="${P_.rule.y}" stroke="${c}" stroke-width="${P_.rule.sw}"${P_.rule.dash ? ` stroke-dasharray="${P_.rule.dash.join(' ')}"` : ''}/>`;
      const g = P_.sig;
      if (g && it.img) out += `<image class="st-sig" href="${inline ? S.images[it.img] : imgHref(it.img)}" x="${g.x}" y="${g.y}" width="${g.w}" height="${g.h}" preserveAspectRatio="none"/>`;
      else if (g) out += `<path class="st-sig" d="${sigPath(it.sigStrokes, g.x, g.y, g.w, g.h)}" fill="none" stroke="${it.sigColor || '#0d2a8a'}" stroke-width="${Math.max(0.5, g.w / 110)}" stroke-linecap="round" stroke-linejoin="round"/>`;
      return it.ink ? `<g opacity="${it.ink}" style="mix-blend-mode:multiply">${out}</g>` : out;      // ink: see-through, darkens what's under it
    }
    case 'signature':
      if (it.img) return `<image href="${inline ? S.images[it.img] : imgHref(it.img)}" x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" preserveAspectRatio="none"/>`;
      return `<path d="${sigPath(it.strokes, it.x, it.y, it.w, it.h)}" fill="none" stroke="${c}" stroke-width="${it.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
    case 'text': {
      const lines = it.text.split('\n'), f = it.font;
      const cov = it.cover ? `<rect x="${it.cover.x}" y="${it.cover.y}" width="${it.cover.w}" height="${it.cover.h}" fill="${it.cover.c}"/>` : '';
      if (S.editor?.item === it) return cov;               // being edited: the text box shows the words
      return cov + textDecoSvg(it, c) + `<text font-family="${esc(f ? f.css : FONT_CSS)}"${f?.bold ? ' font-weight="bold"' : ''}${f?.italic ? ' font-style="italic"' : ''} font-size="${it.size}" fill="${c}" xml:space="preserve">` +
        lines.map((l, i) => `<tspan x="${it.x}" y="${it.y + it.size * BASELINE + i * it.size * LINE_H}">${esc(l) || ' '}</tspan>`).join('') + '</text>';
    }
  }
  return '';
}
function sigPath(strokes, x, y, w, h) {
  return strokes.map((s) => {
    const pts = s.length === 1 ? [s[0], s[0]] : s;
    return 'M' + pts.map(([px, py]) => `${(x + px * w).toFixed(2)} ${(y + py * h).toFixed(2)}`).join('L');
  }).join('');
}
function selectionSvg(it, z) {
  if (it.prot && PROT_KINDS.has(it.kind)) {           // turned with its page: the outline turns too (no handles)
    const [cx, cy] = protCentre(it), b = bbox({ ...it, prot: 0 }), pad = 3 / z;
    return `<rect x="${b.x - pad}" y="${b.y - pad}" width="${b.w + 2 * pad}" height="${b.h + 2 * pad}" fill="none" stroke="#1e88e5" stroke-width="1" stroke-dasharray="4 3" vector-effect="non-scaling-stroke" transform="rotate(${it.prot} ${cx} ${cy})"/>`;
  }
  const b = bbox(it), pad = 3 / z;
  if (ROT_KINDS.has(it.kind)) {
    const r = it.rot || 0, cx = it.x + it.w / 2, cy = it.y + it.h / 2;
    let out = `<g transform="rotate(${r} ${cx} ${cy})"><rect x="${it.x - pad}" y="${it.y - pad}" width="${it.w + 2 * pad}" height="${it.h + 2 * pad}" fill="none" stroke="#1e88e5" stroke-width="1" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`;
    if (S.selected.size === 1 && S.tool === 'select') out += `<line x1="${cx}" y1="${it.y - pad}" x2="${cx}" y2="${it.y - 22 / z}" stroke="#1e88e5" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
    out += '</g>';
    if (S.selected.size === 1 && S.tool === 'select') {
      const s = 4.5 / z;
      for (const [hx, hy, k] of handlesOf(it)) {
        if (k === 'rot') out += `<circle cx="${hx}" cy="${hy}" r="${s * 1.25}" fill="#fff" stroke="#1e88e5" stroke-width="1.5" vector-effect="non-scaling-stroke"><title>Drag to turn (Shift: 15° steps)</title></circle>`;
        else out += `<rect x="${hx - s}" y="${hy - s}" width="${2 * s}" height="${2 * s}" fill="#fff" stroke="#1e88e5" stroke-width="1.5" vector-effect="non-scaling-stroke" transform="rotate(${r} ${hx} ${hy})"/>`;
      }
      if (r) out += `<text x="${cx}" y="${it.y + it.h / 2}" dy="${-(it.h / 2 + 34 / z)}" font-size="${11 / z}" text-anchor="middle" fill="#1e88e5" font-family="${FONT_CSS}" transform="rotate(${r} ${cx} ${cy})">${Math.round(r * 10) / 10}°</text>`;
    }
    return out;
  }
  let out = `<rect x="${b.x - pad}" y="${b.y - pad}" width="${b.w + 2 * pad}" height="${b.h + 2 * pad}" fill="none" stroke="#1e88e5" stroke-width="1" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>`;
  if (S.selected.size === 1 && S.tool === 'select') {
    const s = 4.5 / z;
    for (const [hx, hy, round] of handlesOf(it)) {
      if (round) { out += `<circle cx="${hx}" cy="${hy}" r="${s * 1.1}" fill="#ffca28" stroke="#1e88e5" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`; continue; }
      out += `<rect x="${hx - s}" y="${hy - s}" width="${2 * s}" height="${2 * s}" fill="#fff" stroke="#1e88e5" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
    }
  }
  return out;
}
function renderAnnots(pi) {
  const pg = S.pages[pi];
  if (!pg) return;
  let hl = '', ann = '', sel = '';
  if (FORM.on && FORM.tabView) FORM.tabNums = new Map(tabOrderOf(pi).map((f, i) => [f.id, i + 1]));
  if (FORM.on && FORM.pick) FORM.pickDeps = new Set(calcDeps(S.items.find((i) => isField(i) && i.name === FORM.pickFor)?.calc));
  for (const it of S.items) {
    if (it.page !== pi) continue;
    if (it.kind === 'highlight' || it.hl) hl += itemSvg(it, S.zoom); else ann += itemSvg(it, S.zoom);
    if (S.selected.has(it.id)) sel += selectionSvg(it, S.zoom);
  }
  const ed = S.editor?.item;
  if (ed?.cover && ed.page === pi && !S.items.includes(ed)) ann = itemSvg(ed, S.zoom) + ann;   // a new edit: cover the original while typing
  pg.hl.innerHTML = wmSvg(S.wm, pi, S.pages.length, pg.w, pg.h) + hl;
  pg.ann.innerHTML = hfSvg(S.hf, pi, S.pages.length, pg.w, pg.h) + ann + sel + (pg.ghost || '') + (pg.preview || '');
  if (LOUPE.on && LOUPE.pg === pg) { LOUPE.dirty = true; drawLoupe(); }
}
function renderAllAnnots() { S.pages.forEach((pg) => renderAnnots(pg.index)); updateButtons(); updateStyleBar(); notesChanged(); if (FORM.on) renderFormPanel(); }

/* ============================== undo / changes ============================== */
function snapshot() {
  S.undo.push(JSON.stringify(S.items));
  if (S.undo.length > 200) S.undo.shift();
  S.redo = [];
}
function changed() { S.dirty = true; renderAllAnnots(); updateTitle(); }
let notesListTimer = 0;
function notesChanged() { cancelAnimationFrame(notesListTimer); notesListTimer = requestAnimationFrame(renderNotesList); }
function undo() {
  if (S.editor) commitEditor();
  if (FORM.on && S.undo.length <= FORM.undoLen) { status('That is where the form changes started. Cancel (top right) throws them all away.', 5000); return; }
  if (!S.undo.length) return;
  if (S.undo.at(-1)?.wm !== undefined) { S.redo.push({ wm: JSON.stringify(S.wm || null) }); S.wm = JSON.parse(S.undo.pop().wm); changed(); return; }
  if (S.undo.at(-1)?.hf !== undefined) { S.redo.push({ hf: JSON.stringify(S.hf || null) }); S.hf = JSON.parse(S.undo.pop().hf); changed(); return; }
  if (S.undo.at(-1)?.bm !== undefined && !S.undo.at(-1).doc) { bmRestore(S.undo.pop(), S.redo); return; }
  if (typeof S.undo.at(-1) === 'object') { restoreDocState(S.undo.pop(), S.redo); return; }   // a page change (Pages view)
  if (FORM.tabView && FORM.tabNext) FORM.tabNext.n = Math.max(0, FORM.tabNext.n - 1);   // choosing the tab order: back one click
  S.redo.push(JSON.stringify(S.items));
  S.items = JSON.parse(S.undo.pop());
  S.selected = new Set([...S.selected].filter((id) => S.items.some((i) => i.id === id)));
  changed();
  if (FORM.on) renderFormPanel(true);
}
function redo() {
  if (!S.redo.length) return;
  if (S.redo.at(-1)?.wm !== undefined) { S.undo.push({ wm: JSON.stringify(S.wm || null) }); S.wm = JSON.parse(S.redo.pop().wm); changed(); return; }
  if (S.redo.at(-1)?.hf !== undefined) { S.undo.push({ hf: JSON.stringify(S.hf || null) }); S.hf = JSON.parse(S.redo.pop().hf); changed(); return; }
  if (S.redo.at(-1)?.bm !== undefined && !S.redo.at(-1).doc) { bmRestore(S.redo.pop(), S.undo); return; }
  if (typeof S.redo.at(-1) === 'object') { restoreDocState(S.redo.pop(), S.undo); return; }
  S.undo.push(JSON.stringify(S.items));
  S.items = JSON.parse(S.redo.pop());
  S.selected = new Set([...S.selected].filter((id) => S.items.some((i) => i.id === id)));
  changed();
  if (FORM.on) renderFormPanel(true);
}
// Save / Save as / Print while the Pages view is open: apply the page changes first
for (const id of ['#b-save', '#b-saveas', '#b-print']) {
  document.querySelector(id)?.addEventListener('click', async (e) => {
    if (FORM.on) { e.stopImmediatePropagation(); if (await applyFormMode()) $(id).click(); return; }
    if (!ORG.on) return;
    e.stopImmediatePropagation();
    if (await applyOrganizer()) $(id).click();
  }, true);
}
function updateButtons() {
  $('#b-undo').disabled = !S.undo.length; $('#b-redo').disabled = !S.redo.length;
  const has = !!S.pdf;
  ['#b-save', '#b-saveas', '#b-print', '#b-redacted', '#b-pages', '#b-form', '#b-ocr', '#b-more', '#b-loupe'].forEach((s) => ($(s).disabled = !has));
}
function updateTitle() {
  document.title = (S.dirty ? '• ' : '') + (S.fileName || 'pdFU') + (S.fileName ? ' - pdFU' : '');
  $('#file-name').textContent = S.fileName || '';
  $('#file-name').title = S.fileName || '';
  $('#unsaved').classList.toggle('on', !!(S.dirty && S.fileName));
  $('#b-save').classList.toggle('dirty', !!S.dirty);
  if (S.list?.length) updateFileSwitcher();
  $('#b-save').title = S.dirty ? 'Save (Ctrl+S): this file has unsaved changes' : 'Save (Ctrl+S)';
  scheduleDraft();
}
const itemById = (id) => S.items.find((i) => i.id === id);

/* ============================== hit testing ============================== */
function distToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
  const t = L ? clamp(((px - x1) * dx + (py - y1) * dy) / L, 0, 1) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function hitItem(pi, x, y) {
  const tol = 6 / S.zoom;
  for (let i = S.items.length - 1; i >= 0; i--) {
    const it = S.items[i];
    if (it.page !== pi) continue;
    if (FORM.on !== isField(it)) continue;             // preparing a form: only the fields; otherwise never them
    if (it.prot && PROT_KINDS.has(it.kind)) {         // test the point turned back
      const [qx, qy] = protPt(it, x, y, -1), b = bbox({ ...it, prot: 0 }), t = 3 / S.zoom;
      if (qx >= b.x - t && qx <= b.x + b.w + t && qy >= b.y - t && qy <= b.y + b.h + t) return it;
      continue;
    }
    if (it.rot && ROT_KINDS.has(it.kind)) {
      const [qx, qy] = rotPt(it, x, y, -1), t = 2 / S.zoom;
      if (qx >= it.x - t && qx <= it.x + it.w + t && qy >= it.y - t && qy <= it.y + it.h + t) return it;
      continue;
    }
    const b = bbox(it);
    if (LINE_KINDS.has(it.kind)) {
      if (distToSeg(x, y, it.x1, it.y1, it.x2, it.y2) <= tol + it.width / 2) return it;
    } else if (it.kind === 'pen') {
      const p = it.points;
      for (let j = 0; j < p.length; j++) {
        const q = p[Math.min(j + 1, p.length - 1)];
        if (distToSeg(x, y, p[j][0], p[j][1], q[0], q[1]) <= tol + it.width / 2) return it;
      }
    } else if (it.kind === 'bubble') {
      if (x >= it.x - tol && x <= it.x + it.w + tol && y >= it.y - tol && y <= it.y + it.h + tol) return it;
      const T = bubbleGeom(it).tail;
      if (T && (distToSeg(x, y, ...T.b1, ...T.tip) <= tol || distToSeg(x, y, ...T.b2, ...T.tip) <= tol)) return it;
    } else if (it.kind === 'rect' || it.kind === 'rrect' || it.kind === 'cloud') {
      const t2 = tol + (it.kind === 'cloud' ? cloudBump(it) * 0.4 : 0);     // a cloud's bumps stick out past the box
      const inOuter = x >= b.x - t2 && x <= b.x + b.w + t2 && y >= b.y - t2 && y <= b.y + b.h + t2;
      const inInner = x > b.x + t2 && x < b.x + b.w - t2 && y > b.y + t2 && y < b.y + b.h - t2;
      if (inOuter && !inInner) return it;
    } else if (it.kind === 'ellipse') {
      const a = b.w / 2, bb = b.h / 2, r = Math.hypot((x - b.x - a) / a, (y - b.y - bb) / bb);
      if (Math.abs(r - 1) * Math.min(a, bb) <= tol + it.width) return it;
    } else if (x >= b.x - 2 / S.zoom && x <= b.x + b.w + 2 / S.zoom && y >= b.y - 2 / S.zoom && y <= b.y + b.h + 2 / S.zoom) {
      return it;
    }
  }
  return null;
}
function handlesOf(it) {
  if (it.prot && PROT_KINDS.has(it.kind)) return [];
  if (ROT_KINDS.has(it.kind)) {               // 4 corners + the round turn handle above the top edge
    const up = 22 / S.zoom;
    return [[it.x, it.y], [it.x + it.w, it.y], [it.x + it.w, it.y + it.h], [it.x, it.y + it.h], [it.x + it.w / 2, it.y - up, 'rot']]
      .map(([hx, hy, k]) => [...rotPt(it, hx, hy), k]);
  }
  if (BOX_KINDS.has(it.kind) || SQUARE_KINDS.has(it.kind) || it.kind === 'field')
    return [[it.x, it.y], [it.x + it.w, it.y], [it.x + it.w, it.y + it.h], [it.x, it.y + it.h]];
  if (it.kind === 'bubble') {
    const hs = [[it.x, it.y], [it.x + it.w, it.y], [it.x + it.w, it.y + it.h], [it.x, it.y + it.h]];
    if (it.tx !== undefined) hs.push([it.tx, it.ty, true]);
    return hs;
  }
  if (it.kind === 'pen') { const b = bbox(it); return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]; }
  if (LINE_KINDS.has(it.kind)) return [[it.x1, it.y1], [it.x2, it.y2]];
  return [];
}
function hitHandle(pi, x, y) {
  if (S.selected.size !== 1 || S.tool !== 'select') return null;
  const it = itemById([...S.selected][0]);
  if (!it || it.page !== pi) return null;
  const tol = 7 / S.zoom;
  const hs = handlesOf(it);
  for (let i = hs.length - 1; i >= 0; i--) if (Math.abs(hs[i][0] - x) <= tol && Math.abs(hs[i][1] - y) <= tol) return { it, i };
  return null;
}

/* ============================== geometry editing ============================== */
function setBoxFrom(it, ax, ay, bx, by, square) {
  if (square) {
    const s = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    bx = ax + Math.sign(bx - ax || 1) * s; by = ay + Math.sign(by - ay || 1) * s;
  }
  it.x = Math.min(ax, bx); it.y = Math.min(ay, by); it.w = Math.abs(bx - ax); it.h = Math.abs(by - ay);
}
function setLineTo(it, ax, ay, bx, by, snap) {
  if (it.kind === 'underline' || it.kind === 'strike') by = ay;
  else if (snap) {
    const d = Math.hypot(bx - ax, by - ay), a = Math.round(Math.atan2(by - ay, bx - ax) / (Math.PI / 4)) * (Math.PI / 4);
    bx = ax + d * Math.cos(a); by = ay + d * Math.sin(a);
  }
  it.x1 = ax; it.y1 = ay; it.x2 = bx; it.y2 = by;
}
function dragHandle(it, i, x, y, shift, orig) {
  if (LINE_KINDS.has(it.kind)) {
    if (i === 1) setLineTo(it, orig.x1, orig.y1, x, y, shift);
    else { setLineTo(it, orig.x2, orig.y2, x, y, shift); [it.x1, it.y1, it.x2, it.y2] = [it.x2, it.y2, it.x1, it.y1]; }
    return;
  }
  if (it.kind === 'bubble' && i === 4) { it.tx = x; it.ty = y; return; }
  if (it.kind === 'pen') {                   // stretch the drawing to the new box
    const ob = bbox(orig), oc = [[ob.x, ob.y], [ob.x + ob.w, ob.y], [ob.x + ob.w, ob.y + ob.h], [ob.x, ob.y + ob.h]][(i + 2) % 4];
    const nb = {}; setBoxFrom(nb, oc[0], oc[1], x, y, false);
    it.points = orig.points.map(([px, py]) => [nb.x + (ob.w ? (px - ob.x) / ob.w : 0.5) * nb.w, nb.y + (ob.h ? (py - ob.y) / ob.h : 0.5) * nb.h]);
    return;
  }
  if (ROT_KINDS.has(it.kind) && i === 4) {    // turn handle
    const cx = orig.x + orig.w / 2, cy = orig.y + orig.h / 2;
    let a = (Math.atan2(y - cy, x - cx) * 180) / Math.PI + 90;
    a = ((a + 540) % 360) - 180;
    if (shift) a = Math.round(a / 15) * 15; else if (Math.abs(a) < 1.5) a = 0;      // snaps straight
    it.rot = +a.toFixed(1);
    return;
  }
  if (ROT_KINDS.has(it.kind) && orig.rot) {  // resize a turned item: the opposite corner stays put
    const [lx, ly] = rotPt(orig, x, y, -1);   // pointer in the item's own (unturned) frame
    const cs = [[orig.x, orig.y], [orig.x + orig.w, orig.y], [orig.x + orig.w, orig.y + orig.h], [orig.x, orig.y + orig.h]];
    const [ox, oy] = cs[(i + 2) % 4], aspect = orig.w / Math.max(orig.h, 1e-6);
    const w = Math.max(10, Math.abs(lx - ox)), h = w / aspect;
    const nx = lx >= ox ? ox : ox - w, ny = ly >= oy ? oy : oy - h;
    const [wcx, wcy] = rotPt(orig, nx + w / 2, ny + h / 2);       // new centre, turned like the item
    Object.assign(it, { x: wcx - w / 2, y: wcy - h / 2, w, h });
    if (it.kind === 'signature') it.width = Math.max(1, w / 110);
    return;
  }
  const corners = [[orig.x, orig.y], [orig.x + orig.w, orig.y], [orig.x + orig.w, orig.y + orig.h], [orig.x, orig.y + orig.h]];
  const [ox, oy] = corners[(i + 2) % 4];
  if (SQUARE_KINDS.has(it.kind)) {           // keep proportions
    const aspect = orig.w / Math.max(orig.h, 1e-6), w = Math.max(10, Math.abs(x - ox)), h = w / aspect;
    it.x = x >= ox ? ox : ox - w; it.y = y >= oy ? oy : oy - h; it.w = w; it.h = h;
    if (it.kind === 'signature') it.width = Math.max(1, w / 110);
    return;
  }
  setBoxFrom(it, ox, oy, x, y, shift && (it.kind === 'rect' || it.kind === 'rrect' || it.kind === 'cloud' || it.kind === 'ellipse'));
}
function moveItem(it, orig, dx, dy) {
  if (it.prot && PROT_KINDS.has(it.kind)) {          // turned with its page: move along the turned directions
    const a = (-it.prot * Math.PI) / 180, c = Math.round(Math.cos(a)), sn = Math.round(Math.sin(a));
    [dx, dy] = [dx * c - dy * sn, dx * sn + dy * c];
  }
  if (LINE_KINDS.has(it.kind)) { it.x1 = orig.x1 + dx; it.y1 = orig.y1 + dy; it.x2 = orig.x2 + dx; it.y2 = orig.y2 + dy; }
  else if (it.kind === 'pen') it.points = orig.points.map(([px, py]) => [px + dx, py + dy]);
  else {
    it.x = orig.x + dx; it.y = orig.y + dy;
    if (it.kind === 'bubble' && orig.tx !== undefined) { it.tx = orig.tx + dx; it.ty = orig.ty + dy; }
  }
}

/* ============================== pointer interaction ============================== */
function pageAt(clientX, clientY) {
  const el = document.elementFromPoint(clientX, clientY)?.closest?.('.page');
  return el ? S.pages[+el.dataset.index] : null;
}
function toPage(pg, e) {
  const r = pg.el.getBoundingClientRect();
  return [(e.clientX - r.left) / S.zoom, (e.clientY - r.top) / S.zoom];
}

viewer.addEventListener('pointerdown', (e) => {
  if (!S.pdf) return;
  if (e.target.closest('.editor, .editor-grip')) return;
  if (e.button === 1 || (e.button === 0 && S.tool === 'hand')) {
    e.preventDefault();
    S.drag = { type: 'pan', x: e.clientX, y: e.clientY, sl: viewer.scrollLeft, st: viewer.scrollTop };
    document.body.classList.add('panning');
    viewer.setPointerCapture(e.pointerId);
    return;
  }
  if (e.button !== 0) return;
  if (S.editor) { commitEditor(); if (S.tool === 'text' || S.tool === 'bubble') return; }
  const pg = pageAt(e.clientX, e.clientY);
  if (!pg) { if (S.tool === 'select') { S.selected.clear(); renderAllAnnots(); } return; }
  const [x, y] = toPage(pg, e);
  if (HIDE_SEL[S.tool]) {                    // the browser selects the words; pointerup covers them
    if (S.selected.size) { S.selected.clear(); renderAllAnnots(); }
    if (!pg.text?.querySelector('span')) {
      window.getSelection()?.removeAllRanges();
      status('This page has no selectable text (it may be a scan). Use the Draw version instead.', 6000);
    } else if (!e.target.closest('.textLayer')) {
      window.getSelection()?.removeAllRanges();
      status(pg.text ? 'Start the drag on a word. (Pictures of text, like scans, can\'t be selected — use the Draw version.)'
                     : 'This page has no selectable text (it may be a scan). Use the Draw version from the Hide menu.', 6000);
    }
    return;
  }
  if (FORM.on && FORM.pick) {                  // picking the fields a sum or formula uses: a click adds one, nothing moves
    e.preventDefault();
    const it = hitItem(pg.index, x, y);
    if (it) calcPick(it);
    return;
  }
  if (FORM.on && FORM.tabView) {               // choosing the tab order: a click numbers the field, nothing moves
    e.preventDefault();
    const it = hitItem(pg.index, x, y);
    if (it) tabClick(it);
    return;
  }
  if (S.tool === 'select') {
    const h = hitHandle(pg.index, x, y), it = h ? null : hitItem(pg.index, x, y);
    if (!h && !it) {                          // nothing of ours here: let the browser select the page's text
      if (e.target.closest('.qp-field')) return;  // a form field: type in it
      if (S.selected.size) { S.selected.clear(); renderAllAnnots(); }
      if (!e.target.closest('.textLayer')) { viewer.focus({ preventScroll: true }); window.getSelection()?.removeAllRanges(); }
      return;
    }
    e.preventDefault();                       // moving/resizing an item: no text selection
    window.getSelection()?.removeAllRanges();
  }
  viewer.setPointerCapture(e.pointerId);
  viewer.focus({ preventScroll: true });

  if (S.tool === 'select') {
    const h = hitHandle(pg.index, x, y);
    if (h) { S.drag = { type: 'resize', it: h.it, i: h.i, orig: { ...h.it }, before: JSON.stringify(S.items) }; return; }
    const it = hitItem(pg.index, x, y);
    if (e.shiftKey) { S.selected.has(it.id) ? S.selected.delete(it.id) : S.selected.add(it.id); }
    else if (!S.selected.has(it.id)) S.selected = new Set([it.id]);
    const sel = S.items.filter((i) => S.selected.has(i.id));
    S.drag = { type: 'move', x, y, pg, items: sel.map((i) => [i, { ...i }]), before: JSON.stringify(S.items), moved: false };
    if (it.kind === 'note' && !e.shiftKey && sel.length === 1) S.drag.clickEdit = it;     // a click (no drag) opens the note
    renderAllAnnots();
    return;
  }
  if (S.tool === 'field') {                    // preparing a form: click or drag adds a field; on a field, picks it
    e.preventDefault();
    const hit = hitItem(pg.index, x, y);
    if (hit) {
      S.selected = new Set([hit.id]);
      S.drag = { type: 'move', x, y, pg, items: [[hit, { ...hit }]], before: JSON.stringify(S.items), moved: false };
      renderAllAnnots();
      return;
    }
    const it = newFieldItem(FORM.type, pg, x, y);
    S.drag = { type: 'draw', it, x, y, pg, before: JSON.stringify(S.items) };
    S.items.push(it);
    return;
  }
  if (S.tool === 'edittext') {
    e.preventDefault();
    const hit = hitItem(pg.index, x, y);
    if (hit && hit.kind === 'text') {               // an edited line: drag to move it, click to type
      S.selected = new Set([hit.id]);
      S.drag = { type: 'move', x, y, pg, items: [[hit, { ...hit }]], before: JSON.stringify(S.items), moved: false, clickEdit: hit };
      renderAllAnnots();
    } else editPdfText(pg, x, y);
    return;
  }
  if (S.tool === 'text') {
    e.preventDefault();                       // keep the focus in the new text box
    const hit = hitItem(pg.index, x, y);
    if (hit && (hit.kind === 'text' || hit.kind === 'bubble')) openEditor(pg, hit);
    else openEditor(pg, null, x, y - S.fontSize * 0.6);
    return;
  }
  if (S.tool === 'signature') {
    let sig = currentSig();
    if (!sig) { newSignature(); return; }
    pg.ghost = '';
    S.drag = { type: 'sig', pg, x, y, sig, cx: x, cy: y };
    return;
  }
  if (S.tool === 'note') {
    e.preventDefault();
    const hit = hitItem(pg.index, x, y);
    if (hit && hit.kind === 'note') {                 // drag to move it, click to open it
      S.selected = new Set([hit.id]);
      S.drag = { type: 'move', x, y, pg, items: [[hit, { ...hit }]], before: JSON.stringify(S.items), moved: false, clickEdit: hit };
      renderAllAnnots();
    } else placeNote(pg, x, y);
    return;
  }
  if (STAMP_KINDS.has(S.tool)) {
    pg.ghost = '';
    S.drag = { type: 'stamp', pg, x, y, cx: x, cy: y, kind: S.tool };
    return;
  }
  if (S.tool === 'bubble') {
    const hit = hitItem(pg.index, x, y);
    if (hit && hit.kind === 'bubble') { e.preventDefault(); openEditor(pg, hit); return; }
  }
  if (DRAW_TOOLS.has(S.tool)) {
    const hlp = S.tool === 'hlpen';
    const base = { id: S.nextId++, page: pg.index, kind: hlp ? 'pen' : S.tool, color: S.colors[S.tool], width: hlp ? S.hlWidth : S.width, ...(hlp ? { hl: true } : {}), ...(S.dash && LINE_STYLE_KINDS.has(S.tool) ? { dash: S.dash } : {}),
                   ...(S.tool === 'rect' && S.radius > 0 ? { radius: S.radius } : {}) };
    const it = base.kind === 'pen' ? { ...base, points: [[x, y]] }
      : S.tool === 'bubble' ? { ...base, x, y, w: 0, h: 0, text: '', size: S.fontSize, width: Math.max(1, Math.min(S.width, 4)) }
      : BOX_KINDS.has(S.tool) ? { ...base, x, y, w: 0, h: 0 } : { ...base, x1: x, y1: y, x2: x, y2: y };
    if (hlp) delete it.dash;
    S.drag = { type: 'draw', it, x, y, pg, before: JSON.stringify(S.items) };
    S.items.push(it);
  }
});

viewer.addEventListener('pointermove', (e) => {
  S.mouse = { x: e.clientX, y: e.clientY };
  const d = S.drag;
  if (!d) { hover(e); return; }
  if (d.type === 'pan') { viewer.scrollLeft = d.sl - (e.clientX - d.x); viewer.scrollTop = d.st - (e.clientY - d.y); return; }
  const pg = d.pg || S.pages[d.it?.page];
  if (!pg) return;
  const [x, y] = toPage(pg, e);
  if (d.type === 'draw' && d.it.kind === 'pen') {
    const pts = d.it.points, last = pts[pts.length - 1];
    if (Math.hypot(x - last[0], y - last[1]) >= 1 / S.zoom) { pts.push([x, y]); renderAnnots(pg.index); }
  } else if (d.type === 'stamp') {
    d.cx = x; d.cy = y;
    const a = stampKindAspect(d.kind), s = Math.max(Math.abs(x - d.x) / a, Math.abs(y - d.y)), w = s * a;
    pg.preview = s > 4 / S.zoom ? `<rect x="${x < d.x ? d.x - w : d.x}" y="${y < d.y ? d.y - s : d.y}" width="${w}" height="${s}" fill="none" stroke="#1e88e5" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>` : '';
    renderAnnots(pg.index);
  } else if (d.type === 'draw') {
    if (d.it.kind === 'field') setBoxFrom(d.it, d.x, d.y, x, y, e.shiftKey || d.it.ftype === 'check' || d.it.ftype === 'radio');
    else if (BOX_KINDS.has(d.it.kind) || d.it.kind === 'bubble') setBoxFrom(d.it, d.x, d.y, x, y, e.shiftKey && (d.it.kind === 'rect' || d.it.kind === 'rrect' || d.it.kind === 'cloud' || d.it.kind === 'ellipse'));
    else setLineTo(d.it, d.x, d.y, x, y, e.shiftKey);
    renderAnnots(pg.index);
  } else if (d.type === 'move') {
    if (d.clickEdit && !d.moved && Math.hypot(x - d.x, y - d.y) < 3 / S.zoom) return;     // still a click
    d.moved = true;
    for (const [it, o] of d.items) moveItem(it, o, x - d.x, y - d.y);
    renderAnnots(pg.index);
  } else if (d.type === 'resize') {
    dragHandle(d.it, d.i, x, y, e.shiftKey, d.orig);
    renderAnnots(d.it.page);
  } else if (d.type === 'sig') {
    d.cx = x; d.cy = y;
    const w = Math.abs(x - d.x), h = Math.abs(y - d.y);
    pg.preview = w > 3 / S.zoom ? `<rect x="${Math.min(x, d.x)}" y="${Math.min(y, d.y)}" width="${w}" height="${h}" fill="none" stroke="#1e88e5" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>` : '';
    renderAnnots(pg.index);
  }
});

viewer.addEventListener('pointerup', (e) => {
  const d = S.drag;
  S.drag = null;
  document.body.classList.remove('panning');
  if (!d) return;
  if (d.type === 'draw' && d.it.kind === 'pen') {
    const it = d.it;
    it.points = simplify(it.points, 0.3);
    pushBefore(d.before);
    changed();
  } else if (d.type === 'draw' && d.it.kind === 'bubble') {
    const it = d.it;
    if (it.w < 30 / S.zoom || it.h < 16 / S.zoom) { it.w = Math.max(it.w, 150); it.h = Math.max(it.h, 2 * bubblePad(it) + it.size * LINE_H * 2); }
    it.tx = it.x + Math.min(30, it.w * 0.25); it.ty = it.y + it.h + Math.max(22, it.h * 0.5);
    pushBefore(d.before);
    setTool('select');
    S.selected = new Set([it.id]);
    changed();
    openEditor(d.pg, it, undefined, undefined, true);
    status('Type your note. Then drag the round handle at the tail tip to point it.', 8000);
  } else if (d.type === 'stamp') {
    const pg = d.pg;
    pg.preview = '';
    const a = stampKindAspect(d.kind);
    let s = Math.max(Math.abs(d.cx - d.x) / a, Math.abs(d.cy - d.y)), x, y;
    if (s < 6 / S.zoom) { s = stampSizeFor(d.kind); x = d.x - s * a / 2; y = d.y - s / 2; }
    else { x = d.cx < d.x ? d.x - s * a : d.x; y = d.cy < d.y ? d.y - s : d.y; }
    snapshot();
    const it = { id: S.nextId++, page: pg.index, kind: d.kind, x, y, w: s * a, h: s, color: S.colors[d.kind], width: 2 };
    if (d.kind === 'marker') it.n = nextMarkerNumber();
    if (d.kind === 'stamp') { Object.assign(it, stampFromDesign(curStamp())); stampTilt = Math.random() * 2 - 1; }
    S.items.push(it);
    changed();
    if (d.kind === 'stamp' && S.pages.length > 1) { S.drag = null; stampDialog(it, true); }
    updateGhost(pg, e);
  } else if (d.type === 'draw' && d.it.kind === 'field') {
    pushBefore(d.before);
    finishNewField(d.it);
  } else if (d.type === 'draw') {
    const it = d.it, tiny = 4 / S.zoom;
    const small = BOX_KINDS.has(it.kind) ? (it.w < tiny || it.h < tiny) : Math.hypot(it.x2 - it.x1, it.y2 - it.y1) < tiny;
    if (small) { S.items.pop(); renderAnnots(d.pg.index); return; }
    pushBefore(d.before);
    changed();
  } else if (d.type === 'move' && d.moved) {
    pushBefore(d.before); changed();
  } else if (d.type === 'move' && d.clickEdit) {
    if (d.clickEdit.kind === 'note') openNote(d.clickEdit); else openEditor(d.pg, d.clickEdit);
  } else if (d.type === 'resize') {
    pushBefore(d.before); changed();
  } else if (d.type === 'sig') {
    const pg = d.pg, sig = d.sig;
    pg.preview = '';
    let w = Math.abs(d.cx - d.x), h = Math.abs(d.cy - d.y), x, y;
    if (w < 12 / S.zoom) {                         // plain click: default size, centred on the click
      [w, h] = defaultSigSize(sig.aspect, sig); x = d.x - w / 2; y = d.y - h / 2;
    } else {                                      // fit inside the dragged box
      const bw = w, bh = Math.max(h, 1); w = Math.min(bw, bh * sig.aspect); h = w / sig.aspect;
      x = Math.min(d.x, d.cx); y = Math.min(d.y, d.cy);
    }
    snapshot();
    const it = { id: S.nextId++, page: pg.index, kind: 'signature', x, y, w, h,
                 color: S.colors.signature, width: Math.max(1, w / 110) };
    if (sig.img) { S.images[sig.imgKey] = sig.img; it.img = sig.imgKey; } else it.strokes = sig.strokes;
    S.items.push(it);
    setTool('select');
    S.selected = new Set([it.id]);
    changed();
    status('Signature placed. Drag to move, drag a corner to resize, Delete to remove.', 5000);
  }
});
function pushBefore(before) {
  S.undo.push(before);
  if (S.undo.length > 200) S.undo.shift();
  S.redo = [];
}

viewer.addEventListener('dblclick', (e) => {
  if (!S.pdf || (S.tool !== 'select' && S.tool !== 'text')) return;
  const pg = pageAt(e.clientX, e.clientY);
  if (!pg) return;
  const [x, y] = toPage(pg, e);
  const it = hitItem(pg.index, x, y);
  if (it) editItem(it);
});
const EDITABLE = new Set(['text', 'bubble', 'marker', 'stamp']);
function editItem(it) {
  if (it.kind === 'field') { $('#form-panel [data-p=name]')?.select(); return; }
  const pg = S.pages[it.page];
  if (it.kind === 'text' || it.kind === 'bubble') openEditor(pg, it);
  else if (it.kind === 'marker') {
    const v = prompt('Number for this marker:', it.n);
    const n = parseInt(v, 10);
    if (v !== null && n >= 0 && n !== it.n) { snapshot(); it.n = n; changed(); }
  } else if (it.kind === 'stamp') stampDialog(it, false);
  else if (it.kind === 'note') openNote(it);
}

/* ---- right-click menu on anything you've added ---- */
viewer.addEventListener('contextmenu', (e) => {
  if (!S.pdf) return;
  const pg = pageAt(e.clientX, e.clientY);
  if (!pg) return;
  const [x, y] = toPage(pg, e), it = hitItem(pg.index, x, y);
  const sel = window.getSelection();
  if (!it && sel && !sel.isCollapsed && e.target.closest('.textLayer')) {     // selected words: copy, or hide them
    e.preventDefault();
    const m = $('#ctx-menu');
    m.innerHTML = '<button data-a="copy">Copy<span class="k">Ctrl+C</span></button><div class="sep"></div>' +
      '<button data-a="hl">Highlight selected text</button><button data-a="hidew">Whiteout selected text</button><button data-a="hider">Redact selected text</button>';
    m.classList.add('open');
    const r = m.getBoundingClientRect();
    m.style.left = Math.min(e.clientX, window.innerWidth - r.width - 6) + 'px';
    m.style.top = Math.min(e.clientY, window.innerHeight - r.height - 6) + 'px';
    ctxItem = 'selection';
    return;
  }
  if (!it) return;                                   // the page itself: the browser's menu (copy text etc.)
  e.preventDefault();
  if (S.editor) commitEditor();
  if (S.tool !== 'select') setTool('select');         // so the resize / turn handles show
  if (!S.selected.has(it.id)) S.selected = new Set([it.id]);
  renderAllAnnots();
  const one = S.selected.size === 1, rot = one && ROT_KINDS.has(it.kind);
  const editLabel = { text: 'Edit text', bubble: 'Edit text', marker: 'Change number…', stamp: 'Wording, size and pages…' }[it.kind];
  const m = $('#ctx-menu');
  m.innerHTML = (one && editLabel ? `<button data-a="edit">${editLabel}</button>` : '') +
    (one && it.kind === 'stamp' && it.design && S.stamps.some((d) => d.id === it.design) ? '<button data-a="design">Change this stamp design…</button>' : '') +
    (rot ? '<div class="sep"></div><button data-a="rl">↺ Turn 5° left</button><button data-a="rr">↻ Turn 5° right</button>' +
           (it.rot ? '<button data-a="r0">Straighten</button>' : '') : '') +
    '<div class="sep"></div><button data-a="dup">Duplicate<span class="k">Ctrl+D</span></button><button data-a="front">Bring to front</button><button data-a="back">Send to back</button>' +
    '<div class="sep"></div><button data-a="del" class="danger">Delete<span class="k">Del</span></button>';
  m.classList.add('open');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(e.clientX, window.innerWidth - r.width - 6) + 'px';
  m.style.top = Math.min(e.clientY, window.innerHeight - r.height - 6) + 'px';
  ctxItem = it;
});
let ctxItem = null;
const closeCtx = () => $('#ctx-menu').classList.remove('open');
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#ctx-menu')) closeCtx(); }, true);
window.addEventListener('blur', closeCtx);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCtx(); }, true);
$('#ctx-menu').onclick = (e) => {
  const a = e.target.closest('[data-a]')?.dataset.a, it = ctxItem;
  if (!a || !it) return;
  closeCtx();
  if (it === 'selection') {
    if (a === 'copy') { navigator.clipboard?.writeText(window.getSelection().toString()).catch(() => document.execCommand('copy')); status('Copied.', 2000); }
    else coverSelection(a === 'hl' ? 'highlight' : a === 'hidew' ? 'whiteout' : 'redact');
    return;
  }
  const sel = S.items.filter((i) => S.selected.has(i.id));
  if (a === 'edit') editItem(it);
  else if (a === 'design') openStampCreator(S.stamps.find((d) => d.id === it.design));
  else if (a === 'rl' || a === 'rr' || a === 'r0') {
    snapshot(); it.rot = a === 'r0' ? 0 : +(((it.rot || 0) + (a === 'rl' ? -5 : 5) + 540) % 360 - 180).toFixed(1); changed();
  } else if (a === 'dup') duplicateSelected();
  else if (a === 'front' || a === 'back') {
    snapshot();
    const rest = S.items.filter((i) => !S.selected.has(i.id));
    S.items = a === 'front' ? [...rest, ...sel] : [...sel, ...rest];
    changed();
  } else if (a === 'del') deleteSelected();
};
function duplicateSelected() {
  const sel = S.items.filter((i) => S.selected.has(i.id));
  if (!sel.length) return;
  snapshot();
  const off = 12, copies = sel.map((i) => { const c = JSON.parse(JSON.stringify(i)); c.id = S.nextId++; delete c.group; moveItem(c, i, off, off); return c; });
  S.items.push(...copies);
  S.selected = new Set(copies.map((c) => c.id));
  changed();
}

let lastGhostPage = null;
function hover(e) {
  if (!S.pdf) return;
  const pg = pageAt(e.clientX, e.clientY);
  if (S.tool === 'edittext') { editHover(pg, e); return; }
  if (S.tool === 'select') {
    let cur = '';
    if (pg) {
      const [x, y] = toPage(pg, e);
      if (hitHandle(pg.index, x, y)) cur = 'nwse-resize';
      else if (hitItem(pg.index, x, y)) cur = 'move';
    }
    viewer.style.cursor = cur;
    if (!S.drag) document.body.classList.toggle('over-item', !!cur);    // the text I-beam only where there's no item
  } else viewer.style.cursor = '';
  if (S.tool === 'signature' || STAMP_KINDS.has(S.tool)) updateGhost(pg, e);
}
function updateGhost(pg, e) {
  if (lastGhostPage && lastGhostPage !== pg) { lastGhostPage.ghost = ''; renderAnnots(lastGhostPage.index); }
  lastGhostPage = pg;
  if (pg && STAMP_KINDS.has(S.tool)) {
    const [x, y] = toPage(pg, e), s = stampSizeFor(S.tool), w = s * stampKindAspect(S.tool);
    const tmp = { kind: S.tool, x: x - w / 2, y: y - s / 2, w, h: s, color: S.colors[S.tool], n: nextMarkerNumber() };
    if (S.tool === 'stamp') Object.assign(tmp, stampFromDesign(curStamp()));
    pg.ghost = `<g opacity="0.45">${itemSvg(tmp, S.zoom)}</g>`;
    renderAnnots(pg.index);
    return;
  }
  const sig = currentSig();
  if (!pg || !sig || S.tool !== 'signature') return;
  const [x, y] = toPage(pg, e);
  const [w, h] = defaultSigSize(sig.aspect, sig);
  pg.ghost = sig.img
    ? `<image href="${imgHref(sig.imgKey)}" x="${x - w / 2}" y="${y - h / 2}" width="${w}" height="${h}" opacity="0.5" preserveAspectRatio="none"/>`
    : `<path d="${sigPath(sig.strokes, x - w / 2, y - h / 2, w, h)}" fill="none" stroke="${S.colors.signature}" stroke-opacity="0.45" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  renderAnnots(pg.index);
}
function clearGhost() {
  S.pages.forEach((pg) => { if (pg.ghost) { pg.ghost = ''; renderAnnots(pg.index); } });
  lastGhostPage = null;
}
viewer.addEventListener('pointerleave', () => { if (!S.drag) clearGhost(); });

viewer.addEventListener('wheel', (e) => {
  if (!(e.ctrlKey || e.metaKey) || !S.pdf) return;
  e.preventDefault();
  setZoom(S.zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0022)), { x: e.clientX, y: e.clientY });
}, { passive: false });
viewer.addEventListener('scroll', () => { scheduleRender(40); updatePageLabel(); }, { passive: true });
window.addEventListener('resize', () => scheduleRender(80));

/* ============================== text editor ============================== */
function newTextStyle() {                       // style for a new text box, from the style bar
  const t = S.textStyle, out = {};
  if (t.fam !== 'std:Helvetica' || t.bold || t.italic) {
    const std = t.fam.startsWith('std:') ? t.fam.slice(4) : null;
    const c = S.textFontCache;                       // a computer font, worked out when it was picked
    out.font = std ? { fam: t.fam, name: std, std, bold: t.bold, italic: t.italic, css: STD_CSS[std], exact: true }
      : c && c.fam === t.fam && c.bold === t.bold && c.italic === t.italic ? { ...c }
      : { fam: t.fam, name: t.fam.slice(6), std: guessStd(t.fam), bold: t.bold, italic: t.italic, css: `"${t.fam.slice(6)}"` };
  }
  if (t.underline) out.underline = true;
  if (t.strike) out.strike = true;
  return out;
}
function openEditor(pg, item, x, y, noSnapshot = false) {
  if (S.editor) commitEditor();
  const ta = document.createElement('textarea');
  ta.className = 'editor' + (item && item.kind === 'bubble' ? ' in-bubble' : '');
  ta.spellcheck = true;
  const it = item || { id: S.nextId++, page: pg.index, kind: 'text', x, y, text: '', color: S.colors.text, size: S.fontSize, ...newTextStyle() };
  ta.value = it.text;
  S.editor = { ta, item: it, isNew: !item, pg, noSnapshot };
  if (it.kind === 'text') {                         // grip to drag the box while typing (even when it's still empty)
    const g = document.createElement('div');
    g.className = 'editor-grip'; g.title = 'Drag to move this text';
    g.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14"><path d="M8 1l2.2 2.2H8.8V7h3.9V5.8L15 8l-2.3 2.2V9H8.8v3.8h1.4L8 15l-2.2-2.2h1.4V9H3.3v1.2L1 8l2.3-2.2V7h3.9V3.2H5.8z" fill="currentColor"/></svg>';
    S.editor.grip = g; pg.el.appendChild(g);
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();           // keep typing in the box
      g.setPointerCapture(e.pointerId);
      const ed = S.editor, start = { cx: e.clientX, cy: e.clientY, x: it.x, y: it.y };
      if (S.items.includes(it) && !ed.moveSnap) { snapshot(); ed.moveSnap = true; }
      const move = (ev) => {
        it.x = start.x + (ev.clientX - start.cx) / S.zoom; it.y = start.y + (ev.clientY - start.cy) / S.zoom;
        ed.styled = true; styleEditor(); renderAnnots(pg.index);
      };
      const up = () => { g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', up); ta.focus({ preventScroll: true }); };
      g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
    });
  }
  styleEditor();
  pg.el.appendChild(ta);
  ta.focus({ preventScroll: true });
  renderAnnots(pg.index);
  ta.addEventListener('input', styleEditor);
  ta.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); commitEditor(); viewer.focus(); }
  });
  // picking a colour from the colour box keeps the text box open, so the colour goes on these words
  ta.addEventListener('blur', () => setTimeout(() => { if (S.editor && S.editor.ta === ta && document.activeElement !== ta && document.activeElement !== $('#cur-color')) commitEditor(); }, 0));
  if (it.kind === 'text') { $('#cur-color').value = it.color; markSwatch(it.color); }
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
  updateStyleBar();
}
function styleEditor() {
  const { ta, item } = S.editor, z = S.zoom;
  if (item.kind === 'bubble') {
    const pad = bubblePad(item), need = bubbleTextHeight({ ...item, text: ta.value || ' ' });
    Object.assign(ta.style, { left: (item.x + pad) * z + 'px', top: (item.y + pad) * z + 'px', fontSize: item.size * z + 'px', color: '#000',
                              width: (item.w - 2 * pad) * z + 'px', height: (Math.max(item.h, need) - 2 * pad) * z + 'px' });
    if (need > item.h + 0.5) { item.h = need; renderAnnots(item.page); }      // the bubble grows as you type
    return;
  }
  const t = textSize({ ...item, text: ta.value || ' ' });
  if (item.font) Object.assign(ta.style, { fontFamily: item.font.css, fontWeight: item.font.bold ? 'bold' : 'normal', fontStyle: item.font.italic ? 'italic' : 'normal',
                                           background: item.cover ? item.cover.c : '' });
  Object.assign(ta.style, { left: item.x * z - 1 + 'px', top: item.y * z - 1 + 'px', fontSize: item.size * z + 'px',
                            color: item.color, width: (t.w + item.size) * z + 2 + 'px', height: t.h * z + 2 + 'px' });
  if (S.editor.grip) Object.assign(S.editor.grip.style, { left: item.x * z - 22 + 'px', top: item.y * z - 1 + Math.max(0, (t.h * z + 2 - 20) / 2) + 'px' });
}
function commitEditor() {
  const ed = S.editor;
  if (!ed) return;
  S.editor = null;
  setTimeout(updateStyleBar, 0);
  const text = ed.ta.value.replace(/\s+$/, '');
  ed.ta.remove(); ed.grip?.remove();
  const exists = S.items.includes(ed.item);
  if (ed.item.kind === 'bubble') {                    // a bubble stays even when empty
    if (text !== ed.item.text) {
      if (!ed.noSnapshot) snapshot();
      ed.item.text = text;
      ed.item.h = Math.max(ed.item.h, bubbleTextHeight(ed.item));
      changed();
    } else renderAnnots(ed.pg.index);
    return;
  }
  if (!exists && ed.item.orig !== undefined && text === ed.item.orig && !ed.styled) { renderAnnots(ed.pg.index); return; }   // looked, didn't change
  if (!text && !ed.item.cover) {
    if (exists) { snapshot(); S.items = S.items.filter((i) => i !== ed.item); changed(); }
    else renderAnnots(ed.pg.index);
    return;
  }
  if (exists && text === ed.item.text && !ed.styled) { renderAnnots(ed.pg.index); return; }
  snapshot();
  ed.item.text = text;
  if (!exists) S.items.push(ed.item);
  changed();
}

/* ============================== Edit text: change the PDF's own words ============================== */
// Click a line of the page's text: it is covered (matching the background) and becomes an editable text item
// at the same place and size, in the same font when possible: the PDF's standard fonts exactly, otherwise the
// same font from this computer (Edge asks once to allow fonts), otherwise the closest look-alike.
const STD_CSS = { Helvetica: FONT_CSS, Times: "'Times New Roman', Times, 'Liberation Serif', serif", Courier: "'Courier New', Courier, 'Liberation Mono', monospace" };
const STD_FACES = { Helvetica: ['Helvetica', 'Helvetica-Bold', 'Helvetica-Oblique', 'Helvetica-BoldOblique'],
                    Times: ['Times-Roman', 'Times-Bold', 'Times-Italic', 'Times-BoldItalic'],
                    Courier: ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'] };
const stdFace = (f) => STD_FACES[f.std || 'Helvetica'][(f.bold ? 1 : 0) + (f.italic ? 2 : 0)];
function pageRuns(pg) {
  return (pg.runsP ||= (async () => {
    const tc = await pg.proxy.getTextContent(), U = S.pdfjs.Util, parts = [];
    for (const t of tc.items) {
      if (!t.str || !t.str.trim()) continue;
      const m = U.transform(pg.transform, t.transform);
      if (Math.abs(m[1]) > 1e-3 || Math.abs(m[2]) > 1e-3 || m[0] <= 0) continue;     // upright text only
      const size = Math.abs(m[3]), st = tc.styles[t.fontName] || {};
      if (size < 1) continue;
      parts.push({ str: t.str, x: m[4], base: m[5], size, w: t.width, fontName: t.fontName,
                   asc: st.ascent > 0 ? st.ascent : 0.8, desc: st.descent < 0 ? -st.descent : 0.2, family: st.fontFamily });
    }
    parts.sort((a, b) => a.base - b.base || a.x - b.x);
    const lines = [];
    for (const p of parts) {
      const ln = lines.find((l) => Math.abs(l.base - p.base) < 0.3 * Math.min(l.size, p.size));
      if (ln) { ln.parts.push(p); ln.size = Math.max(ln.size, p.size); } else lines.push({ base: p.base, size: p.size, parts: [p] });
    }
    const runs = [];
    for (const ln of lines) {
      ln.parts.sort((a, b) => a.x - b.x);
      let run = null;
      for (const p of ln.parts) {
        const end = run && run.x + run.w, gap = run ? p.x - end : 0;
        if (run && gap < p.size * 1.2 && gap > -p.size && Math.max(p.size, run.size) / Math.min(p.size, run.size) < 1.3 &&
            p.fontName === run.parts[run.parts.length - 1].fontName) {          // a change of font (e.g. a bold label) starts a new piece
          if (gap > 0.18 * p.size && !/\s$/.test(run.text) && !/^\s/.test(p.str)) run.text += ' ';
          run.text += p.str; run.w = Math.max(run.w, p.x + p.w - run.x); run.parts.push(p); run.size = Math.max(run.size, p.size);
        } else runs.push(run = { text: p.str, x: p.x, w: p.w, base: p.base, size: p.size, parts: [p] });
      }
    }
    for (const r of runs) {
      const main = r.parts.reduce((a, b) => (b.str.trim().length > a.str.trim().length ? b : a));
      Object.assign(r, { text: r.text.trim(), fontName: main.fontName, family: main.family, size: main.size,
                         top: r.base - r.size * main.asc, bottom: r.base + r.size * main.desc });
    }
    return runs;
  })());
}
const runAt = (runs, x, y) => runs.find((r) => x >= r.x - 1 && x <= r.x + r.w + 1 && y >= r.top - 1 && y <= r.bottom + 1);
let localFontList = null;
async function localFonts() {
  if (localFontList) return localFontList;
  if (!('queryLocalFonts' in window)) return [];
  try { const l = await window.queryLocalFonts(); if (l.length) localFontList = l; return l; } catch (e) { return []; }
}
const normFont = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
async function findLocalFont(name, bold, italic) {
  const list = await localFonts();
  if (!list.length || !name) return null;
  const n = normFont(name);
  let f = list.find((d) => normFont(d.postscriptName) === n);
  if (f) return f;
  // "Arial,Bold", "TimesNewRomanPSMT", "Calibri-BoldItalic" -> family + style
  const fam = normFont(name.split(/[-,]/)[0].replace(/(PSMT|PS|MT)$/, ''));
  const cands = list.filter((d) => normFont(d.family) === fam);
  return cands.find((d) => /bold/i.test(d.style) === bold && /italic|oblique/i.test(d.style) === italic) || null;
}
const fontBytesCache = new Map();
async function localFontBytes(ps) {
  if (fontBytesCache.has(ps)) return fontBytesCache.get(ps);
  const d = (await localFonts()).find((f) => f.postscriptName === ps);
  if (!d) return null;
  const bytes = new Uint8Array(await (await d.blob()).arrayBuffer());
  fontBytesCache.set(ps, bytes);
  return bytes;
}
async function fontForRun(pg, run) {
  let fo = null;
  try { if (pg.proxy.commonObjs.has(run.fontName)) fo = pg.proxy.commonObjs.get(run.fontName); } catch (e) { /* not loaded */ }
  const raw = (fo?.name || '').replace(/^[A-Z]{6}\+/, ''), low = raw.toLowerCase();
  const bold = !!(fo?.bold || fo?.black) || /bold|black|heavy|semibold|demi/i.test(raw);
  const italic = !!fo?.italic || /italic|oblique/i.test(raw);
  let std = 'Helvetica';
  if (/courier|mono|consol|typewriter/.test(low) || fo?.isMonospace || run.family === 'monospace') std = 'Courier';
  else if ((/times|georgia|garamond|cambria|bookman|roman|palatino|minion|serif/.test(low) && !/sans/.test(low)) || fo?.isSerifFont || run.family === 'serif') std = 'Times';
  const f = { fam: 'std:' + std, name: raw || 'unknown', std, bold, italic, css: STD_CSS[std] };
  f.exact = /^(helvetica|times|courier)/.test(low);              // the PDF's own standard fonts
  if (!f.exact && raw) {
    const d = await findLocalFont(raw, bold, italic);
    if (d) { f.fam = 'local:' + d.family; f.ps = d.postscriptName; f.css = `"${d.family.replace(/"/g, '')}"`; f.local = d.fullName; f.bold = /bold/i.test(d.style); f.italic = /italic|oblique/i.test(d.style); }
  }
  return f;
}
// Background (from the edges of the box) and text colour (the pixels most unlike it), read from the rendered page.
function sampleColours(pg, box) {
  const out = { bg: '#ffffff', fg: '#000000' }, c = pg.base;
  if (!c) return out;
  const k = c.width / pg.w, x0 = Math.max(0, Math.floor(box.x * k)), y0 = Math.max(0, Math.floor(box.y * k));
  const w = Math.min(c.width - x0, Math.ceil(box.w * k)), h = Math.min(c.height - y0, Math.ceil(box.h * k));
  if (w < 2 || h < 2) return out;
  let px;
  try { px = c.getContext('2d').getImageData(x0, y0, w, h).data; } catch (e) { return out; }
  const at = (x, y) => { const i = (y * w + x) * 4; return [px[i], px[i + 1], px[i + 2]]; };
  const counts = new Map();
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const p = at(x, y), key = p.map((v) => v >> 3).join(); counts.set(key, (counts.get(key) || 0) + 1); }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const p = at(x, y), key = p.map((v) => v >> 3).join(); counts.set(key, (counts.get(key) || 0) + 1); }
  const bg = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map((v) => Math.min(255, (+v << 3) + 4));
  const hex = (p) => '#' + p.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  out.bg = bg.every((v) => v > 236) ? '#ffffff' : hex(bg);
  const dist = (p) => Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]);
  let max = 0;
  for (let i = 0; i < px.length; i += 4) max = Math.max(max, dist([px[i], px[i + 1], px[i + 2]]));
  if (max < 90) return out;
  const sum = [0, 0, 0]; let n = 0;
  for (let i = 0; i < px.length; i += 4) { const p = [px[i], px[i + 1], px[i + 2]]; if (dist(p) >= max * 0.9) { sum[0] += p[0]; sum[1] += p[1]; sum[2] += p[2]; n++; } }
  const fg = sum.map((v) => v / n);
  out.fg = fg.every((v) => v < 70) ? '#000000' : hex(fg);
  return out;
}
async function editPdfText(pg, x, y) {
  const run = runAt(await pageRuns(pg), x, y);
  if (!run) { status('No text there to edit. (Scanned pages are pictures, so they have no text.)', 5000); return; }
  if (S.items.some((i) => i.page === pg.index && i.cover && i.src === `${run.x.toFixed(1)},${run.base.toFixed(1)}`)) return;
  const font = await fontForRun(pg, run), pad = run.size * 0.1;
  const cover = { x: run.x - pad, y: run.top - pad * 0.5, w: run.w + 2 * pad, h: run.bottom - run.top + pad };
  const { bg, fg } = sampleColours(pg, cover);
  cover.c = bg;
  const it = { id: S.nextId++, page: pg.index, kind: 'text', x: run.x, y: run.base - run.size * BASELINE, size: +run.size.toFixed(2),
               text: run.text, orig: run.text, color: fg, font, cover, src: `${run.x.toFixed(1)},${run.base.toFixed(1)}` };
  pg.preview = '';
  openEditor(pg, it);
  status(font.exact ? `Editing in ${font.name}, the PDF's own font. Esc or click elsewhere when done.`
    : font.ps ? `Editing in ${font.local} from this computer, the same font as the original. Esc or click elsewhere when done.`
    : `The original font (${font.name}) isn't on this computer, so this uses a close look-alike (${font.std}${font.bold ? ' bold' : ''}${font.italic ? ' italic' : ''}).`, 8000);
}
/* ---------- Whiteout / Redact by selecting text ---------- */
// The words the browser has selected on the pages' text layers, as one tight box per line (page points).
async function selectionBoxes() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return [];
  const byPage = new Map();
  for (let i = 0; i < sel.rangeCount; i++) {
    for (const r of sel.getRangeAt(i).getClientRects()) {
      if (r.width < 0.5 || r.height < 0.5) continue;
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      const pg = S.pages.find((p) => { const b = p.el.getBoundingClientRect(); return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom; });
      if (!pg || !pg.text) continue;
      const b = pg.el.getBoundingClientRect(), z = S.zoom;
      if (!byPage.has(pg)) byPage.set(pg, []);
      byPage.get(pg).push({ x: (r.left - b.left) / z, y: (r.top - b.top) / z, w: r.width / z, h: r.height / z });
    }
  }
  const out = [];
  for (const [pg, rects] of byPage) {
    const runs = await pageRuns(pg);
    // fit each piece to the line of the PDF's own text it sits on (the text layer's boxes are a little loose)
    const fitted = rects.map((r) => {
      const cy = r.y + r.h / 2;
      const run = runs.filter((u) => cy >= u.top - 1 && cy <= u.bottom + 1 && r.x < u.x + u.w + 2 && r.x + r.w > u.x - 2)
        .sort((a, b) => Math.abs((a.top + a.bottom) / 2 - cy) - Math.abs((b.top + b.bottom) / 2 - cy))[0];
      if (!run) return { ...r, size: r.h };
      const x1 = Math.max(r.x, run.x - 1), x2 = Math.min(r.x + r.w, run.x + run.w + 1);
      return { x: x1, y: run.top, w: Math.max(0, x2 - x1), h: run.bottom - run.top, size: run.size };
    }).filter((r) => r.w > 0.3);
    // join the pieces of one line (but not across a wide gap, e.g. between columns)
    fitted.sort((a, b) => a.y - b.y || a.x - b.x);
    const lines = [];
    for (const r of fitted) {
      const ln = lines.find((l) => Math.abs((l.y + l.h / 2) - (r.y + r.h / 2)) < Math.min(l.h, r.h) * 0.5 &&
                                  r.x <= l.x + l.w + Math.max(l.size, r.size) * 1.5 && r.x + r.w >= l.x - Math.max(l.size, r.size) * 1.5);
      if (ln) {
        const x1 = Math.min(ln.x, r.x), y1 = Math.min(ln.y, r.y), x2 = Math.max(ln.x + ln.w, r.x + r.w), y2 = Math.max(ln.y + ln.h, r.y + r.h);
        Object.assign(ln, { x: x1, y: y1, w: x2 - x1, h: y2 - y1, size: Math.max(ln.size, r.size) });
      } else lines.push({ ...r });
    }
    for (const l of lines) {
      const px = l.size * 0.08, py = l.size * 0.06;
      out.push({ pg, x: l.x - px, y: l.y - py, w: l.w + 2 * px, h: l.h + 2 * py });
    }
  }
  return out;
}
async function coverSelection(kind) {
  const boxes = await selectionBoxes();
  if (!boxes.length) return false;
  snapshot();
  const plainWhite = (S.colors.whiteout || '').toLowerCase() === '#ffffff';
  for (const b of boxes) {
    // whiteout in the page's own colour, so it disappears on tinted backgrounds too
    const color = kind === 'whiteout' && plainWhite ? sampleColours(b.pg, b).bg : S.colors[kind];
    S.items.push({ id: S.nextId++, page: b.pg.index, kind, color, x: b.x, y: b.y, w: b.w, h: b.h, width: 2 });
  }
  window.getSelection()?.removeAllRanges();
  changed();
  const n = boxes.length;
  status(kind === 'highlight' ? `Highlighted ${n} line${n > 1 ? 's' : ''}. Ctrl+Z undoes.` : kind === 'redact'
    ? `Redacted ${n} line${n > 1 ? 's' : ''}. This only covers the words: use Hide ▾ → "Save redacted copy…" to remove them for good. Ctrl+Z undoes.`
    : `Covered ${n} line${n > 1 ? 's' : ''}. Ctrl+Z undoes.`, 7000);
  return true;
}
document.addEventListener('pointerup', (e) => {
  if (!HIDE_SEL[S.tool] || e.button !== 0 || !e.target.closest?.('#viewer')) return;
  setTimeout(() => coverSelection(HIDE_SEL[S.tool]), 0);       // after the browser has finished the selection
});

let editHoverKey = '';
function editHover(pg, e) {
  const clear = () => { if (editHoverKey) { const p = S.pages[+editHoverKey.split(':')[0]]; if (p) { p.preview = ''; renderAnnots(p.index); } editHoverKey = ''; } };
  if (!pg || S.editor) { clear(); return; }
  if (!pg.runsP) { pageRuns(pg); return; }
  pg.runsP.then((runs) => {
    const [x, y] = toPage(pg, e), r = runAt(runs, x, y), key = r ? `${pg.index}:${r.x},${r.base}` : '';
    if (key === editHoverKey) return;
    clear();
    if (!r || hitItem(pg.index, x, y)) return;
    editHoverKey = key;
    pg.preview = `<rect x="${r.x - 2}" y="${r.top - 1}" width="${r.w + 4}" height="${r.bottom - r.top + 2}" fill="#1e88e512" stroke="#1e88e5" stroke-dasharray="3 2" vector-effect="non-scaling-stroke"/>`;
    renderAnnots(pg.index);
  });
}
let fontkitLoad = null;
function loadFontkit() {
  return (fontkitLoad ||= blobUrl('fontkit.js', 'text/javascript').then((url) => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = url; s.onload = ok; s.onerror = () => fail(new Error('fontkit failed to load'));
    document.head.appendChild(s);
  })));
}

/* ============================== style bar: font, size, B I U S, thickness, line style ============================== */
const TEXT_STYLE_KEY = 'quickpdf.textStyle.v1';
const LINE_STYLE_KINDS = new Set(['rect', 'rrect', 'cloud', 'ellipse', 'line', 'arrow', 'underline', 'strike', 'pen', 'bubble']);
function loadTextStyle() {
  try { return { fam: 'std:Helvetica', bold: false, italic: false, underline: false, strike: false, ...JSON.parse(localStorage.getItem(TEXT_STYLE_KEY)) }; }
  catch (e) { return { fam: 'std:Helvetica', bold: false, italic: false, underline: false, strike: false }; }
}
S.textStyle = loadTextStyle();
const saveTextStyle = () => { try { localStorage.setItem(TEXT_STYLE_KEY, JSON.stringify(S.textStyle)); } catch (e) { /* ignore */ } };
const guessStd = (name) => { const l = (name || '').toLowerCase(); return /courier|mono|consol/.test(l) ? 'Courier' : /times|georgia|garamond|cambria|bookman|roman|palatino|minion|serif/.test(l) && !/sans/.test(l) ? 'Times' : 'Helvetica'; };
const STD_LABEL = { Helvetica: 'Helvetica / Arial', Times: 'Times New Roman', Courier: 'Courier' };
// A font for a family + bold/italic: the standard PDF fonts, or a face from this computer (faux bold/italic when it has none)
async function makeFont(fam, bold, italic) {
  if (!fam.startsWith('local:')) { const std = fam.slice(4) in STD_CSS ? fam.slice(4) : 'Helvetica'; return { fam: 'std:' + std, name: std, std, bold, italic, css: STD_CSS[std], exact: true }; }
  const family = fam.slice(6), faces = (await localFonts()).filter((d) => d.family === family);
  const isB = (d) => /bold|black|heavy/i.test(d.style), isI = (d) => /italic|oblique/i.test(d.style);
  const pick = faces.find((d) => isB(d) === bold && isI(d) === italic) || faces.find((d) => !isB(d) && !isI(d)) || faces[0];
  if (!pick) return makeFont('std:' + guessStd(family), bold, italic);
  return { fam, name: pick.fullName, std: guessStd(family), bold, italic, css: `"${family.replace(/"/g, '')}"`, ps: pick.postscriptName, local: pick.fullName,
           fauxBold: bold && !isB(pick), fauxItalic: italic && !isI(pick) };
}
const fontFam = (it) => it.font?.fam || (it.font ? (it.font.ps ? 'local:' + (it.font.css || '').replace(/"/g, '') : 'std:' + (it.font.std || 'Helvetica')) : 'std:Helvetica');
function styleTargets() {
  if (S.editor) return S.editor.item.kind === 'text' || S.editor.item.kind === 'bubble' ? [S.editor.item] : [];
  const t = S.styleTarget && S.items.includes(S.styleTarget) ? [S.styleTarget] : [];
  return [...new Set([...t, ...S.items.filter((i) => S.selected.has(i.id))])];
}
function fillFontSelect(cur) {
  const sel = $('#i-font'), fams = new Set();
  let html = '<optgroup label="Standard (exact in any PDF)">' + Object.keys(STD_LABEL).map((k) => `<option value="std:${k}">${STD_LABEL[k]}</option>`).join('') + '</optgroup>';
  if (localFontList) {
    for (const d of localFontList) fams.add(d.family);
    html += '<optgroup label="On this computer">' + [...fams].sort((a, b) => a.localeCompare(b)).map((f) => `<option value="local:${esc(f)}" style="font-family:&quot;${esc(f)}&quot;">${esc(f)}</option>`).join('') + '</optgroup>';
  } else {
    if (cur.startsWith('local:')) html += `<option value="${esc(cur)}">${esc(cur.slice(6))}</option>`;
    html += '<option value="__more">More fonts from this computer…</option>';
  }
  if (sel.dataset.sig !== html) { sel.innerHTML = html; sel.dataset.sig = html; }
  sel.value = cur;
}
function updateStyleBar() {
  const t = S.tool, targets = styleTargets();
  const textOn = ['text', 'edittext', 'bubble'].includes(t) || targets.some((i) => i.kind === 'text' || i.kind === 'bubble');
  const lineOn = t === 'hlpen' || (DRAW_TOOLS.has(t) && LINE_STYLE_KINDS.has(t)) || targets.some((i) => LINE_STYLE_KINDS.has(i.kind));
  $('#i-dash').style.display = t === 'hlpen' || (targets.length && targets.every((i) => i.hl)) ? 'none' : '';
  $('#sty-text').style.display = textOn ? '' : 'none';
  $('#sty-line').style.display = lineOn ? '' : 'none';
  const cornerOn = t === 'rect' || targets.some((i) => i.kind === 'rect' || i.kind === 'rrect');
  $('#sty-corner').style.display = cornerOn ? '' : 'none';
  const rr = targets.find((i) => i.kind === 'rect' || i.kind === 'rrect');
  $('#i-radius').value = rr ? +rrectRadius(rr).toFixed(1) : S.radius;
  const marks = targets.filter((i) => MARK_KINDS.has(i.kind));
  $('#sty-mark').style.display = MARK_KINDS.has(t) || marks.length ? '' : 'none';
  $('#i-mark').value = marks.length ? +marks[0].h.toFixed(1) : stampSizeFor(MARK_KINDS.has(t) ? t : 'check');
  const tx = targets.find((i) => i.kind === 'text');
  const st = tx ? { fam: fontFam(tx), bold: !!tx.font?.bold, italic: !!tx.font?.italic, underline: !!tx.underline, strike: !!tx.strike } : S.textStyle;
  fillFontSelect(st.fam);
  for (const k of ['bold', 'italic', 'underline', 'strike']) $('#f-' + k).classList.toggle('on', !!st[k]);
  const sz = targets.find((i) => i.kind === 'text' || i.kind === 'bubble');
  $('#i-size').value = sz ? +sz.size.toFixed(1) : S.fontSize;
  const ln = targets.find((i) => LINE_STYLE_KINDS.has(i.kind));
  $('#i-width').value = ln ? ln.width : t === 'hlpen' ? S.hlWidth : S.width;
  $('#i-dash').value = ln ? ln.dash || '' : S.dash || '';
}
// change the text style: the text being typed, the selected text, and the style for new text
async function setTextStyle(change) {
  const targets = styleTargets().filter((i) => i.kind === 'text');
  const ed = S.editor;
  if (!targets.length || !ed) {
    Object.assign(S.textStyle, change); saveTextStyle();
    if (S.textStyle.fam.startsWith('local:')) S.textFontCache = await makeFont(S.textStyle.fam, S.textStyle.bold, S.textStyle.italic);
  }
  if (targets.length && !ed) snapshot();
  for (const it of targets) {
    const cur = { fam: fontFam(it), bold: !!it.font?.bold, italic: !!it.font?.italic, ...change };
    if ('fam' in change || 'bold' in change || 'italic' in change) it.font = { ...(await makeFont(cur.fam, cur.bold, cur.italic)), ...(it.font?.orig ? { orig: it.font.orig } : {}) };
    if ('underline' in change) it.underline = change.underline;
    if ('strike' in change) it.strike = change.strike;
  }
  if (ed && targets.length) { ed.styled = true; styleEditor(); renderAnnots(ed.pg.index); }
  else if (targets.length) changed();
  updateStyleBar();
}
for (const k of ['bold', 'italic', 'underline', 'strike']) {
  const b = $('#f-' + k);
  b.addEventListener('pointerdown', (e) => e.preventDefault());     // keep typing in the text box
  b.onclick = () => setTextStyle({ [k]: !b.classList.contains('on') });
}
$('#sty-text').addEventListener('pointerdown', () => { if (S.editor) S.styleTarget = S.editor.item; }, true);
$('#i-font').onchange = async (e) => {
  let v = e.target.value;
  if (v === '__more') {
    await localFonts();
    if (!localFontList) { alert('This computer did not share its fonts (Edge may have blocked or not asked). The standard fonts still work.'); updateStyleBar(); return; }
    updateStyleBar(); $('#i-font').focus(); return;
  }
  await setTextStyle({ fam: v });
  if (S.styleTarget && S.items.includes(S.styleTarget)) { S.selected = new Set([S.styleTarget.id]); renderAllAnnots(); }
};
S.radius = loadJson(RADIUS_KEY, 0);
const HLW_KEY = 'quickpdf.hlPenWidth.v1';
S.hlWidth = loadJson(HLW_KEY, 12);
S.markSize = { ...STAMP_SIZE, ...loadJson(MARK_SIZE_KEY, {}) };
$('#i-radius').onchange = (e) => {
  S.radius = clamp(+e.target.value || 0, 0, 200); e.target.value = S.radius; saveJson(RADIUS_KEY, S.radius);
  const sel = styleTargets().filter((i) => i.kind === 'rect' || i.kind === 'rrect');
  if (sel.length) { snapshot(); sel.forEach((i) => (i.radius = S.radius)); changed(); }
};
// size of ticks, crosses and markers: the selected ones (kept centred) and the next ones placed
function setMarkSize(h) {
  h = clamp(Math.round(h * 2) / 2, 6, 144);
  const sel = styleTargets().filter((i) => MARK_KINDS.has(i.kind));
  const kinds = new Set(sel.map((i) => i.kind));
  if (MARK_KINDS.has(S.tool)) kinds.add(S.tool);
  for (const k of kinds) S.markSize[k] = h;
  saveJson(MARK_SIZE_KEY, Object.fromEntries([...MARK_KINDS].map((k) => [k, S.markSize[k]])));
  if (sel.length) {
    snapshot();
    for (const i of sel) { const cx = i.x + i.w / 2, cy = i.y + i.h / 2, a = i.w / i.h; i.h = h; i.w = h * a; i.x = cx - i.w / 2; i.y = cy - i.h / 2; }
    changed();
  }
  $('#i-mark').value = h;
  if (MARK_KINDS.has(S.tool) && S.mouse) updateGhost(pageAt(S.mouse.x, S.mouse.y), { clientX: S.mouse.x, clientY: S.mouse.y });
}
$('#i-mark').onchange = (e) => setMarkSize(+e.target.value || 16);
$('#mark-minus').onclick = () => setMarkSize((+$('#i-mark').value || 16) - 2);
$('#mark-plus').onclick = () => setMarkSize((+$('#i-mark').value || 16) + 2);
$('#i-dash').onchange = (e) => {
  S.dash = e.target.value || '';
  const sel = styleTargets().filter((i) => LINE_STYLE_KINDS.has(i.kind));
  if (sel.length) { snapshot(); sel.forEach((i) => { if (S.dash) i.dash = S.dash; else delete i.dash; }); changed(); }
};

/* ============================== tools & style ============================== */
function setTool(t) {
  if (S.editor) commitEditor();
  if (NOTE) closeNote();
  S.tool = t;
  document.body.className = document.body.className.replace(/\btool-\S+/g, '').trim() +
    ` tool-${t === 'select' || t === 'hand' || t === 'text' || t === 'edittext' ? t : HIDE_SEL[t] ? 'hidesel tool-' + t : 'draw'}`;
  if (!HIDE_SEL[t]) window.getSelection()?.removeAllRanges();
  document.querySelectorAll('#tools .btn').forEach((b) => b.classList.toggle('on', b.dataset.tool === t));
  const isShape = SHAPES.some((s) => s[0] === t);
  if (isShape) S.lastShape = t;
  updateShapesButton(isShape);
  updateHideButton(); updateHlButton();
  if (t !== 'select') S.selected.clear();
  clearGhost();
  if ((STAMP_KINDS.has(t) || t === 'signature') && S.mouse) updateGhost(pageAt(S.mouse.x, S.mouse.y), { clientX: S.mouse.x, clientY: S.mouse.y });
  const c = S.colors[HIDE_SEL[t] || t];
  $('#cur-color').style.visibility = c || t === 'edittext' ? 'visible' : 'hidden';
  if (c) $('#cur-color').value = c;
  markSwatch(c);
  S.styleTarget = null;
  renderAllAnnots();
  status(TOOL_TIPS[t]);
  if (FORM.on) setFieldType(FORM.type);
}
function setColor(c, live = false) {
  const ed = S.editor;
  if (ed && ed.item.kind === 'text') {             // the words being typed or edited take the colour at once
    if (S.items.includes(ed.item) && !ed.colorSnap) { snapshot(); ed.colorSnap = true; }
    ed.item.color = c; ed.styled = true; styleEditor(); renderAnnots(ed.pg.index);
    if (!live) ed.ta.focus({ preventScroll: true });
    $('#cur-color').value = c; markSwatch(c);
  } else if (!live) {
    const sel = styleTargets().filter((i) => S.items.includes(i));
    if (sel.length) { snapshot(); sel.forEach((i) => (i.color = c)); changed(); }
  }
  const ck = HIDE_SEL[S.tool] || S.tool;
  if (S.colors[ck]) { S.colors[ck] = c; $('#cur-color').value = c; markSwatch(c); }
}
function markSwatch(c) {             // ring around the colour the current tool will use
  c = (c || '').toLowerCase();
  document.querySelectorAll('#swatches .swatch').forEach((b) => b.classList.toggle('on', b.dataset.c.toLowerCase() === c));
}
function applyStyleToSelection() {
  const sel = styleTargets().filter((i) => S.items.includes(i));
  if (!sel.length) return;
  snapshot();
  for (const i of sel) {
    if (i.kind === 'text') i.size = S.fontSize;
    else if (i.kind === 'bubble') { i.size = S.fontSize; i.width = Math.min(S.width, 6); i.h = Math.max(i.h, bubbleTextHeight(i)); }
    else if (i.hl) i.width = S.hlWidth;
    else if (!SQUARE_KINDS.has(i.kind) && !['highlight', 'whiteout', 'redact'].includes(i.kind)) i.width = S.width;
  }
  changed();
}
function deleteSelected() {
  if (!S.selected.size) return;
  snapshot();
  S.items = S.items.filter((i) => !S.selected.has(i.id));
  S.selected.clear();
  changed();
}

/* ============================== signatures ============================== */
function loadSigs() {
  try { S.sigs = JSON.parse(localStorage.getItem(SIG_KEY)) || { fav: null, items: [] }; } catch (e) { S.sigs = { fav: null, items: [] }; }
  for (const s of S.sigs.items) if (s.img && s.imgKey) S.images[s.imgKey] = s.img;
  S.activeSig = S.sigs.fav;
  refreshSigSelect();
}
function saveSigs() {
  try { localStorage.setItem(SIG_KEY, JSON.stringify(S.sigs)); }
  catch (e) {
    alert('Could not save signatures in this browser: ' + e.message +
          (e.name === 'QuotaExceededError' ? '\n\nThe signature storage is full. Delete a signature you no longer use, or use a smaller picture.' : ''));
  }
  if (!sigById(S.activeSig)) S.activeSig = S.sigs.fav;
  refreshSigSelect();
}
const sigById = (id) => S.sigs.items.find((s) => s.id === id);
const currentSig = () => sigById(S.activeSig) || sigById(S.sigs.fav) || null;
function refreshSigSelect() {                 // the Sign button's menu (and the Settings summary)
  const cur = currentSig();
  $('#sig-menu').innerHTML = (S.sigs.items.length ? S.sigs.items.map((s) =>
    `<button data-sig="${esc(s.id)}" class="${cur && s.id === cur.id ? 'on' : ''}"><canvas width="150" height="40"></canvas><span class="name">${esc(s.name)}</span><span class="star">${s.id === S.sigs.fav ? '★' : ''}</span></button>`).join('')
    : '<div class="empty">No signatures yet.</div>') +
    '<div class="sep"></div><button data-act="new"><span class="name">+ New signature…</span></button>' +
    '<button data-act="manage"><span class="name">Manage, rename, choose ★ favourite…</span></button>';
  $('#sig-menu').querySelectorAll('[data-sig] canvas').forEach((c, i) => drawSigPreview(c, S.sigs.items[i]));
  const fav = sigById(S.sigs.fav);
  if ($('#set-sig-info')) $('#set-sig-info').textContent = S.sigs.items.length
    ? `${S.sigs.items.length} signature${S.sigs.items.length === 1 ? '' : 's'}${fav ? ` · ★ favourite: ${fav.name}` : ''}` : 'No signatures yet';
}
function toggleSigMenu() {
  const m = $('#sig-menu');
  if (m.classList.contains('open')) { closeSigMenu(); return; }
  closeShapesMenu();
  refreshSigSelect();
  const r = $('#b-sign').getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(r.left, window.innerWidth - 300)) + 'px';
  m.style.top = r.bottom + 6 + 'px';
  m.classList.add('open'); $('#b-sign').classList.add('menu-open');
}
function closeSigMenu() { $('#sig-menu').classList.remove('open'); $('#b-sign')?.classList.remove('menu-open'); }
$('#sig-menu').onclick = async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  closeSigMenu();
  if (b.dataset.act === 'new') { await newSignature(); return; }
  if (b.dataset.act === 'manage') { openSigManager(); return; }
  S.activeSig = b.dataset.sig;
  if (S.pdf) { setTool('signature'); viewer.focus(); status(`${currentSig().name}: click to place it, or drag to set the size. Esc to cancel.`); }
  else status('Open a PDF first.', 3000);
};
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#sig-menu, #b-sign')) closeSigMenu(); }, true);
window.addEventListener('blur', () => closeSigMenu());
function updateStampButton() {
  const b = $('#b-stamp');
  if (b && S.stamps) b.title = `Stamp: ${designName(curStamp())} (click to pick a stamp, make your own, or set the size; C = last used)`;
}
// A small picture of a design, for the menu and the creator's preview.
function stampPreviewSvg(d, maxW, maxH, withSig = true, truePx = 0) {
  const it = { kind: 'stamp', x: 0, y: 0, color: d.color || S.colors.stamp, ...stampFromDesign(d, withSig) };
  if (!truePx) it.rot = 0;                         // small menu pictures stay straight
  const a = stampAspect(it), rad = ((it.rot || 0) * Math.PI) / 180, c = Math.abs(Math.cos(rad)), sn = Math.abs(Math.sin(rad));
  it.h = truePx || Math.min(maxH, maxW / a); it.w = it.h * a;
  const W = it.w * c + it.h * sn, H = it.w * sn + it.h * c, p = 2;      // room for the turned stamp
  return `<svg width="${W + 2 * p}" height="${H + 2 * p}" viewBox="${(it.w - W) / 2 - p} ${(it.h - H) / 2 - p} ${W + 2 * p} ${H + 2 * p}">${itemSvg(it, 1, true)}</svg>`;
}
function toggleStampMenu() {
  const m = $('#stamp-menu');
  if (m.classList.contains('open')) { closeStampMenu(); return; }
  renderStampMenu();
  const r = $('#b-stamp').getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(r.left, window.innerWidth - 250)) + 'px';
  m.style.top = r.bottom + 6 + 'px';
  m.classList.add('open'); $('#b-stamp').classList.add('menu-open');
}
function renderStampMenu() {
  const m = $('#stamp-menu'), cur = curStamp(), item = stampFromDesign(cur, false), h = designH(cur);
  m.innerHTML = S.stamps.map((d) =>
    `<div class="st-item" draggable="true" data-drag="${esc(d.id)}"><span class="grip" title="Drag to reorder">⋮⋮</span>` +
    `<button data-id="${esc(d.id)}" class="pick${d === cur ? ' on' : ''}" title="${esc(designName(d))}">${stampPreviewSvg(d, 160, d.sigLine ? 46 : 22)}</button>` +
    `<button class="edit" data-edit="${esc(d.id)}" title="Change this stamp">✎</button></div>`).join('') +
    '<button data-act="new" class="wide"><span class="name">+ New stamp…</span></button>' +
    `<div class="sep"></div><div class="st-size-cap">Size of ${esc(cur.main || 'this stamp')}${cur.date || cur.sigLine || cur.extra ? ' (with extras)' : ''}: ${sizeText(h)} tall</div><div class="st-size-row">` +
    STAMP_SIZES.map(([n, s1]) => { const v = stampHFor(item, s1); return `<button data-h="${v.toFixed(1)}" class="${Math.abs(v - h) < 0.6 ? 'on' : ''}" title="${n}">${n === 'Extra large' ? 'XL' : n[0]}</button>`; }).join('') +
    (STAMP_SIZES.some(([, s1]) => Math.abs(stampHFor(item, s1) - h) < 0.6) ? '' : '<span class="custom-size on" title="Set with the Size slider in ✎">Custom</span>') + '</div>' +
    (S.stamps.some((d) => d.date) ? `<div class="sep"></div><div class="st-date-row${S.stampDate && S.stampDate !== todayISO() ? ' other' : ''}"><span>Date on stamps</span>` +
      `<input type="date" id="st-date" value="${S.stampDate || todayISO()}" title="Change to back-date or post-date stamps (until pdFU closes)">` +
      (S.stampDate && S.stampDate !== todayISO() ? '<button data-act="today" title="Back to today">Today</button>' : '') + '</div>' : '');
}
function closeStampMenu() { $('#stamp-menu').classList.remove('open'); $('#b-stamp')?.classList.remove('menu-open'); }
$('#stamp-menu').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.act === 'today') { S.stampDate = null; renderStampMenu(); refreshStampGhost(); return; }
  if (b.dataset.h) {                       // size row: sets the size of the selected stamp; stays open
    curStamp().h = +b.dataset.h; saveStamps(); renderStampMenu();
    if (S.tool === 'stamp' && S.mouse) updateGhost(pageAt(S.mouse.x, S.mouse.y), { clientX: S.mouse.x, clientY: S.mouse.y });
    return;
  }
  closeStampMenu();
  if (b.dataset.act === 'new') { openStampCreator(null); return; }
  if (b.dataset.edit) { openStampCreator(S.stamps.find((d) => d.id === b.dataset.edit)); return; }
  setCurStamp(b.dataset.id);
  if (S.pdf) { setTool('stamp'); viewer.focus(); } else status('Open a PDF first.', 3000);
};
const refreshStampGhost = () => { if (S.tool === 'stamp' && S.mouse) updateGhost(pageAt(S.mouse.x, S.mouse.y), { clientX: S.mouse.x, clientY: S.mouse.y }); };
$('#stamp-menu').addEventListener('change', (e) => {
  if (e.target.id !== 'st-date') return;
  S.stampDate = e.target.value && e.target.value !== todayISO() ? e.target.value : null;
  renderStampMenu(); refreshStampGhost();
  if (S.stampDate) status(`Date stamps will show ${fmtDate('D MMM YYYY')} until you change it back or close pdFU.`, 6000);
});
// drag a stamp up or down the list to reorder
let stampDragId = null;
$('#stamp-menu').addEventListener('dragstart', (e) => {
  const el = e.target.closest('[data-drag]'); if (!el) return;
  stampDragId = el.dataset.drag; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', stampDragId);
  setTimeout(() => el.classList.add('dragging'), 0);
});
$('#stamp-menu').addEventListener('dragover', (e) => {
  const el = e.target.closest('[data-drag]'); if (!el || !stampDragId) return;
  e.preventDefault();
  const from = S.stamps.findIndex((d) => d.id === stampDragId), to = S.stamps.findIndex((d) => d.id === el.dataset.drag);
  if (from < 0 || to < 0 || from === to) return;
  const r = el.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
  if ((to > from && !after) || (to < from && after)) return;     // wait until past the middle, so it doesn't flicker
  const [d] = S.stamps.splice(from, 1); S.stamps.splice(to, 0, d);
  const moving = $('#stamp-menu').querySelector(`[data-drag="${CSS.escape(stampDragId)}"]`);   // move the row itself: redrawing would end the drag
  el.parentNode.insertBefore(moving, after ? el.nextSibling : el);
});
$('#stamp-menu').addEventListener('drop', (e) => e.preventDefault());
$('#stamp-menu').addEventListener('dragend', () => { if (stampDragId) { stampDragId = null; saveStamps(); renderStampMenu(); } });
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#stamp-menu, #b-stamp')) closeStampMenu(); }, true);
window.addEventListener('blur', () => { if (!stampDragId) closeStampMenu(); });

// ---- stamp creator ----
let creating = null;                         // the design being made or changed
function fillDateFormats() {
  const other = S.stampDate && S.stampDate !== todayISO();
  $('#sn-date').innerHTML = '<option value="">No date</option>' + stampDateFmts().map((f) => `<option value="${f}">${other ? 'Stamp date' : "Today's date"}: ${fmtDate(f)}</option>`).join('');
}
fillDateFormats();
const customSwatch = (id) => `<label class="swatch custom" title="Any colour"><input type="color" id="${id}"><span>+</span></label>`;
$('#sn-colors').innerHTML = STAMP_COLORS.map((c) => `<button type="button" class="swatch" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('') + customSwatch('sn-color-any');
function openStampCreator(d) {
  creating = d ? { ...d } : { id: 's' + Date.now().toString(36), main: '', date: '', extra: '', sigLine: false, withSig: false, color: STAMP_COLORS[0] };
  if (creating.dbl && !creating.border) creating.border = 'double';
  fillDateFormats();
  $('#sn-title').textContent = d ? 'Change stamp' : 'New stamp';
  $('#sn-main').value = creating.main || '';
  $('#sn-date').value = creating.date || '';
  $('#sn-extra').value = creating.extra || '';
  $('#sn-sigline').checked = !!creating.sigLine;
  $('#sn-sig').innerHTML = '<option value="">Nothing (sign on paper)</option>' +
    S.sigs.items.map((g) => `<option value="${esc(g.id)}">My signature: ${esc(g.name)}${g.id === S.sigs.fav ? ' ★' : ''}</option>`).join('');
  $('#sn-sig').value = creating.withSig ? (sigById(creating.sigId) || sigById(S.sigs.fav) || S.sigs.items[0] || {}).id || '' : '';
  $('#stamp-new-form').querySelector(`input[name="sn-border"][value="${creating.border || 'single'}"]`).checked = true;
  $('#sn-corners').value = creating.square ? 'square' : 'round';
  $('#sn-letters').value = creating.outline ? 'outline' : 'solid';
  $('#sn-bigdate').checked = !!creating.bigDate;
  $('#sn-linestyle').value = creating.lineStyle || 'x';
  $('#sn-sigsize').value = Math.round((creating.sigScale || 1) * 100);
  $('#sn-size').value = Math.round(designH(creating));
  $('#sn-rot').value = creating.rot || 0;
  $('#sn-tilt').value = String(creating.tilt || 0);
  $('#sn-font').value = creating.font || 'sans';
  $('#sn-caps').checked = !creating.lower;
  $('#sn-extracaps').checked = !creating.extraLower;
  $('#sn-spacing').value = Math.round((creating.spacing || 0) * 100);
  $('#sn-ink').value = Math.round((creating.ink || 1) * 100);
  $('#sn-del').style.display = d && S.stamps.length > 1 ? '' : 'none';
  $('#sn-err').textContent = '';
  snSizeTouched = !!creating.h;
  // sections fold away; any that is in use opens by itself, so nothing set is ever hidden
  $('#sn-f-date').open = !!(creating.date || creating.extra);
  $('#sn-f-sig').open = !!creating.sigLine;
  $('#sn-f-look').open = !!((creating.font && creating.font !== 'sans') || creating.outline || creating.spacing || (creating.ink && creating.ink < 1) || creating.rot || creating.tilt);
  stampCreatorUpdate();
  $('#dlg-stampnew').showModal();
  $('#sn-main').focus();
}
function stampCreatorUpdate() {
  const c = creating;
  c.main = $('#sn-main').value.trim().slice(0, 30);            // kept as typed; stamps show it in capitals unless All capitals is off
  if ($('#sn-caps').checked) delete c.lower; else c.lower = true;
  if ($('#sn-extracaps').checked) delete c.extraLower; else c.extraLower = true;
  $('#sn-main').classList.toggle('as-typed', !!c.lower); $('#sn-extra').classList.toggle('as-typed', !!c.extraLower);
  c.date = $('#sn-date').value;
  c.extra = $('#sn-extra').value.trim().slice(0, 40);
  c.sigLine = $('#sn-sigline').checked;
  c.sigId = $('#sn-sig').value || undefined;
  c.withSig = c.sigLine && !!c.sigId;
  c.border = $('#stamp-new-form').querySelector('input[name="sn-border"]:checked').value; delete c.dbl;
  c.square = $('#sn-corners').value === 'square';
  $('#sn-corners').disabled = c.border === 'none';
  c.outline = $('#sn-letters').value === 'outline';
  c.bigDate = $('#sn-bigdate').checked;
  c.lineStyle = $('#sn-linestyle').value;
  c.sigScale = +$('#sn-sigsize').value / 100;
  c.rot = +$('#sn-rot').value; c.tilt = +$('#sn-tilt').value; c.font = $('#sn-font').value;
  c.spacing = +$('#sn-spacing').value / 100; c.ink = +$('#sn-ink').value / 100;
  if (document.activeElement !== $('#sn-rot-num')) $('#sn-rot-num').value = c.rot;
  $('#sn-spacing-val').textContent = c.spacing ? '+' + Math.round(c.spacing * 100) + '%' : 'Normal';
  $('#sn-ink-val').textContent = c.ink >= 1 ? 'Solid' : Math.round(c.ink * 100) + '%';
  $('#sn-sigsize-row').classList.toggle('off', !c.sigLine);
  $('#sn-sigsize-val').textContent = $('#sn-sigsize').value + '%';
  $('#sn-sigmove').classList.toggle('off', !c.withSig);
  $('#sn-sigmove-lbl').classList.toggle('off', !c.withSig);
  $('#sn-sig-reset').disabled = !(c.sigDx || c.sigDy);
  $('#sn-preview').tabIndex = c.withSig ? 0 : -1;
  if (snSizeTouched) c.h = +$('#sn-size').value; else $('#sn-size').value = Math.round(designH(c));
  $('#sn-size-val').textContent = sizeText(designH(c)) + ' tall';
  $('#sn-date-opts').classList.toggle('off', !c.date);
  $('#sn-linestyle').disabled = !c.sigLine;
  const hasSig = S.sigs.items.length > 0;
  $('#sn-sig').disabled = !c.sigLine || !hasSig;
  $('#sn-withsig-row').classList.toggle('off', !c.sigLine || !hasSig);
  $('#sn-signote').textContent = !hasSig ? 'No signature saved yet: add one with Sign ▾ or ⚙ Settings.'
    : c.withSig ? 'Your signature goes on the line each time you stamp.' : 'Leaves the line blank, to sign by hand on paper.';
  $('#sn-colors').querySelectorAll('[data-c]').forEach((b) => b.classList.toggle('on', b.dataset.c === c.color));
  $('#sn-dcolors').querySelectorAll('[data-c]').forEach((b) => b.classList.toggle('on', b.dataset.c === (c.dateColor || '')));
  const markAny = (id, col, presets) => {             // the + swatch shows a picked colour that isn't one of the four
    const lab = $('#' + id).parentElement, other = col && !presets.includes(col);
    lab.classList.toggle('on', !!other); lab.style.background = other ? col : ''; if (other) $('#' + id).value = col;
  };
  markAny('sn-color-any', c.color, STAMP_COLORS); markAny('sn-dcolor-any', c.dateColor, STAMP_COLORS);
  // what a folded section holds, in a few words
  $('#sn-sum-date').textContent = [c.date && fmtDate(c.date) + (c.bigDate ? ' (big)' : ''), c.extra].filter(Boolean).join(' · ') || 'None';
  $('#sn-sum-sig').textContent = !c.sigLine ? 'None' : c.withSig ? 'Your signature on the line' : 'Blank line to sign on paper';
  $('#sn-sum-look').textContent = [$('#sn-font').selectedOptions[0].text.replace(/ \(.*/, ''), c.outline && 'outline', c.spacing && 'spaced', c.ink < 1 && 'faded ink',
    c.rot && c.rot + '°', c.tilt && 'random tilt'].filter(Boolean).join(' · ');
  $('#sn-preview').innerHTML = stampPreviewSvg({ ...c, main: c.main || 'WORDING' }, 0, 0, true, designH(c) * 4 / 3);   // true size: 1 pt = 4/3 screen px
}
let snSizeTouched = false;
// Moving the signature: drag it in the preview, or click the preview and use the arrow keys.
// The offset is in stamp units (the main wording's size), so it stays right when the stamp is made bigger or smaller.
const snUnitPx = () => designH(creating) * 4 / 3 / stampLayout(stampFromDesign(creating)).hu;
function snMoveSig(dxPx, dyPx, from) {              // screen pixels, turned back by the stamp's angle
  const r = ((stampFromDesign(creating, false).rot || 0) * Math.PI) / 180, k = snUnitPx();
  const ux = (dxPx * Math.cos(r) + dyPx * Math.sin(r)) / k, uy = (-dxPx * Math.sin(r) + dyPx * Math.cos(r)) / k;
  creating.sigDx = +clamp((from?.[0] ?? creating.sigDx ?? 0) + ux, -20, 20).toFixed(3);
  creating.sigDy = +clamp((from?.[1] ?? creating.sigDy ?? 0) + uy, -10, 10).toFixed(3);
  if (Math.abs(creating.sigDx) < 0.01) delete creating.sigDx;
  if (Math.abs(creating.sigDy) < 0.01) delete creating.sigDy;
  stampCreatorUpdate();
}
function snOverSig(e) {
  const g = creating?.withSig && $('#sn-preview .st-sig');
  if (!g) return false;
  const b = g.getBoundingClientRect(), pad = 8;
  return e.clientX > b.left - pad && e.clientX < b.right + pad && e.clientY > b.top - pad && e.clientY < b.bottom + pad;
}
let snDrag = null;
$('#sn-preview').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !snOverSig(e)) return;
  e.preventDefault(); $('#sn-preview').focus({ preventScroll: true });
  snDrag = { x: e.clientX, y: e.clientY, from: [creating.sigDx || 0, creating.sigDy || 0] };
  $('#sn-preview').setPointerCapture(e.pointerId); $('#sn-preview').classList.add('dragging');
});
$('#sn-preview').addEventListener('pointermove', (e) => {
  if (!snDrag) { $('#sn-preview').classList.toggle('over-sig', snOverSig(e)); return; }
  snMoveSig(e.clientX - snDrag.x, e.clientY - snDrag.y, snDrag.from);
});
const snDragEnd = () => { snDrag = null; $('#sn-preview').classList.remove('dragging'); };
$('#sn-preview').addEventListener('pointerup', snDragEnd);
$('#sn-preview').addEventListener('pointercancel', snDragEnd);
$('#sn-preview').addEventListener('keydown', (e) => {
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d || !creating?.withSig) return;
  e.preventDefault();
  const step = e.shiftKey ? 5 : 1;                 // a screen pixel at a time, five with Shift
  snMoveSig(d[0] * step, d[1] * step);
});
$('#sn-sig-reset').onclick = () => { delete creating.sigDx; delete creating.sigDy; stampCreatorUpdate(); };
$('#stamp-new-form').addEventListener('input', (e) => {
  if (e.target.id === 'sn-size') snSizeTouched = true;
  if (e.target.id === 'sn-rot-num') { const v = Math.round(+e.target.value); if (!Number.isFinite(v) || e.target.value === '') return; $('#sn-rot').value = clamp(v, -180, 180); }
  stampCreatorUpdate();
});
$('#sn-rot-num').addEventListener('change', (e) => { e.target.value = $('#sn-rot').value; });
$('#sn-rot-0').onclick = () => { $('#sn-rot').value = 0; $('#sn-rot-num').value = 0; stampCreatorUpdate(); };
$('#sn-colors').onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) { creating.color = b.dataset.c; stampCreatorUpdate(); } };
$('#sn-dcolors').innerHTML = '<button type="button" class="same" data-c="" title="Same colour as the stamp">Same</button>' +
  STAMP_COLORS.map((c) => `<button type="button" class="swatch" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('') + customSwatch('sn-dcolor-any');
$('#sn-color-any').addEventListener('input', (e) => { creating.color = e.target.value; stampCreatorUpdate(); });
$('#sn-dcolor-any').addEventListener('input', (e) => { creating.dateColor = e.target.value; stampCreatorUpdate(); });
$('#sn-dcolors').onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) { creating.dateColor = b.dataset.c || undefined; stampCreatorUpdate(); } };
$('#sn-cancel').onclick = () => $('#dlg-stampnew').close();
$('#sn-del').onclick = () => {
  if (!confirm(`Delete the stamp "${designName(creating)}"? Stamps already on your PDFs stay.`)) return;
  S.stamps = S.stamps.filter((d) => d.id !== creating.id); saveStamps(); updateStampButton();
  $('#dlg-stampnew').close();
};
$('#stamp-new-form').addEventListener('submit', (e) => {
  stampCreatorUpdate();
  if (!creating.main) { e.preventDefault(); $('#sn-err').textContent = 'Type the stamp wording, e.g. RECEIVED'; $('#sn-main').focus(); return; }
  const i = S.stamps.findIndex((d) => d.id === creating.id);
  if (i >= 0) S.stamps[i] = creating; else S.stamps.push(creating);
  saveStamps(); setCurStamp(creating.id);
  if (S.pdf) { setTool('stamp'); viewer.focus(); status('Click where the stamp goes. Stamp ▾ ✎ changes it later.', 5000); }
});
function openSigManager() { renderSigList(S.sigs.fav); $('#dlg-sigs').showModal(); }
function drawSigPreview(canvas, sig, color = '#0d2a8a') {
  const ctx = canvas.getContext('2d'), W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const bw = Math.min(W - 12, (H - 12) * sig.aspect), bh = bw / sig.aspect, ox = (W - bw) / 2, oy = (H - bh) / 2;
  if (sig.img) {
    const im = new Image();
    im.onload = () => ctx.drawImage(im, ox, oy, bw, bh);
    im.src = sig.img;
    return;
  }
  ctx.strokeStyle = color; ctx.lineWidth = 1.8; ctx.lineCap = ctx.lineJoin = 'round';
  for (const s of sig.strokes) {
    ctx.beginPath();
    s.forEach(([x, y], i) => (i ? ctx.lineTo(ox + x * bw, oy + y * bh) : ctx.moveTo(ox + x * bw, oy + y * bh)));
    if (s.length === 1) ctx.lineTo(ox + s[0][0] * bw + 0.1, oy + s[0][1] * bh);
    ctx.stroke();
  }
}

/* ---------- the "New signature" window: draw, type or upload ---------- */
const SIG_FONTS = [['great-vibes', 'Great Vibes'], ['dancing-script', 'Dancing Script'], ['allura', 'Allura'], ['mr-dafoe', 'Mr Dafoe']];
const SIG_INKS = [['#0d2a8a', 'Blue'], ['#111111', 'Black']];
const sigUi = { mode: 'draw', font: 0, ink: SIG_INKS[0][0], picture: null, uploadBitmap: null };
let padStrokes = [];
const pad = $('#sig-pad');

let sigFontsReady = null;
function loadSigFonts() {
  return (sigFontsReady ||= Promise.all(SIG_FONTS.map(async ([file, name]) => {
    const face = new FontFace('QP ' + name, await resource(`sigfont/${file}.woff2`));
    document.fonts.add(await face.load());
  })));
}
// Cut a canvas down to its inked area (plus a small margin). Returns null if nothing is drawn.
function cropToInk(src, margin = 4) {
  const { width: W, height: H } = src, data = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (data[(y * W + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  x0 = Math.max(0, x0 - margin); y0 = Math.max(0, y0 - margin); x1 = Math.min(W - 1, x1 + margin); y1 = Math.min(H - 1, y1 + margin);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(src, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}
function typedPicture() {
  const text = $('#sig-text').value.trim();
  if (!text) return null;
  const font = `160px "QP ${SIG_FONTS[sigUi.font][1]}"`;
  const m = document.createElement('canvas').getContext('2d');
  m.font = font;
  const c = document.createElement('canvas');
  c.width = Math.ceil(m.measureText(text).width + 240); c.height = 360;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.font = font; g.fillStyle = sigUi.ink; g.textBaseline = 'alphabetic';
  g.fillText(text, 120, 240);
  return cropToInk(c);
}
function uploadPicture() {
  const bmp = sigUi.uploadBitmap;
  if (!bmp) return null;
  const k = Math.min(1, 1000 / bmp.width, 500 / bmp.height);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, c.width, c.height);
  if (!$('#sig-bg').checked) return c;
  // Paper becomes see-through and ink keeps its colour. The paper's brightness is measured in small
  // blocks, so shadows and uneven light in a phone photo are removed too.
  const W = c.width, H = c.height, img = g.getImageData(0, 0, W, H), d = img.data, B = 32;
  const lum = new Float32Array(W * H);
  for (let i = 0, j = 0; j < lum.length; i += 4, j++) lum[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  const bw = Math.ceil(W / B), bh = Math.ceil(H / B), paper = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    const vals = [];
    for (let y = by * B; y < Math.min(H, by * B + B); y += 2) for (let x = bx * B; x < Math.min(W, bx * B + B); x += 2) vals.push(lum[y * W + x]);
    vals.sort((p, q) => p - q);
    paper[by * bw + bx] = Math.max(vals[Math.floor(vals.length * 0.9)] || 255, 40);
  }
  const paperAt = (x, y) => {                  // smooth between block centres
    const fx = Math.min(Math.max(x / B - 0.5, 0), bw - 1), fy = Math.min(Math.max(y / B - 0.5, 0), bh - 1);
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(x0 + 1, bw - 1), y1 = Math.min(y0 + 1, bh - 1), tx = fx - x0, ty = fy - y0;
    const top = paper[y0 * bw + x0] * (1 - tx) + paper[y0 * bw + x1] * tx, bot = paper[y1 * bw + x0] * (1 - tx) + paper[y1 * bw + x1] * tx;
    return top * (1 - ty) + bot * ty;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const j = y * W + x, dark = 1 - lum[j] / paperAt(x, y);          // 0 = paper, 1 = black
    const a = Math.max(0, Math.min(1, (dark - 0.15) / 0.25));
    d[j * 4 + 3] = Math.round(d[j * 4 + 3] * a);
  }
  g.putImageData(img, 0, 0);
  return cropToInk(c);
}
function refreshPicture() {
  sigUi.picture = sigUi.mode === 'type' ? typedPicture() : sigUi.mode === 'upload' ? uploadPicture() : null;
  drawPad();
}
function drawPad() {
  const ctx = pad.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, pad.width, pad.height);
  ctx.strokeStyle = '#ccc'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(20, pad.height * 0.75); ctx.lineTo(pad.width - 20, pad.height * 0.75); ctx.stroke();
  ctx.setLineDash([]);
  if (sigUi.mode !== 'draw') {
    const p = sigUi.picture;
    if (p) {
      const k = Math.min((pad.width - 40) / p.width, (pad.height - 30) / p.height, sigUi.mode === 'type' ? 0.6 : 1);
      ctx.drawImage(p, (pad.width - p.width * k) / 2, (pad.height - p.height * k) / 2, p.width * k, p.height * k);
    } else {
      ctx.fillStyle = '#999'; ctx.font = '15px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText(sigUi.mode === 'type' ? 'Type your name above' : 'Choose an image, drop one here, or paste one (Ctrl+V)', pad.width / 2, pad.height / 2);
      ctx.textAlign = 'start';
    }
    return;
  }
  ctx.strokeStyle = '#0d2a8a'; ctx.lineWidth = 2.6; ctx.lineCap = ctx.lineJoin = 'round';
  for (const s of padStrokes) {
    ctx.beginPath();
    s.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (s.length === 1) ctx.lineTo(s[0][0] + 0.1, s[0][1]);
    ctx.stroke();
  }
}
function setSigMode(mode) {
  sigUi.mode = mode;
  document.querySelectorAll('#sig-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  document.querySelectorAll('.sig-mode').forEach((d) => { d.hidden = d.dataset.mode !== mode; });
  pad.style.cursor = mode === 'draw' ? 'crosshair' : 'default';
  if (mode === 'type') {
    loadSigFonts().then(() => { renderFontChoices(); refreshPicture(); }).catch((e) => alert('Could not load the handwriting fonts: ' + e.message));
    setTimeout(() => $('#sig-text').focus(), 0);
  }
  refreshPicture();
}
document.querySelectorAll('#sig-tabs button').forEach((b) => { b.onclick = () => setSigMode(b.dataset.mode); });
function renderFontChoices() {
  const sample = $('#sig-text').value.trim() || $('#sig-name').value.trim() || 'Your Name';
  $('#sig-fonts').innerHTML = SIG_FONTS.map(([, name], i) =>
    `<button data-i="${i}" class="${i === sigUi.font ? 'on' : ''}" title="${name}" style="font-family:'QP ${name}';color:${sigUi.ink}">${esc(sample)}</button>`).join('');
  $('#sig-fonts').querySelectorAll('button').forEach((b) => { b.onclick = () => { sigUi.font = +b.dataset.i; renderFontChoices(); refreshPicture(); }; });
}
$('#sig-inks').innerHTML = SIG_INKS.map(([c, name]) => `<button data-c="${c}" title="${name}" style="background:${c}"></button>`).join('');
function renderInks() { $('#sig-inks').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.c === sigUi.ink)); }
$('#sig-inks').querySelectorAll('button').forEach((b) => { b.onclick = () => { sigUi.ink = b.dataset.c; renderInks(); renderFontChoices(); refreshPicture(); }; });
renderInks();
$('#sig-text').addEventListener('input', () => { renderFontChoices(); refreshPicture(); });

async function useUploadedImage(file) {
  if (!file) return;
  if (!/^image\//.test(file.type)) { alert('Please choose a picture file (PNG or JPG).'); return; }
  try { sigUi.uploadBitmap = await createImageBitmap(file); }
  catch (e) { alert('Could not read that picture. Try saving it as a PNG or JPG first.'); return; }
  if (sigUi.mode !== 'upload') setSigMode('upload'); else refreshPicture();
  if (!sigUi.picture) alert('No signature was found in that picture. If it is on a coloured or dark background, untick "Remove white background".');
}
$('#sig-pick').onclick = () => $('#sig-file').click();
$('#sig-file').onchange = (e) => { useUploadedImage(e.target.files[0]); e.target.value = ''; };
$('#sig-bg').onchange = refreshPicture;
pad.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); pad.classList.add('drop'); });
pad.addEventListener('dragleave', () => pad.classList.remove('drop'));
pad.addEventListener('drop', (e) => {
  e.preventDefault(); e.stopPropagation(); pad.classList.remove('drop');
  useUploadedImage([...(e.dataTransfer?.files || [])][0]);
});
$('#dlg-sig').addEventListener('paste', (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => /^image\//.test(f.type));
  if (file) { e.preventDefault(); useUploadedImage(file); }
});

pad.addEventListener('pointerdown', (e) => {
  if (sigUi.mode !== 'draw') { if (sigUi.mode === 'upload') $('#sig-file').click(); return; }
  pad.setPointerCapture(e.pointerId);
  const r = pad.getBoundingClientRect();
  padStrokes.push([[(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height]]);
  drawPad();
});
pad.addEventListener('pointermove', (e) => {
  if (sigUi.mode !== 'draw' || !(e.buttons & 1) || !padStrokes.length) return;
  const r = pad.getBoundingClientRect(), s = padStrokes[padStrokes.length - 1];
  const p = [(e.clientX - r.left) * pad.width / r.width, (e.clientY - r.top) * pad.height / r.height];
  const last = s[s.length - 1];
  if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 1.2) { s.push(p); drawPad(); }
});
$('#sig-clear').onclick = () => {
  if (sigUi.mode === 'draw') padStrokes = [];
  else if (sigUi.mode === 'type') { $('#sig-text').value = ''; renderFontChoices(); }
  else sigUi.uploadBitmap = null;
  refreshPicture();
};

let sigDialogResolve = null;
function newSignature() {
  return new Promise((resolve) => {
    padStrokes = []; sigUi.uploadBitmap = null; sigUi.picture = null;
    $('#sig-text').value = '';
    $('#sig-name').value = `Signature ${S.sigs.items.length + 1}`;
    $('#sig-size').value = 130; sigSizeLabel();
    sigDialogResolve = resolve;
    $('#dlg-sig').showModal();
    setSigMode('draw');
  });
}
$('#sig-cancel').onclick = () => { $('#dlg-sig').close(); };
$('#dlg-sig').addEventListener('close', () => { if (sigDialogResolve) { sigDialogResolve(null); sigDialogResolve = null; } refreshSigSelect(); });
const newImgKey = () => 'i' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
$('#sig-ok').onclick = () => {
  let n = 1;
  while (sigById('sig' + n)) n++;
  const sig = { id: 'sig' + n, name: $('#sig-name').value.trim() || 'Signature ' + n };
  if (sigUi.mode === 'draw') {
    const pts = padStrokes.flat();
    if (!pts.length) { alert('Draw your signature first.'); return; }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(Math.max(...xs) - x0, 1), h = Math.max(Math.max(...ys) - y0, 1);
    sig.aspect = w / h;
    sig.strokes = padStrokes.map((s) => s.map(([x, y]) => [+((x - x0) / w).toFixed(4), +((y - y0) / h).toFixed(4)]));
  } else {
    const p = sigUi.picture;
    if (!p) { alert(sigUi.mode === 'type' ? 'Type your name first.' : 'Choose a picture of your signature first.'); return; }
    sig.aspect = p.width / p.height;
    sig.img = p.toDataURL('image/png');
    sig.imgKey = newImgKey();
    S.images[sig.imgKey] = sig.img;
  }
  sig.w = +$('#sig-size').value;
  S.sigs.items.push(sig);
  if (!S.sigs.fav) S.sigs.fav = sig.id;
  S.activeSig = sig.id;
  saveSigs();
  const res = sigDialogResolve; sigDialogResolve = null;
  $('#dlg-sig').close();
  if (res) res(sig);
  renderSigList(sig.id);
  if (S.pdf && !$('#dlg-sigs').open) setTool('signature');
};

// how wide a signature comes out when placed (it can still be resized on the page)
function sigSizeLabel() { $('#sig-size-val').textContent = sizeText(+$('#sig-size').value) + ' wide'; }
$('#sig-size').addEventListener('input', sigSizeLabel);
function sigsSizeShow() {
  const s = sigById(sigListSel), row = $('#sigs-size-row');
  row.classList.toggle('off', !s);
  if (!s) return;
  $('#sigs-size').value = Math.round(defaultSigSize(s.aspect, s)[0]);
  $('#sigs-size-val').textContent = sizeText(+$('#sigs-size').value) + ' wide';
}
$('#sigs-size').addEventListener('input', () => {
  const s = sigById(sigListSel); if (!s) return;
  s.w = +$('#sigs-size').value; saveSigs(); sigsSizeShow();
});
let sigListSel = null;
function renderSigList(selId = sigListSel) {
  sigListSel = selId;
  const ul = $('#sig-list');
  setTimeout(sigsSizeShow, 0);
  if (!S.sigs.items.length) { ul.innerHTML = '<li class="empty">No signatures yet. Click "New…" to add one.</li>'; return; }
  ul.innerHTML = '';
  for (const s of S.sigs.items) {
    const li = document.createElement('li');
    if (s.id === selId) li.className = 'sel';
    li.innerHTML = `<span class="star">${s.id === S.sigs.fav ? '★' : ''}</span><canvas width="200" height="56"></canvas><span>${esc(s.name)}</span>`;
    drawSigPreview(li.querySelector('canvas'), s);
    li.onclick = () => renderSigList(s.id);
    li.ondblclick = () => { S.sigs.fav = s.id; saveSigs(); renderSigList(s.id); };
    ul.appendChild(li);
  }
}

$('#sigs-close').onclick = () => $('#dlg-sigs').close();
$('#sigs-new').onclick = () => newSignature();
$('#sigs-rename').onclick = () => {
  const s = sigById(sigListSel);
  if (!s) return;
  const name = prompt('New name for this signature:', s.name);
  if (name && name.trim()) { s.name = name.trim(); saveSigs(); renderSigList(); }
};
$('#sigs-delete').onclick = () => {
  const s = sigById(sigListSel);
  if (!s || !confirm(`Delete the signature "${s.name}"?\n(Signatures already placed in PDFs are not affected.)`)) return;
  S.sigs.items = S.sigs.items.filter((x) => x !== s);
  if (S.sigs.fav === s.id) S.sigs.fav = S.sigs.items[0]?.id || null;
  saveSigs(); renderSigList(S.sigs.fav);
};
$('#sigs-fav').onclick = () => { if (sigById(sigListSel)) { S.sigs.fav = sigListSel; saveSigs(); renderSigList(); } };
async function useFavourite() {
  if (!S.pdf) return;
  if (!S.sigs.items.length) { await newSignature(); return; }
  S.activeSig = S.sigs.fav || S.sigs.items[0].id;
  refreshSigSelect();
  setTool('signature');
  status(`★ ${currentSig().name}: click to place it, or drag to set the size. Esc to cancel.`);
}

/* ============================== building the output PDF ============================== */
function invert([a, b, c, d, e, f]) {
  const det = a * d - b * c;
  return [d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det];
}
function itemOps(it, ctx) {
  if (it.kind === 'note' || it.kind === 'field') return [];   // comments are saved as PDF annotations (addNoteAnnots), fields as form fields
  const P = PDFLib, ops = [P.pushGraphicsState()];
  if (it.dash && LINE_STYLE_KINDS.has(it.kind)) { const w = it.width || 2; ops.push(P.setDashPattern(it.dash === 'dot' ? [0, w * 2] : [w * 3, w * 2.5], 0)); }
  const turned = (it.rot && ROT_KINDS.has(it.kind)) || (it.prot && PROT_KINDS.has(it.kind));
  if (turned) {                                       // turn around the centre, same as on screen
    const deg = ROT_KINDS.has(it.kind) ? it.rot : it.prot, [pcx, pcy] = ROT_KINDS.has(it.kind) ? [it.x + it.w / 2, it.y + it.h / 2] : protCentre(it);
    const a = (deg * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a), cx = pcx, cy = pcy;
    ops.push(P.concatTransformationMatrix(c, sn, -sn, c, cx - c * cx + sn * cy, cy - sn * cx - c * cy));
  }
  const [r, g, b] = hexRgb(it.color);
  const poly = (pts) => { ops.push(P.moveTo(...pts[0])); for (const p of pts.slice(1)) ops.push(P.lineTo(...p)); };
  const rect = (x, y, w, h) => { poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]); ops.push(P.closePath()); };
  switch (it.kind) {
    case 'highlight':
      ops.push(P.setGraphicsState(ctx.hlState()), P.setFillingRgbColor(r, g, b)); rect(it.x, it.y, it.w, it.h); ops.push(P.fill()); break;
    case 'whiteout': case 'redact':
      ops.push(P.setFillingRgbColor(r, g, b)); rect(it.x, it.y, it.w, it.h); ops.push(P.fill()); break;
    case 'cloud': {
      const sg = cloudSegs(it);
      ops.push(P.setStrokingRgbColor(r, g, b), P.setLineWidth(it.width), P.moveTo(...sg[0][0]));
      for (const q of sg) ops.push(P.appendBezierCurve(...q[1], ...q[2], ...q[3]));
      ops.push(P.closePath(), P.stroke());
      break;
    }
    case 'rect': case 'rrect': {
      const rr = rrectRadius(it);
      if (!(rr > 0)) { ops.push(P.setStrokingRgbColor(r, g, b), P.setLineWidth(it.width)); rect(it.x, it.y, it.w, it.h); ops.push(P.stroke()); break; }
      const k = 0.5522847498 * rr, { x, y, w, h } = it;
      ops.push(P.setStrokingRgbColor(r, g, b), P.setLineWidth(it.width),
        P.moveTo(x + rr, y), P.lineTo(x + w - rr, y), P.appendBezierCurve(x + w - rr + k, y, x + w, y + rr - k, x + w, y + rr),
        P.lineTo(x + w, y + h - rr), P.appendBezierCurve(x + w, y + h - rr + k, x + w - rr + k, y + h, x + w - rr, y + h),
        P.lineTo(x + rr, y + h), P.appendBezierCurve(x + rr - k, y + h, x, y + h - rr + k, x, y + h - rr),
        P.lineTo(x, y + rr), P.appendBezierCurve(x, y + rr - k, x + rr - k, y, x + rr, y), P.closePath(), P.stroke());
      break;
    }
    case 'ellipse': {
      const k = 0.5522847498, cx = it.x + it.w / 2, cy = it.y + it.h / 2, rx = it.w / 2, ry = it.h / 2;
      ops.push(P.setStrokingRgbColor(r, g, b), P.setLineWidth(it.width), P.moveTo(cx + rx, cy),
        P.appendBezierCurve(cx + rx, cy + k * ry, cx + k * rx, cy + ry, cx, cy + ry),
        P.appendBezierCurve(cx - k * rx, cy + ry, cx - rx, cy + k * ry, cx - rx, cy),
        P.appendBezierCurve(cx - rx, cy - k * ry, cx - k * rx, cy - ry, cx, cy - ry),
        P.appendBezierCurve(cx + k * rx, cy - ry, cx + rx, cy - k * ry, cx + rx, cy), P.closePath(), P.stroke());
      break;
    }
    case 'bubble': {
      const G = bubbleGeom(it), rr = G.r, k = 0.5522847498 * rr, { x, y, w, h } = it;
      ops.push(P.setFillingRgbColor(1, 1, 1), P.setStrokingRgbColor(r, g, b), P.setLineWidth(it.width),
        P.moveTo(x + rr, y), P.lineTo(x + w - rr, y), P.appendBezierCurve(x + w - rr + k, y, x + w, y + rr - k, x + w, y + rr),
        P.lineTo(x + w, y + h - rr), P.appendBezierCurve(x + w, y + h - rr + k, x + w - rr + k, y + h, x + w - rr, y + h),
        P.lineTo(x + rr, y + h), P.appendBezierCurve(x + rr - k, y + h, x, y + h - rr + k, x, y + h - rr),
        P.lineTo(x, y + rr), P.appendBezierCurve(x, y + rr - k, x + rr - k, y, x + rr, y), P.closePath(), P.fillAndStroke());
      if (G.tail) {
        const T = G.tail;
        poly([T.i1, T.b1, T.tip, T.b2, T.i2]); ops.push(P.closePath(), P.fill());
        poly([T.b1, T.tip, T.b2]); ops.push(P.stroke());
      }
      if (it.text) {
        const pad = bubblePad(it);
        ops.push(P.setFillingRgbColor(0, 0, 0), P.beginText(), P.setFontAndSize(ctx.fontName(), it.size));
        wrapText(it.text, it.size, Math.max(10, it.w - 2 * pad)).forEach((line, i) => {
          const safe = [...line].map((ch) => (ctx.charset.has(ch.codePointAt(0)) ? ch : '?')).join('');
          ops.push(P.setTextMatrix(1, 0, 0, -1, x + pad, y + pad + it.size * BASELINE + i * it.size * LINE_H), P.showText(ctx.font.encodeText(safe)));
        });
        ops.push(P.endText());
      }
      break;
    }
    case 'pen':
      if (it.hl) ops.push(P.setGraphicsState(ctx.hlState()));
      ops.push(P.setStrokingRgbColor(r, g, b), P.setLineWidth(it.width));
      poly(it.points.length === 1 ? [it.points[0], [it.points[0][0] + 0.01, it.points[0][1]]] : it.points);
      ops.push(P.stroke());
      break;
    case 'check': case 'cross':
      ops.push(P.setStrokingRgbColor(r, g, b), P.setLineWidth(stampWidth(it)));
      for (const s of it.kind === 'check' ? CHECK_PTS : CROSS_PTS) poly(s.map(([px, py]) => [it.x + px * it.w, it.y + py * it.h]));
      ops.push(P.stroke());
      break;
    case 'marker': {
      const k = 0.5522847498, cx = it.x + it.w / 2, cy = it.y + it.h / 2, rr = it.w / 2, fs = markerFont(it), label = String(it.n);
      ops.push(P.setFillingRgbColor(r, g, b), P.moveTo(cx + rr, cy),
        P.appendBezierCurve(cx + rr, cy + k * rr, cx + k * rr, cy + rr, cx, cy + rr),
        P.appendBezierCurve(cx - k * rr, cy + rr, cx - rr, cy + k * rr, cx - rr, cy),
        P.appendBezierCurve(cx - rr, cy - k * rr, cx - k * rr, cy - rr, cx, cy - rr),
        P.appendBezierCurve(cx + k * rr, cy - rr, cx + rr, cy - k * rr, cx + rr, cy), P.closePath(), P.fill());
      const tw = ctx.bold.widthOfTextAtSize(label, fs);
      ops.push(P.setFillingRgbColor(...hexRgb(contrastOn(it.color))), P.beginText(), P.setFontAndSize(ctx.boldName(), fs),
        P.setTextMatrix(1, 0, 0, -1, cx - tw / 2, cy + fs * 0.36), P.showText(ctx.bold.encodeText(label)), P.endText());
      break;
    }
    case 'stamp': {
      const P_ = stampParts(it), [sfName, sFont, sSet] = ctx.stampFont(it);
      if (it.ink) ops.push(P.setGraphicsState(ctx.inkState(it.ink)));
      ops.push(P.setStrokingRgbColor(r, g, b));
      for (const q of P_.borders) {
        const { x, y, w, h, r: rr } = q;
        ops.push(P.setLineWidth(q.sw), P.moveTo(x + rr, y), P.lineTo(x + w - rr, y),
          P.appendQuadraticCurve(x + w, y, x + w, y + rr), P.lineTo(x + w, y + h - rr), P.appendQuadraticCurve(x + w, y + h, x + w - rr, y + h),
          P.lineTo(x + rr, y + h), P.appendQuadraticCurve(x, y + h, x, y + h - rr), P.lineTo(x, y + rr), P.appendQuadraticCurve(x, y, x + rr, y),
          P.closePath(), P.stroke());
      }
      if (P_.rule) {
        ops.push(P.setLineWidth(P_.rule.sw), P.setLineCap(P.LineCapStyle.Butt));
        if (P_.rule.dash) ops.push(P.setDashPattern(P_.rule.dash, 0));
        ops.push(P.moveTo(P_.rule.x1, P_.rule.y), P.lineTo(P_.rule.x2, P_.rule.y), P.stroke(), P.setDashPattern([], 0), P.setLineCap(P.LineCapStyle.Round));
      }
      for (const t of P_.texts) {
        const label = [...t.t].filter((ch) => sSet.has(ch.codePointAt(0))).join('');
        if (!label) continue;
        const tc = (t.ls || 0) * t.f, n = [...label].length;
        const squeeze = (t.w / (sFont.widthOfTextAtSize(label, 1) * t.f + tc * (n - 1))) * 100;     // stretch to the same width as on screen
        ops.push(P.setFillingRgbColor(...(t.color ? hexRgb(t.color) : [r, g, b])), P.beginText(), P.setFontAndSize(sfName, t.f), P.setCharacterSqueeze(squeeze), P.setCharacterSpacing(tc));
        if (t.outline) ops.push(P.setLineWidth(t.f * 0.035), P.setTextRenderingMode(P.TextRenderingMode.Outline));
        ops.push(P.setTextMatrix(1, 0, 0, -1, t.x, t.y), P.showText(sFont.encodeText(label)));
        if (t.outline) ops.push(P.setTextRenderingMode(P.TextRenderingMode.Fill));
        ops.push(P.endText());
      }
      const sg = P_.sig;
      if (sg && it.img) {
        ops.push(P.pushGraphicsState(), P.concatTransformationMatrix(sg.w, 0, 0, -sg.h, sg.x, sg.y + sg.h), P.drawObject(ctx.imageName(it.img)), P.popGraphicsState());
      } else if (sg) {
        ops.push(P.setStrokingRgbColor(...hexRgb(it.sigColor || '#0d2a8a')), P.setLineWidth(Math.max(0.5, sg.w / 110)));
        for (const st of it.sigStrokes) poly((st.length === 1 ? [st[0], [st[0][0] + 0.001, st[0][1]]] : st).map(([px, py]) => [sg.x + px * sg.w, sg.y + py * sg.h]));
        ops.push(P.stroke());
      }
      break;
    }
    case 'line': case 'underline': case 'strike': case 'arrow':
      ops.push(P.setStrokingRgbColor(r, g, b), P.setLineWidth(it.width));
      poly([[it.x1, it.y1], [it.x2, it.y2]]);
      if (it.kind === 'arrow') { const [h1, h2] = arrowHead(it); poly([h1, [it.x2, it.y2], h2]); }
      ops.push(P.stroke());
      break;
    case 'signature':
      if (it.img) {                     // picture: unit square -> the box (our y axis points down)
        ops.push(P.concatTransformationMatrix(it.w, 0, 0, -it.h, it.x, it.y + it.h), P.drawObject(ctx.imageName(it.img)));
        break;
      }
      ops.push(P.setStrokingRgbColor(r, g, b), P.setLineWidth(it.width));
      for (const s of it.strokes) {
        const pts = (s.length === 1 ? [s[0], [s[0][0] + 0.001, s[0][1]]] : s).map(([px, py]) => [it.x + px * it.w, it.y + py * it.h]);
        poly(pts);
      }
      ops.push(P.stroke());
      break;
    case 'text': {
      if (it.cover) { ops.push(P.setFillingRgbColor(...hexRgb(it.cover.c))); rect(it.cover.x, it.cover.y, it.cover.w, it.cover.h); ops.push(P.fill()); }
      if (!it.text.trim()) break;
      const [fname, fnt, fset] = ctx.fontFor(it), fb = it.font?.fauxBold, skew = it.font?.fauxItalic ? 0.2 : 0;
      const safeOf = (line) => [...line].map((ch) => (fset.has(ch.codePointAt(0)) ? ch : '?')).join('');
      ops.push(P.setFillingRgbColor(r, g, b));
      for (const [bx, by, bw, bh] of textDecoBars(it, (l) => fnt.widthOfTextAtSize(safeOf(l), it.size))) rect(bx, by, bw, bh);
      if (it.underline || it.strike) ops.push(P.fill());
      ops.push(P.beginText(), P.setFontAndSize(fname, it.size));
      if (fb) ops.push(P.setStrokingRgbColor(r, g, b), P.setLineWidth(it.size * 0.035), P.setTextRenderingMode(P.TextRenderingMode.FillAndStroke));
      it.text.split('\n').forEach((line, i) => {
        // y axis points down in our space, so flip the text back upright
        ops.push(P.setTextMatrix(1, 0, skew, -1, it.x, it.y + it.size * BASELINE + i * it.size * LINE_H), P.showText(fnt.encodeText(safeOf(line))));
      });
      if (fb) ops.push(P.setTextRenderingMode(P.TextRenderingMode.Fill));
      ops.push(P.endText());
      break;
    }
  }
  ops.push(P.popGraphicsState());
  return ops;
}

/* ---------- Edit text: take the original words out of the page when saving ---------- */
// An edited line is drawn as new text over a cover. Without this, the old words would still be in the file under
// the cover: found by search, copied by copy-paste. When saving, the page's own text-drawing commands that start
// inside an edit's cover are removed from the page's content. Only where that is clearly safe: the whole command
// lies inside the cover, and nothing later on the same line relies on where it ended. Anything else (text inside
// a form XObject, a line that runs on past the cover, a content stream shared with another page) keeps the cover only.
function pdfTokens(s) {                          // content stream → tokens with their start and end offsets
  const out = [], n = s.length, WS = ' \t\r\n\f\0', DELIM = '()<>[]{}/%';
  let i = 0;
  while (i < n) {
    const ch = s[i];
    if (WS.includes(ch)) { i++; continue; }
    if (ch === '%') { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    const start = i;
    if (ch === '(') {                            // literal string, nested brackets and \ escapes
      let depth = 0, v = '';
      for (; i < n; i++) {
        const c = s[i];
        if (c === '\\') { v += c + s[i + 1]; i++; continue; }
        if (c === '(') { depth++; if (depth === 1) continue; }
        if (c === ')') { depth--; if (depth === 0) { i++; break; } }
        v += c;
      }
      out.push({ t: 'str', v, start, end: i }); continue;
    }
    if (ch === '<' && s[i + 1] === '<') { out.push({ t: '<<', start, end: i + 2 }); i += 2; continue; }
    if (ch === '>' && s[i + 1] === '>') { out.push({ t: '>>', start, end: i + 2 }); i += 2; continue; }
    if (ch === '<') { const e = s.indexOf('>', i); i = e < 0 ? n : e + 1; out.push({ t: 'hex', v: s.slice(start + 1, i - 1).replace(/\s/g, ''), start, end: i }); continue; }
    if (ch === '[' || ch === ']' || ch === '{' || ch === '}') { out.push({ t: ch, start, end: i + 1 }); i++; continue; }
    if (ch === '/') { i++; while (i < n && !WS.includes(s[i]) && !DELIM.includes(s[i])) i++; out.push({ t: 'name', v: s.slice(start, i), start, end: i }); continue; }
    while (i < n && !WS.includes(s[i]) && !DELIM.includes(s[i])) i++;
    if (i === start) { i++; continue; }          // a stray ) or >
    const w = s.slice(start, i);
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) { out.push({ t: 'num', v: +w, start, end: i }); continue; }
    out.push({ t: 'op', v: w, start, end: i });
    if (w === 'ID') {                            // inline image data: skip to EI
      let j = i + 1;
      for (;;) {
        const k = s.indexOf('EI', j);
        if (k < 0) { j = n; break; }
        if (WS.includes(s[k - 1]) && (k + 2 >= n || WS.includes(s[k + 2]))) { j = k; break; }
        j = k + 2;
      }
      i = j;
    }
  }
  return out;
}
const mul6 = (m, n) => [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
                        m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5]];
// Where each text command on the page starts and ends, as pdf.js reads the page (exact letter widths). One entry per
// text command in the page's own content, in order; commands inside form XObjects are left out (they are not in it).
async function pageShowRuns(proxy) {
  const O = S.pdfjs.OPS, ol = await proxy.getOperatorList({ annotationMode: S.pdfjs.AnnotationMode.DISABLE });
  const runs = [], stack = [];
  let g = { ctm: [1, 0, 0, 1, 0, 0], size: 0, fm: 0.001, th: 1, tc: 0, tw: 0, tl: 0, rise: 0, tr: 0, dir: 1, vert: false };
  let tm = null, tlm = null, form = 0;
  for (let k = 0; k < ol.fnArray.length; k++) {
    const fn = ol.fnArray[k], a = ol.argsArray[k] || [];
    if (fn === O.paintFormXObjectBegin) { form++; continue; }
    if (fn === O.paintFormXObjectEnd) { form--; continue; }
    if (form) continue;
    const move = (x, y) => { tlm = mul6([1, 0, 0, 1, x, y], tlm || [1, 0, 0, 1, 0, 0]); tm = tlm; };
    switch (fn) {
      case O.save: stack.push({ ...g }); break;
      case O.restore: g = stack.pop() || g; break;
      case O.transform: g.ctm = mul6(a, g.ctm); break;
      case O.beginText: tm = tlm = [1, 0, 0, 1, 0, 0]; break;
      case O.endText: tm = tlm = null; break;
      case O.setFont: {
        let f = null;
        try { f = proxy.commonObjs.get(a[0]); } catch (e) { /* not loaded */ }
        g.fm = f?.fontMatrix?.[0] || 0.001; g.vert = !!f?.vertical || !!f?.isType3Font; g.size = Math.abs(a[1]); g.dir = a[1] < 0 ? -1 : 1;
        break;
      }
      case O.setTextMatrix: { const m = a[0] && a[0].length === 6 ? [...a[0]] : [...a]; tlm = tm = m; break; }
      case O.moveText: move(a[0], a[1]); break;
      case O.setLeadingMoveText: g.tl = -a[1]; move(a[0], a[1]); break;
      case O.nextLine: move(0, -g.tl); break;
      case O.setLeading: g.tl = a[0]; break;
      case O.setHScale: g.th = a[0] / 100; break;
      case O.setCharSpacing: g.tc = a[0]; break;
      case O.setWordSpacing: g.tw = a[0]; break;
      case O.setTextRise: g.rise = a[0]; break;
      case O.setTextRenderingMode: g.tr = a[0]; break;
      case O.showText: {
        if (!tm) { runs.push(null); break; }
        let x = 0, n = 0;
        for (const gl of a[0] || []) {
          if (typeof gl === 'number') { x -= (gl * g.size) / 1000; continue; }
          if (!gl) continue;
          n++; x += gl.width * g.size * g.fm + ((gl.isSpace ? g.tw : 0) + g.tc) * g.dir;
        }
        const trm = mul6(tm, g.ctm), up = g.rise + g.size * 0.3;
        runs.push({ p0: apply6(trm, 0, up), p1: apply6(trm, x * g.th, up), x, size: g.size, n, ok: !g.vert && g.tr < 4 && g.size > 0 });
        tm = mul6([1, 0, 0, 1, x * g.th, 0], tm);
        break;
      }
      default: break;
    }
  }
  return runs;
}
// take the covered original words out of one page; rects in the page's user space; refUse: how many pages use each stream
async function stripEditedText(doc, page, proxy, rects, refUse) {
  const P = PDFLib, ctx = doc.context, refs = contentRefs(page.node);
  if (!refs.length || refs.some((r) => (refUse.get(refKey(r)) || 0) > 1)) return 0;
  const parts = [];
  for (const r of refs) {
    const o = ctx.lookup(r);
    try {
      if (o instanceof P.PDFRawStream) parts.push(P.decodePDFRawStream(o).decode());
      else if (o && o.getUnencodedContents) parts.push(o.getUnencodedContents());
      else return 0;
    } catch (e) { console.warn('content stream', e); return 0; }
  }
  let s = '';
  for (const b of parts) { for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); s += '\n'; }
  // the text commands as written, each with its operands
  const shows = [];
  let args = [];
  for (const tk of pdfTokens(s)) {
    if (tk.t !== 'op') { args.push(tk); continue; }
    if (tk.v === 'Tj' || tk.v === 'TJ' || tk.v === "'" || tk.v === '"') shows.push({ op: tk.v, start: args.length ? args[0].start : tk.start, end: tk.end, nums: args.filter((x) => x.t === 'num').map((x) => x.v) });
    args = [];
  }
  const runs = await pageShowRuns(proxy);
  if (runs.length !== shows.length) return 0;          // read differently from pdf.js: leave the page as it is
  const inside = (q) => rects.findIndex((r) => q[0] >= r[0] - 1 && q[0] <= r[2] + 1 && q[1] >= r[1] - 1 && q[1] <= r[3] + 1);
  const cuts = [];
  shows.forEach((sh, k) => {
    const r = runs[k];
    if (!r || !r.ok || !r.n) return;
    const i0 = inside(r.p0);
    if (i0 < 0 || inside(r.p1) !== i0) return;          // starts or ends outside the cover: keep it (the cover still hides it)
    // the same move, without the letters: a TJ of spacing only, so the text after it stays where it was
    const n = (-r.x * 1000 / r.size).toFixed(3);
    const rep = sh.op === "'" ? `T* [${n}] TJ` : sh.op === '"' ? `${sh.nums[0] ?? 0} Tw ${sh.nums[1] ?? 0} Tc T* [${n}] TJ` : `[${n}] TJ`;
    cuts.push([sh.start, sh.end, rep]);
  });
  if (!cuts.length) return 0;
  let out = '', at = 0;
  for (const [a, b, rep] of cuts) { out += s.slice(at, a) + rep; at = b; }
  out += s.slice(at);
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
  ctx.assign(refs[0], ctx.flateStream(bytes));
  for (const r of refs.slice(1)) ctx.assign(r, ctx.flateStream(new Uint8Array(0)));
  return cuts.length;
}
async function buildPdf({ redacted = false, notes = true } = {}) {
  const P = PDFLib;
  commitNoteText();
  let doc;
  try { doc = await P.PDFDocument.load(await currentBytes(), { updateMetadata: false }); }
  catch (e) {
    if (/encrypt/i.test(e.message)) throw new Error('This PDF is encrypted (password or permission protected). pdFU can view and mark it up, but cannot save it.');
    throw e;
  }
  const font = await doc.embedFont(P.StandardFonts.Helvetica);
  const bold = S.items.some((i) => i.kind === 'marker' || i.kind === 'stamp') ? await doc.embedFont(P.StandardFonts.HelveticaBold) : null;
  const boldChars = new Set(bold ? bold.getCharacterSet() : []);
  const charset = new Set(font.getCharacterSet());
  const redactPages = new Set(redacted ? S.items.filter((i) => i.kind === 'whiteout' || i.kind === 'redact' || i.cover).map((i) => i.page) : []);
  // fonts for edited PDF text: the standard PDF fonts, or the same font from this computer (embedded, only the letters used)
  const fonts = {}, fkOf = new Map();
  for (const it of S.items) {
    if (it.kind !== 'text' || !it.font || !it.text.trim() || redactPages.has(it.page)) continue;
    const f = it.font, key = f.ps ? 'L:' + f.ps : 'S:' + stdFace(f);
    if (key in fonts) { const k = fonts[key] ? key : 'S:' + stdFace(f); fkOf.set(it, k); if (!fonts[k]) fonts[k] = await doc.embedFont(stdFace(f)); continue; }
    fonts[key] = null;
    try {
      if (f.ps) {
        const bytes = await localFontBytes(f.ps);
        if (bytes) { await loadFontkit(); doc.registerFontkit(window.fontkit); fonts[key] = await doc.embedFont(bytes, { subset: true }); }
      } else fonts[key] = await doc.embedFont(stdFace(f));
    } catch (e) { console.warn('font', f.ps, e); }
    const k = fonts[key] ? key : 'S:' + stdFace(f); fkOf.set(it, k);
    if (!fonts[k]) fonts[k] = await doc.embedFont(stdFace(f));
  }
  const stampFonts = {}, stampSets = {};               // bold Times / Courier for stamps that use them
  for (const it of S.items) {
    const face = it.kind === 'stamp' && STAMP_FONTS[it.font]?.[1];
    if (!face || face === 'Helvetica-Bold' || stampFonts[face]) continue;
    if (face === 'Oswald-Bold') { await loadFontkit(); doc.registerFontkit(window.fontkit); stampFonts[face] = await doc.embedFont(await resource('stampfont/oswald-700.woff'), { subset: true }); }
    else stampFonts[face] = await doc.embedFont(face);
    stampSets[face] = new Set(stampFonts[face].getCharacterSet());
  }
  const fontSets = Object.fromEntries(Object.entries(fonts).filter(([, v]) => v).map(([k, v]) => [k, new Set(v.getCharacterSet())]));
  const byPage = new Map();
  for (const it of S.items) {
    if (it.kind === 'text' && !it.text.trim() && !it.cover) continue;
    if (it.kind === 'pen' && !it.points.length) continue;
    if (!byPage.has(it.page)) byPage.set(it.page, []);
    byPage.get(it.page).push(it);
  }
  const layer = {};
  const pages = doc.getPages();
  let refUse = null;
  // header & footer: the pages it shows on, and its font
  const hf = S.hf, hfPages = new Set();
  let hfFont = null, hfSet = null;
  if (hf) {
    for (let i = 0; i < pages.length; i++) {
      const L = !redactPages.has(i) && hfLayout(hf, i, pages.length, S.pages[i].w, S.pages[i].h);
      if (L && (L.texts.length || L.pics.length)) hfPages.add(i);
    }
    if (hfPages.size) { const f = HF_FONTS[hf.font] || HF_FONTS.sans; hfFont = await doc.embedFont(f[hf.bold ? 1 : 0]); hfSet = new Set(hfFont.getCharacterSet()); }
  }
  for (const i of hfPages) if (!byPage.has(i)) byPage.set(i, []);
  // the watermark: the pages it shows on, and its font
  const wm = S.wm, wmPages = new Set();
  let wmFont = null, wmSet = null;
  for (let i = 0; wm && i < pages.length; i++) if (!redactPages.has(i) && wmOn(wm, i, pages.length)) { wmPages.add(i); if (!byPage.has(i)) byPage.set(i, []); }
  if (wmPages.size && wm.kind !== 'image') {
    const face = (STAMP_FONTS[wm.font] || STAMP_FONTS.sans)[1];
    if (face === 'Oswald-Bold') { await loadFontkit(); doc.registerFontkit(window.fontkit); wmFont = await doc.embedFont(await resource('stampfont/oswald-700.woff'), { subset: true }); }
    else wmFont = await doc.embedFont(face);
    wmSet = new Set(wmFont.getCharacterSet());
  }
  const usedImages = {}, embedded = {};
  for (const it of S.items) if (it.img && S.images[it.img] && !redactPages.has(it.page)) usedImages[it.img] = S.images[it.img];
  if (hfPages.size) for (const slot of HF_SLOTS) { const p = hfPic(hf, slot); if (p) usedImages[p.img] = S.images[p.img]; }
  if (wmPages.size && wm.kind === 'image') usedImages[wm.img] = S.images[wm.img];
  for (const [key, url] of Object.entries(usedImages)) embedded[key] = await doc.embedPng(dataUrlBytes(url));
  for (const [pi, list] of byPage) {
    if (redactPages.has(pi) || !pages[pi]) continue;
    const page = pages[pi];
    const edits = list.filter((it) => it.kind === 'text' && it.cover);
    if (edits.length) {                                   // the original words under edited lines leave the file
      if (!refUse) { refUse = new Map(); for (const pg of pages) for (const r of contentRefs(pg.node)) refUse.set(refKey(r), (refUse.get(refKey(r)) || 0) + 1); }
      const inv = invert(S.pages[pi].transform);
      const rects = edits.map(({ cover: c }) => {
        const pts = [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]].map(([x, y]) => apply6(inv, x, y));
        return [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))];
      });
      try { await stripEditedText(doc, page, S.pages[pi].proxy, rects, refUse); } catch (e) { console.warn('edited text', e); }
    }
    const before = contentRefs(page.node).map(refKey);   // taken before pdf-lib adds its q/Q wrapper streams, so those
    page.node.normalize();                                // count as ours and are taken out again on reopening
    let fontName = null, hl = null, boldName = null;
    const imgNames = {};
    const ctx = {
      font, charset, bold, boldChars,
      boldName: () => (boldName ||= page.node.newFontDictionary('QPHelvB', bold.ref)),
      imageName: (key) => (imgNames[key] ||= page.node.newXObject('QPImg', embedded[key].ref)),
      fontName: () => (fontName ||= page.node.newFontDictionary('QPHelv', font.ref)),
      stampFont: (it) => {
        const face = (STAMP_FONTS[it.font] || STAMP_FONTS.sans)[1], f = stampFonts[face];
        if (face === 'Helvetica-Bold' || !f) return [ctx.boldName(), bold, boldChars];
        return [(ctx.fnames['B:' + face] ||= page.node.newFontDictionary('QPSF', f.ref)), f, stampSets[face]];
      },
      inkState: (a) => (ctx.inks[a] ||= page.node.newExtGState('QPInk', doc.context.register(doc.context.obj({ Type: 'ExtGState', ca: a, CA: a, BM: 'Multiply' })))),
      inks: {},
      fontFor: (it) => {                     // [resource name, font, character set] for a text item
        const k = fkOf.get(it);
        if (!k || !fonts[k]) return [ctx.fontName(), font, charset];
        return [(ctx.fnames[k] ||= page.node.newFontDictionary('QPF', fonts[k].ref)), fonts[k], fontSets[k]];
      },
      fnames: {},
      hlState: () => (hl ||= page.node.newExtGState('QPHL', doc.context.register(doc.context.obj({ Type: 'ExtGState', ca: 0.5, CA: 0.5, BM: 'Multiply' })))),
    };
    const ops = [P.pushGraphicsState(), P.concatTransformationMatrix(...invert(S.pages[pi].transform)),
                 P.setLineCap(P.LineCapStyle.Round), P.setLineJoin(P.LineJoinStyle.Round)];
    if (wmPages.has(pi)) ops.push(...wmOps(wm, pi, pages.length, S.pages[pi].w, S.pages[pi].h, { font: wmFont, set: wmSet, imageName: ctx.imageName, ink: ctx.inkState,
                                                 name: () => (ctx.fnames.wm ||= page.node.newFontDictionary('QPWM', wmFont.ref)) }));
    if (hfPages.has(pi)) ops.push(...hfOps(hf, pi, pages.length, S.pages[pi].w, S.pages[pi].h, hfFont, (ctx.fnames.hf ||= page.node.newFontDictionary('QPHF', hfFont.ref)), hfSet, ctx.imageName));
    for (const it of list) ops.push(...itemOps(it, ctx));
    ops.push(P.popGraphicsState());
    page.pushOperators(...ops);
    layer[pi] = contentRefs(page.node).map(refKey).filter((k) => !before.includes(k));
  }
  if (!redacted) {
    const info = doc.getInfoDict();
    const keys = Object.keys(usedImages);
    if ((S.items.some((it) => it.kind !== 'note') || S.hf || S.wm) && keys.length) {
      const dict = doc.context.obj({});
      for (const k of keys) dict.set(P.PDFName.of(k), doc.context.register(doc.context.stream(dataUrlBytes(usedImages[k]), { Type: 'QuickPDFImage' })));
      doc.catalog.set(P.PDFName.of(META_KEY + 'Images'), doc.context.register(dict));   // not in Info: viewers list Info entries
    }
    // comments are real PDF annotations, read back from the page on reopening: not part of our own list
    const mine = S.items.filter((it) => it.kind !== 'note');
    if (mine.length || S.hf || S.wm) info.set(P.PDFName.of(META_KEY), P.PDFHexString.fromText(JSON.stringify({ v: 1, layer, items: mine, ...(S.hf ? { hf: S.hf } : {}), ...(S.wm ? { wm: S.wm } : {}) })));
    if (notes) addNoteAnnots(doc, pages);
    if (S.bmTouched) writeOutline(doc, S.bm);
    return doc.save({ useObjectStreams: false });
  }
  // Redacted copy: build a brand-new document so nothing from the covered areas survives anywhere in the file.
  const out = await P.PDFDocument.create();
  const keep = [];
  for (let i = 0; i < pages.length; i++) if (!redactPages.has(i)) keep.push(i);
  const copied = await out.copyPages(doc, keep);
  let k = 0;
  for (let i = 0; i < pages.length; i++) {
    if (!redactPages.has(i)) { out.addPage(copied[k++]); continue; }
    busy(true, `Redacting page ${i + 1}…`);
    const png = await rasterPage(i);
    const img = await out.embedPng(png);
    const pg = S.pages[i];
    out.addPage([pg.w, pg.h]).drawImage(img, { x: 0, y: 0, width: pg.w, height: pg.h });
  }
  return out.save();
}

async function rasterPage(i) {        // page + its annotations as one flat image (~216 dpi)
  const pg = S.pages[i], scale = 3;
  const vp = pg.proxy.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
  const g = c.getContext('2d');
  await pg.proxy.render({ canvasContext: g, viewport: vp, annotationMode: AM() }).promise;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${c.width}" height="${c.height}" viewBox="0 0 ${pg.w} ${pg.h}">` +
              wmSvg(S.wm, i, S.pages.length, pg.w, pg.h, true) + hfSvg(S.hf, i, S.pages.length, pg.w, pg.h, true) + S.items.filter((it) => it.page === i).map((it) => it.kind === 'highlight' || it.kind === 'note' ? '' : itemSvg(it, 1, true)).join('') + '</svg>';
  const hls = S.items.filter((it) => it.page === i && it.kind === 'highlight');
  if (hls.length) {
    g.save(); g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.5;
    for (const h of hls) { g.fillStyle = h.color; g.fillRect(h.x * scale, h.y * scale, h.w * scale, h.h * scale); }
    g.restore();
  }
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  await img.decode();
  g.drawImage(img, 0, 0);
  URL.revokeObjectURL(img.src);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/* ============================== saving / printing ============================== */
async function save() {
  if (!S.pdf) return;
  if (!S.fileHandle) return saveAs();
  if (S.editor) commitEditor();
  if (S.signed && !S.signedOk) {
    const c = await askSigned();
    if (c === 'cancel') return;
    if (c === 'copy') return saveAs();
    S.signedOk = true;                        // asked once for this file
  }
  if (!(await lockAllows('save'))) return;
  // Permissions first (Edge only allows asking right after a key press or click), then build the file.
  let target = null;
  try { target = await folderHandleFor(S.fileHandle); } catch (e) { console.warn(e); }
  if (!target && (await S.fileHandle.queryPermission?.({ mode: 'readwrite' })) !== 'granted') {
    if (!S.folderTipShown && window.showDirectoryPicker && !(await loadFolders()).length) {
      S.folderTipShown = true;
      const choice = await openFoldersDialog(true);
      if (choice === 'cancel') return;
      try { target = await folderHandleFor(S.fileHandle); } catch (e) { console.warn(e); }
      if (choice === 'added' && !target) status(`"${S.fileHandle.name}" is not inside the folder you chose, so Edge asks for this file.`, 8000);
    }
    if (!target && (await S.fileHandle.requestPermission?.({ mode: 'readwrite' })) !== 'granted') {
      status('Not saved: Edge was not allowed to change the file.', 6000);
      return;
    }
  }
  const handle = target || S.fileHandle;
  await writeOut(async () => {
    const bytes = await protect(await buildPdf());
    await writeFile(handle, bytes);
    return S.fileHandle.name;
  });
}

/* ---------- Password-protected PDFs ---------- */
// qpdf (compiled to WebAssembly) takes the encryption off when a PDF opens, so everything else works on a
// plain copy, and puts it back when it is saved: the same open password, the author's limits kept.
// Passwords stay in memory only. S.lock: { user: open password or '', owner: permissions password if known,
// perms: the author's limits (null: none), plain: the bytes as opened, orig: the encrypted file }
let qpdfLoad = null;
function loadQpdf() {
  return (qpdfLoad ||= (async () => {
    const url = await blobUrl('qpdf.js', 'text/javascript');
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = url; s.onload = ok; s.onerror = () => fail(new Error('qpdf failed to load'));
      document.head.appendChild(s);
    });
    const factory = window.Module;
    window.Module = undefined;
    // qpdf only knows how to fetch its .wasm file, and this page fetches nothing: hand it the embedded copy
    const wasm = await resource('qpdf.wasm'), wasmUrl = 'quickpdf-embedded:qpdf.wasm', realFetch = window.fetch.bind(window);
    window.fetch = (u, o) => (u === wasmUrl ? Promise.resolve(new Response(wasm, { headers: { 'Content-Type': 'application/wasm' } })) : realFetch(u, o));
    return { factory, wasmUrl };
  })());
}
async function qpdf(args, input, more = {}) {    // runs qpdf once: { code, out, bytes } (0 fine, 2 error, 3 warnings)
  const { factory, wasmUrl } = await loadQpdf();
  let out = '', q, code;
  const keep = [console.log, console.warn, console.error];        // qpdf writes its messages to the console it finds when it starts
  console.log = console.warn = console.error = (...a) => { out += a.join(' ') + '\n'; };
  try {
    q = await factory({ noInitialRun: true, print: (s) => (out += s + '\n'), printErr: (s) => (out += s + '\n'), locateFile: () => wasmUrl });
    q.FS.writeFile('/in.pdf', input);
    for (const [name, b] of Object.entries(more)) q.FS.writeFile('/' + name, b);
    code = q.callMain(args);
  } catch (e) { code = typeof e?.status === 'number' ? e.status : 2; if (typeof e?.status !== 'number') out += String(e); }
  finally { [console.log, console.warn, console.error] = keep; }
  let bytes = null;
  if (code === 0 || code === 3) { try { bytes = q.FS.readFile('/out.pdf'); } catch (e) { /* no output asked for */ } }
  return { code, out, bytes };
}
function looksEncrypted(b) {                     // the trailer names /Encrypt: near the end, or the start (fast web view)
  const find = (from, to) => {
    for (let i = from; i < to - 8; i++) if (b[i] === 0x2f && b[i + 1] === 0x45 && b[i + 2] === 0x6e && b[i + 3] === 0x63 && b[i + 4] === 0x72 && b[i + 5] === 0x79 && b[i + 6] === 0x70 && b[i + 7] === 0x74) return true;
    return false;
  };
  const n = b.length, M = 2 << 20;
  return n <= 2 * M ? find(0, n) : find(0, M) || find(n - M, n);
}
function parseLock(out, pw, needed) {
  const yes = (k) => new RegExp('^' + k + ': allowed', 'mi').test(out);
  const isOwner = /supplied password is owner password/i.test(out), userShown = (out.match(/^User password = (.*)$/m) || [])[1];
  const perms = { print: yes('print high resolution') ? 'full' : yes('print low resolution') ? 'low' : 'none',
                  all: yes('modify anything'), annotate: yes('modify annotations'), forms: yes('modify forms'),
                  assembly: yes('modify document assembly'), extract: yes('extract for any purpose') };
  const free = perms.print === 'full' && perms.all && perms.extract;
  return { user: needed ? (userShown || pw) : '', owner: isOwner ? pw : null, perms: free ? null : perms };
}
// passwords that worked in this window, newest first: tried before asking again (switching back to a file,
// a batch of statements that share one password). Kept in memory only, gone when the window closes.
const KNOWN_PW = [];
function rememberPw(pw) {
  if (!pw) return;
  const i = KNOWN_PW.indexOf(pw);
  if (i >= 0) KNOWN_PW.splice(i, 1);
  KNOWN_PW.unshift(pw); KNOWN_PW.length = Math.min(KNOWN_PW.length, 12);
}
// a plain copy of an encrypted PDF, asking for its password if it needs one; null if the person gives up
async function unlockPdf(bytes, name) {
  let pw = '', needed = false, err = '';
  let r = await qpdf(['--decrypt', '/in.pdf', '/out.pdf'], bytes);
  for (const k of KNOWN_PW) {
    if (r.bytes || !/password/i.test(r.out)) break;
    needed = true; pw = k;
    r = await qpdf([`--password=${k}`, '--decrypt', '/in.pdf', '/out.pdf'], bytes);
  }
  while (!r.bytes && /password/i.test(r.out)) {
    needed = true;
    busy(false);
    pw = await askPassword({ title: '🔒 This PDF needs a password', text: `Type the password to open <b>${esc(name)}</b>.`, ok: 'Open', err });
    if (pw === null) return null;
    busy(true, 'Opening…');
    r = await qpdf([`--password=${pw}`, '--decrypt', '/in.pdf', '/out.pdf'], bytes);
    err = 'That password isn\'t right. Try again (capital letters count).';
  }
  if (!r.bytes) throw new Error('This PDF is protected and could not be unlocked' + (r.out.trim() ? ` (${r.out.trim().split('\n').pop()})` : '.'));
  rememberPw(pw);
  const info = await qpdf(['--show-encryption', ...(pw ? [`--password=${pw}`] : []), '/in.pdf'], bytes);
  const lock = parseLock(info.out, pw, needed);
  if (lock.perms && !lock.owner) for (const k of KNOWN_PW.filter((x) => x !== pw)) {      // a permissions password given before
    if (/supplied password is owner password/i.test((await qpdf(['--show-encryption', `--password=${k}`, '/in.pdf'], bytes)).out)) { lock.owner = k; break; }
  }
  return { bytes: r.bytes, lock: lock.user || lock.perms ? { ...lock, orig: bytes } : null };
}
function askPassword({ title, text, ok = 'OK', err = '' }) {       // the typed password, or null
  const d = $('#dlg-pass'), inp = $('#pass-input');
  $('#pass-title').textContent = title; $('#pass-text').innerHTML = text; $('#pass-ok').textContent = ok;
  $('#pass-err').textContent = err; inp.value = ''; inp.type = 'password'; $('#pass-show').checked = false;
  return new Promise((res) => {
    const done = (v) => { d.onclose = null; d.close(); res(v); };
    $('#pass-ok').onclick = () => done(inp.value);
    $('#pass-cancel').onclick = () => done(null);
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); done(inp.value); } };
    d.onclose = () => { if (!d.open) res(null); };   // Esc; not the late close event of the last prompt (it can come after this one opens)
    d.showModal();
    inp.focus();
  });
}
$('#pass-show').onchange = (e) => { $('#pass-input').type = e.target.checked ? 'text' : 'password'; $('#pass-input').focus(); };
async function isOwnerPassword(pw) {
  if (!S.lock?.orig || !pw) return false;
  const r = await qpdf(['--show-encryption', `--password=${pw}`, '/in.pdf'], S.lock.orig);
  return /supplied password is owner password/i.test(r.out);
}
async function askOwner(why) {                   // the permissions password, checked; true once known
  let err = '';
  for (;;) {
    const pw = await askPassword({ title: '🔒 Limited by the author', ok: 'Unlock', err,
      text: `The author of <b>${esc(S.fileName || 'this PDF')}</b> doesn't allow ${why}. If you have its <b>permissions password</b> (also called the owner password), type it to go ahead.` });
    if (pw === null) return false;
    busy(true, 'Checking…');
    const okPw = await isOwnerPassword(pw).finally(() => busy(false));
    if (okPw) { S.lock.owner = pw; rememberPw(pw); showLock(); return true; }
    err = 'That isn\'t the permissions password.';
  }
}
function changeKind() {                          // what saving would change, for the author's limits
  if (S.items.some((i) => i.kind !== 'note') || S.hf || S.wm || S.baseBytes !== S.lock?.plain || FORM.on) return 'other';
  if (S.items.length) return 'annotate';
  if (Object.keys(S.formVals || {}).length) return 'forms';
  return 'none';
}
async function lockAllows(what) {               // 'save' or 'print'
  const L = S.lock;
  if (!L?.perms || L.owner) return true;
  if (what === 'print') return L.perms.print !== 'none' || askOwner('printing');
  const k = changeKind(), p = L.perms;
  if (p.all || k === 'none' || (k === 'annotate' && p.annotate) || (k === 'forms' && (p.forms || p.annotate))) return true;
  return askOwner(k === 'forms' ? 'filling in its form' : k === 'annotate' ? 'adding comments' : 'changes to it');
}
const randomPassword = () => bytesToBase64(crypto.getRandomValues(new Uint8Array(24)));
async function protect(bytes, L = S.lock) {      // the saved file, encrypted again as it was (AES-256)
  if (!L || (!L.user && !L.perms)) return bytes;
  if (L.perms && !L.owner && L.orig) {           // limits we can't change: the file keeps the author's own encryption, and so their permissions password
    const r = await qpdf([`--copy-encryption=/orig.pdf`, `--encryption-file-password=${L.user || ''}`, '/in.pdf', '/out.pdf'], bytes, { 'orig.pdf': L.orig });
    if (r.bytes) return r.bytes;
    console.warn('copy encryption', r.out);
  }
  const p = L.perms || { print: 'full', all: true, annotate: true, forms: true, assembly: true, extract: true };
  const modify = p.all ? 'all' : p.annotate ? 'annotate' : p.forms ? 'form' : p.assembly ? 'assembly' : 'none';
  const owner = L.owner || (L.perms ? randomPassword() : L.user);
  const r = await qpdf(['--encrypt', L.user || '', owner, '256', `--print=${p.print}`, `--modify=${modify}`, `--extract=${p.extract ? 'y' : 'n'}`,
                        '--', '/in.pdf', '/out.pdf'], bytes);
  if (!r.bytes) throw new Error('Could not protect the saved file' + (r.out.trim() ? ` (${r.out.trim().split('\n').pop()})` : ''));
  return r.bytes;
}
function permsText(p) {
  return [['Printing', { full: 'allowed', low: 'low quality only', none: 'not allowed' }[p.print]],
          ['Changes', p.all ? 'allowed' : p.annotate ? 'comments and form filling only' : p.forms ? 'form filling only' : p.assembly ? 'arranging pages only' : 'not allowed'],
          ['Copying text', p.extract ? 'allowed' : 'not allowed']];
}
function showLock() {
  const b = $('#lock-badge'), L = S.lock;
  b.classList.toggle('on', !!S.pdf);
  b.classList.toggle('locked', !!(L?.user || L?.perms));
  b.textContent = L?.user ? '🔒 Password' : L?.perms ? '🔒 Limited' : '🔓';
  b.title = L?.user ? 'Opens with a password. Click to change or remove it'
          : L?.perms ? 'The author has limited what can be done with this PDF. Click for details'
          : 'No password. Click to add one';
}
// the Password & permissions window (click the lock in the bottom bar)
async function openProtect() {
  if (!S.pdf) return;
  const d = $('#dlg-protect'), L = S.lock || { user: '', owner: null, perms: null, plain: S.baseBytes, orig: null };
  const locked = () => !!(L.perms && !L.owner);       // changing the open password needs the permissions password
  const setLimits = () => {                          // the limits as they are now (or a starting point for new ones)
    const p = L.perms, hasForm = S.fieldById?.size > 0;
    $('#pr-limit').checked = !!p;
    $('#pr-change').value = !p ? (hasForm ? 'forms' : 'none') : p.all ? 'all' : p.annotate ? 'annotate' : p.forms ? 'forms' : p.assembly ? 'assembly' : 'none';
    $('#pr-change option[value=assembly]').hidden = $('#pr-change').value !== 'assembly';
    $('#pr-print').value = p?.print || 'full';
    $('#pr-copy').checked = p ? !!p.extract : true;
    $('#pr-opw').value = $('#pr-opw2').value = '';
  };
  const draw = () => {
    const on = $('#pr-on').checked;
    $('#pr-on').disabled = locked();
    $('#pr-fields').classList.toggle('off', !on || locked());
    for (const el of ['#pr-pw', '#pr-pw2']) $(el).disabled = !on || locked();
    $('#pr-keep').textContent = L.user ? 'Leave these empty to keep the current password.' : '';
    let h = '';
    if (locked()) {
      h = `<div class="pr-limits"><b>Limits set by the author</b><ul>${permsText(L.perms).map(([k, v]) => `<li>${k}: ${v}</li>`).join('')}</ul>
           <p class="pr-hint">pdFU keeps these limits. To change them or the password, unlock with the permissions password.</p>
           <button id="pr-owner">Enter permissions password…</button></div>`;
    }
    $('#pr-limits').innerHTML = h;
    $('#pr-lim').hidden = locked();
    $('#pr-lim-fields').classList.toggle('off', !$('#pr-limit').checked);
    $('#pr-okeep').textContent = (L.perms && L.owner ? 'Leave these empty to keep the current permissions password. ' : '')
      + 'It is what lifts the limits, and isn\'t needed to open the file. Adobe, Edge and most PDF apps follow these limits; a few apps ignore them.';
    $('#pr-owner')?.addEventListener('click', async () => {
      const oc = d.onclose; d.onclose = null; d.close();          // step out for the password, then come back
      if (await askOwner('changing its password or limits')) { L.owner = S.lock.owner; setLimits(); }
      d.showModal(); d.onclose = oc; draw();
    });
  };
  $('#pr-on').checked = !!L.user; $('#pr-pw').value = $('#pr-pw2').value = ''; $('#pr-err').textContent = '';
  $('#pr-on').onchange = draw;
  $('#pr-limit').onchange = draw;
  setLimits();
  draw();
  const res = await new Promise((ok) => {
    $('#pr-ok').onclick = () => {
      const on = $('#pr-on').checked, a = $('#pr-pw').value, b = $('#pr-pw2').value;
      if (on && !locked()) {
        if (!a && !L.user) { $('#pr-err').textContent = 'Type a password.'; return; }
        if (a !== b) { $('#pr-err').textContent = 'The two passwords are different.'; return; }
      }
      const user = locked() ? L.user : on ? a || L.user : '';
      let perms = locked() ? L.perms : null, owner = L.owner;
      if (!locked() && $('#pr-limit').checked) {
        const o1 = $('#pr-opw').value, o2 = $('#pr-opw2').value, ch = $('#pr-change').value;
        if (!o1 && !L.owner) { $('#pr-err').textContent = 'Type a permissions password: it is what lifts the limits.'; $('#pr-opw').focus(); return; }
        if (o1 !== o2) { $('#pr-err').textContent = 'The two permissions passwords are different.'; return; }
        owner = o1 || L.owner;
        if (user && owner === user) { $('#pr-err').textContent = 'Use a different permissions password from the open password, or anyone who can open the file could lift the limits.'; return; }
        perms = { print: $('#pr-print').value, all: ch === 'all', annotate: ch === 'annotate', forms: ch === 'forms' || ch === 'annotate',
                  assembly: ch === 'assembly' || ch === 'all', extract: $('#pr-copy').checked };
      }
      d.onclose = null; d.close();
      ok({ user, perms, owner });
    };
    $('#pr-cancel').onclick = () => { d.onclose = null; d.close(); ok(null); };
    d.onclose = () => { if (!d.open) ok(null); };
    d.showModal();
    ($('#pr-on').checked && !locked() ? $('#pr-pw') : $('#pr-ok')).focus();
  });
  if (!res || (res.user === L.user && JSON.stringify(res.perms) === JSON.stringify(L.perms) && res.owner === L.owner)) return;
  const limitsNew = JSON.stringify(res.perms) !== JSON.stringify(L.perms);
  S.lock = res.user || res.perms ? { ...L, user: res.user, perms: res.perms, owner: res.perms ? res.owner : null }
                                 : (L.orig ? { ...L, user: '', perms: null, owner: null } : null);
  DRAFT.bytes = null;                              // the recovery copy is written again, protected the new way
  S.dirty = true; updateTitle(); showLock();
  const what = res.user ? (L.user && res.user !== L.user ? 'The new password' : 'The password') : 'No password';
  status(`${what}${res.perms ? ' and the limits' : ', with no limits,'} will be used when you save (Ctrl+S).`, 8000);
  toast(limitsNew && !(res.user !== L.user) ? (res.perms ? '🔒 Limits set' : '🔓 Limits removed') : res.user ? '🔒 Password set' : '🔓 Password removed', 'save to apply it to the file', 4000);
}
$('#lock-badge').onclick = openProtect;
$('#lock-badge').onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openProtect(); } };
// recovery copies of a protected PDF are kept encrypted too: the changes with a key made from its password
async function sealKey(pw, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(obj, pw) {
  const L = S.lock;
  if (!L.seal || L.seal.pw !== pw) { const salt = crypto.getRandomValues(new Uint8Array(16)); L.seal = { pw, salt, key: await sealKey(pw, salt) }; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, L.seal.key, new TextEncoder().encode(JSON.stringify(obj))));
  return { salt: L.seal.salt, iv, data };
}
async function unseal(s, pw) {
  const key = await sealKey(pw, s.salt);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: s.iv }, key, s.data)));
}

/* ---------- Digitally signed PDFs ---------- */
// Any change saved over a PDF with a digital signature (a certificate, not a drawn signature) makes that
// signature show as invalid, because the file is no longer byte for byte what was signed. Say so when it
// opens, and ask before Save overwrites it (once per file); Save as a copy leaves the signed original alone.
async function checkSigned() {
  const pdf = S.pdf;
  let sigs = null;
  try { sigs = await pdf.getSignatures?.(); } catch (e) { /* not readable: treat as unsigned */ }
  if (pdf !== S.pdf) return;
  S.signed = sigs?.length ? sigs : null;
  S.signedOk = false;
  showSigned();
  if (S.signed) toast('🔏 This PDF is digitally signed', `${signedWho()} · saving changes over it makes the signature invalid`, 7000, true);
}
function signedWho() {
  const names = [...new Set((S.signed || []).map((g) => g.signerName || g.fieldName).filter(Boolean))];
  const n = S.signed?.length || 0;
  return names.length ? 'Signed by ' + names.join(', ') : `${n} digital signature${n === 1 ? '' : 's'}`;
}
function showSigned() {
  const b = $('#signed-badge');
  b.classList.toggle('on', !!(S.signed && S.pdf));
  b.title = S.signed ? signedWho() + '. Saving changes over this file makes the signature show as invalid: use Save as for a copy.' : '';
}
function askSigned() {                       // 'copy', 'over' or 'cancel'
  const d = $('#dlg-signed');
  $('#signed-who').textContent = signedWho() + (S.signed?.[0]?.reason ? ` (${S.signed[0].reason})` : '');
  return new Promise((ok) => {
    const done = (v) => { d.onclose = null; d.close(); ok(v); };
    $('#signed-copy').onclick = () => done('copy');
    $('#signed-over').onclick = () => done('over');
    $('#signed-cancel').onclick = () => done('cancel');
    d.onclose = () => { if (!d.open) ok('cancel'); };
    d.showModal();
    $('#signed-copy').focus();
  });
}

/* ---------- Quick saving: folders the user allowed once, so files in them save without asking ---------- */
const IDB_NAME = 'quickpdf', IDB_STORE = 'folders';
function idb() {
  return new Promise((ok, fail) => {
    const r = indexedDB.open(IDB_NAME, 2);
    r.onupgradeneeded = () => { for (const st of [IDB_STORE, 'drafts', 'draftbytes']) if (!r.result.objectStoreNames.contains(st)) r.result.createObjectStore(st); };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}
async function idbDo(mode, fn) {
  const db = await idb();
  try {
    return await new Promise((ok, fail) => {
      const tx = db.transaction(IDB_STORE, mode), req = fn(tx.objectStore(IDB_STORE));
      tx.oncomplete = () => ok(req?.result); tx.onerror = () => fail(tx.error);
    });
  } finally { db.close(); }
}
let foldersCache = null;
async function loadFolders() {
  if (foldersCache) return foldersCache;
  try { foldersCache = (await idbDo('readonly', (s) => s.getAll())) || []; } catch (e) { foldersCache = []; }
  return foldersCache;
}
async function saveFolders(list) {
  foldersCache = list;
  await idbDo('readwrite', (s) => { s.clear(); list.forEach((h, i) => s.put(h, i)); });
}
async function addFolder(h) {
  const list = await loadFolders();
  for (const f of list) if (await f.isSameEntry(h)) return;
  await saveFolders([...list, h]);
}
// A writable handle for `file` through one of the allowed folders, or null when no folder holds it.
async function folderHandleFor(file) {
  for (const dir of await loadFolders()) {
    let path = null;
    try { path = await dir.resolve(file); } catch (e) { path = null; }
    if (!path || !path.length) continue;
    let perm = await dir.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') perm = await dir.requestPermission({ mode: 'readwrite' });   // at most once per session
    if (perm !== 'granted') continue;
    let d = dir;
    for (const part of path.slice(0, -1)) d = await d.getDirectoryHandle(part);
    return d.getFileHandle(path[path.length - 1]);
  }
  return null;
}
async function renderFolderList() {
  const list = await loadFolders(), ul = $('#folder-list');
  ul.innerHTML = list.length ? '' : '<li class="empty">No folders yet.</li>';
  list.forEach((h, i) => {
    const li = document.createElement('li');
    li.innerHTML = `<span>📁 ${esc(h.name)}</span><button data-i="${i}">Remove</button>`;
    ul.appendChild(li);
  });
}
$('#folder-list').onclick = async (e) => {
  const b = e.target.closest('button[data-i]');
  if (!b) return;
  const list = [...(await loadFolders())];
  list.splice(+b.dataset.i, 1);
  await saveFolders(list); renderFolderList();
};
let foldersResolve = null;
function openFoldersDialog(fromSave = false) {
  renderFolderList();
  $('#dlg-folders').classList.toggle('from-save', fromSave);
  $('#dlg-folders').showModal();
  return new Promise((ok) => { foldersResolve = ok; });
}
function closeFolders(choice) {
  const r = foldersResolve; foldersResolve = null;
  $('#dlg-folders').close();
  if (r) r(choice);
}
$('#folders-add').onclick = async () => {
  if (!window.showDirectoryPicker) { alert('This browser cannot do quick saving. Please use Microsoft Edge or Google Chrome.'); return; }
  let h;
  try { h = await window.showDirectoryPicker({ id: 'quickpdf-folder', mode: 'readwrite' }); }
  catch (e) { if (e.name !== 'AbortError') alert('That folder could not be used:\n' + e.message); return; }
  await addFolder(h);
  await renderFolderList();
  toast('✓ Quick saving is on', `for "${h.name}"`);
  if ($('#dlg-folders').classList.contains('from-save')) closeFolders('added');
};
$('#folders-once').onclick = () => closeFolders('once');
$('#folders-close').onclick = () => closeFolders($('#dlg-folders').classList.contains('from-save') ? 'cancel' : 'close');
$('#dlg-folders').addEventListener('cancel', () => setTimeout(() => closeFolders('cancel'), 0));
/* ---------- Recovery: unsaved work survives Edge closing, a crash or a restart ---------- */
// While a file has unsaved changes, a copy of the work (the clean PDF, the markups, form answers, header &
// footer) is kept in this browser's storage, a moment after each change. Saving or discarding removes it.
// At the next start, copies left behind by a window that is no longer open are offered back.
const DRAFT_STORE = 'drafts', DRAFT_BYTES = 'draftbytes', DRAFT_DAYS = 30;
const SESSION = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
try { navigator.locks?.request('quickpdf-' + SESSION, () => new Promise(() => {})); } catch (e) { /* older browser */ }
const DRAFT = { timer: 0, bytes: null, written: false, busy: false, again: false, warned: false };
async function idbTx(stores, mode, fn) {
  const db = await idb();
  try {
    return await new Promise((ok, fail) => {
      const tx = db.transaction(stores, mode), out = {};
      fn(tx, out);
      tx.oncomplete = () => ok(out); tx.onerror = () => fail(tx.error); tx.onabort = () => fail(tx.error);
    });
  } finally { db.close(); }
}
function scheduleDraft() {
  clearTimeout(DRAFT.timer);
  if (S.dirty && S.pdf) DRAFT.timer = setTimeout(writeDraft, 1200);
  else if (DRAFT.written || DRAFT.busy) dropDraft();     // saved or thrown away: at once, the window may close next
}
// Closing with unsaved changes: Edge asks "Leave site?". Clicking Leave takes a person a moment, while a crash or
// a restart never asks, so a close that comes a moment after the question was answered with Leave: the copy goes
// (unless Settings says keep it). The note in localStorage is written at once, so it holds even if the window
// is gone before the copy is deleted.
const KEEP_ON_LEAVE_KEY = 'quickpdf.keepOnLeave.v1', LEFT_PREFIX = 'quickpdf.left.';
let leaveAsked = 0;
for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => { leaveAsked = 0; }, true);   // chose Stay and carried on
window.addEventListener('pagehide', () => {
  const since = Date.now() - leaveAsked;
  if (S.dirty && leaveAsked && since > 300 && since < 120000 && !loadJson(KEEP_ON_LEAVE_KEY, false)) {
    try { localStorage.setItem(LEFT_PREFIX + SESSION, '1'); } catch (e) { /* storage full */ }
    dropDraft();
  } else if (!S.dirty && (DRAFT.written || DRAFT.busy)) dropDraft();
});
async function writeDraft() {
  if (DRAFT.busy) { DRAFT.again = true; return; }
  if (!S.dirty || !S.pdf || !S.baseBytes) return;
  DRAFT.busy = true;
  try {
    let meta = { session: SESSION, name: S.fileName || 'document.pdf', time: Date.now(), items: JSON.stringify(S.items),
                 images: { ...S.images }, hf: S.hf ? JSON.stringify(S.hf) : null, wm: S.wm ? JSON.stringify(S.wm) : null, form: { ...S.formVals },
                 handle: S.fileHandle || null, page: currentPage(), pages: S.pages.length, formMode: FORM.on ? { orig: FORM.orig, tabSig: FORM.tabSig } : null,
                 bm: S.bmTouched ? JSON.stringify(S.bm) : null };
    const plain = S.baseBytes;
    let bytes = DRAFT.bytes !== plain ? plain : null;
    if (S.lock?.user) {                         // password-protected: the file and the changes are kept encrypted
      const { session, name, time, handle, page, pages, ...rest } = meta;
      meta = { session, name, time, handle, page, pages, sealed: await seal(rest, S.lock.user) };
      if (bytes) bytes = await protect(bytes, { ...S.lock, perms: null, owner: null });
    }
    const put = (m) => idbTx([DRAFT_STORE, DRAFT_BYTES], 'readwrite', (tx) => {
      tx.objectStore(DRAFT_STORE).put(m, SESSION);
      if (bytes) tx.objectStore(DRAFT_BYTES).put(bytes, SESSION);
    });
    try { await put(meta); } catch (e) { if (!meta.handle) throw e; meta.handle = null; await put(meta); }   // a file link that can't be kept
    if (bytes) DRAFT.bytes = plain;
    DRAFT.written = true;
    if (!S.dirty) await dropDraft();               // saved while this copy was being written
  } catch (e) {
    console.warn('recovery copy', e);
    if (!DRAFT.warned) { DRAFT.warned = true; status('Could not keep a recovery copy of your changes (browser storage full?). Save often.', 8000); }
  } finally {
    DRAFT.busy = false;
    if (DRAFT.again) { DRAFT.again = false; scheduleDraft(); }
  }
}
async function dropDraft(session = SESSION) {
  try {
    await idbTx([DRAFT_STORE, DRAFT_BYTES], 'readwrite', (tx) => { tx.objectStore(DRAFT_STORE).delete(session); tx.objectStore(DRAFT_BYTES).delete(session); });
  } catch (e) { console.warn(e); }
  if (session === SESSION) { DRAFT.written = false; DRAFT.bytes = null; }
}
async function leftDrafts() {               // copies from windows that are no longer open, newest first
  let metas = [];
  try { metas = (await idbTx([DRAFT_STORE], 'readonly', (tx, out) => { const r = tx.objectStore(DRAFT_STORE).getAll(); r.onsuccess = () => (out.v = r.result); })).v || []; }
  catch (e) { return []; }
  let held = null;
  try { const q = await navigator.locks?.query(); if (q) held = new Set(q.held.map((l) => l.name)); } catch (e) { /* ignore */ }
  const out = [];
  for (const m of metas) {
    if (!m || m.session === SESSION || held?.has('quickpdf-' + m.session)) continue;
    if (localStorage.getItem(LEFT_PREFIX + m.session)) { dropDraft(m.session); localStorage.removeItem(LEFT_PREFIX + m.session); continue; }   // closed with Leave
    if (Date.now() - m.time > DRAFT_DAYS * 864e5) { dropDraft(m.session); continue; }
    out.push(m);
  }
  return out.sort((a, b) => b.time - a.time);
}
function whenText(t) {
  const d = new Date(t), now = new Date(), time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  return days === 0 ? `today at ${time}` : days === 1 ? `yesterday at ${time}` : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })} at ${time}`;
}
async function offerRecovery() {
  const list = await leftDrafts();
  const dlg = $('#dlg-recover');
  if (!list.length) { if (dlg.open) dlg.close(); return; }
  $('#rec-list').innerHTML = list.map((m) => {
    const its = (() => { try { return JSON.parse(m.items || '[]'); } catch (e) { return []; } })(), f = Object.keys(m.form || {}).length;
    const c = its.filter((i) => i.kind === 'note').length, n = its.length - c;
    const what = [n ? `${n} markup${n === 1 ? '' : 's'}` : '', c ? `${c} comment${c === 1 ? '' : 's'}` : '', f ? 'form answers' : '',
                  m.hf ? 'header & footer' : '', m.wm ? 'watermark' : ''].filter(Boolean).join(', ') || (m.sealed ? 'changes (needs its password)' : 'page changes');
    return `<div class="rec-item"><div class="rec-txt"><b>${esc(m.name)}</b><span>Changed ${esc(whenText(m.time))} · ${esc(what)}</span></div>` +
           `<button class="primary" data-rec="${esc(m.session)}">Recover</button><button data-drop="${esc(m.session)}">Discard</button></div>`;
  }).join('');
  if (!dlg.open) dlg.showModal();
}
async function recoverDraft(session) {
  let meta, bytes;
  try {
    const r = await idbTx([DRAFT_STORE, DRAFT_BYTES], 'readonly', (tx, out) => {
      const a = tx.objectStore(DRAFT_STORE).get(session), b = tx.objectStore(DRAFT_BYTES).get(session);
      a.onsuccess = () => (out.meta = a.result); b.onsuccess = () => (out.bytes = b.result);
    });
    meta = r.meta; bytes = r.bytes;
  } catch (e) { alert('Could not read the recovered work:\n' + e.message); return; }
  if (!meta || !bytes) { alert('That recovered work is no longer there.'); await dropDraft(session); offerRecovery(); return; }
  if (S.dirty && !confirm('You have unsaved changes in the open file. Open the recovered file instead?')) return;
  $('#dlg-recover').close();
  S.dirty = false;
  const tok = S.docToken;
  await openFiles([{ file: new File([bytes], meta.name, { type: 'application/pdf' }), name: meta.name }]);
  if (!S.pdf || S.docToken === tok || S.fileName !== meta.name) return;
  if (meta.sealed) {                              // a protected PDF: its changes open with the same password
    let rest = null;
    for (const pw of [S.lock?.user, S.lock?.owner].filter(Boolean)) { try { rest = await unseal(meta.sealed, pw); break; } catch (e) { /* next */ } }
    if (!rest) { alert('The file opened, but its unsaved changes are locked with the password to open it. Open it with that password (not the permissions password) to get them back.'); return; }
    Object.assign(meta, rest);
  }
  Object.assign(S.images, meta.images || {});
  S.items = JSON.parse(meta.items || '[]');
  S.hf = meta.hf ? JSON.parse(meta.hf) : null;
  S.wm = meta.wm ? JSON.parse(meta.wm) : null;
  if (meta.bm) { S.bm = JSON.parse(meta.bm); S.bmTouched = true; bmUid = Math.max(bmUid, ...[...bmWalk()].map(([b]) => b.id)); renderBookmarks(); }
  S.nextId = S.items.reduce((m, it) => Math.max(m, it.id || 0), 0) + 1;
  S.undo = []; S.redo = []; S.selected = new Set();
  if (meta.handle) S.fileHandle = meta.handle;
  await loadFormFields(meta.form || null);
  if (meta.formMode) await enterFormMode(meta.formMode);       // was preparing a form: carry on
  S.dirty = true;
  renderAllAnnots(); updateTitle();
  goToPage(Math.min(meta.page || 0, S.pages.length - 1));
  await dropDraft(session);
  writeDraft();
  status(`Recovered your unsaved changes to ${meta.name}. Save (Ctrl+S) to keep them.`, 10000);
  toast('✓ Recovered', `${meta.name}: save to keep your changes`, 4000);
  offerRecovery();                            // any others left
}
$('#rec-list').addEventListener('click', async (e) => {
  const r = e.target.closest('[data-rec]'), d = e.target.closest('[data-drop]');
  if (r) recoverDraft(r.dataset.rec);
  if (d && confirm('Throw away this unsaved work for good?')) { await dropDraft(d.dataset.drop); offerRecovery(); }
});
$('#rec-later').onclick = () => $('#dlg-recover').close();

/* ============================== settings ============================== */
function renderSettingsStamp() {
  const h = stampDefaultH();
  $('#set-stamp').innerHTML = STAMP_SIZES.map(([n, v]) => `<button data-h="${v}" class="${Math.abs(v - h) < 0.5 ? 'on' : ''}">${n}</button>`).join('');
}
async function openSettings() {
  refreshSigSelect(); renderSettingsStamp();
  $('#set-author').value = noteAuthor(); $('#set-print-notes').checked = !!loadJson(PRINT_NOTES_KEY, false);
  $('#set-scripts').checked = scriptsWanted();
  $('#set-keep-leave').checked = !!loadJson(KEEP_ON_LEAVE_KEY, false);
  const n = (await loadFolders().catch(() => [])).length;
  $('#set-folders-info').textContent = n ? `${n} folder${n === 1 ? '' : 's'} save without asking` : 'No folders yet: Edge asks before each save';
  $('#dlg-settings').showModal();
}
$('#b-settings').onclick = openSettings;
$('#set-close').onclick = () => $('#dlg-settings').close();
$('#set-author').addEventListener('input', (e) => { saveJson(AUTHOR_KEY, e.target.value.trim()); saveJson(AUTHOR_ASKED_KEY, true); });
$('#set-print-notes').onchange = (e) => saveJson(PRINT_NOTES_KEY, e.target.checked);
$('#set-keep-leave').onchange = (e) => saveJson(KEEP_ON_LEAVE_KEY, e.target.checked);
$('#set-scripts').onchange = async (e) => {
  saveJson(SCRIPTS_KEY, e.target.checked);
  if (S.pdf && !FORM.on) {                       // this file's fields: the scripts start or stop now (typed answers stay)
    const vals = { ...S.formVals };
    await loadFormFields(vals);
    toast(e.target.checked ? 'Form scripts on' : 'Form scripts off', scriptsOn() ? 'this form\'s scripts are running' : e.target.checked ? 'this file has none' : 'pdFU does plain sums itself', 3500);
  }
};
$('#set-sig-manage').onclick = () => { $('#dlg-settings').close(); openSigManager(); };
$('#set-sig-new').onclick = () => { $('#dlg-settings').close(); newSignature(); };
$('#set-folders').onclick = () => { $('#dlg-settings').close(); openFoldersDialog(false); };
$('#set-stamp').onclick = (e) => { const b = e.target.closest('[data-h]'); if (b) { setStampDefaultH(+b.dataset.h); renderSettingsStamp(); } };
async function saveAs(redacted = false) {
  if (!S.pdf) return;
  const base = (S.fileName || 'document.pdf').replace(/\.pdf$/i, '');
  const suggested = redacted ? `${base} (redacted).pdf` : `${base}.pdf`;
  if (!(await lockAllows('save'))) return;
  let handle = null;
  if (window.showSaveFilePicker) {
    try {
      handle = await window.showSaveFilePicker({ suggestedName: suggested, types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }] });
    } catch (e) { if (e.name === 'AbortError') return; handle = null; }
  }
  const ok = await writeOut(async () => {
    const bytes = await protect(await buildPdf({ redacted }));
    if (handle) { await writeFile(handle, bytes); return handle.name; }
    download(bytes, suggested);
    return suggested + ' (to your Downloads folder)';
  }, !redacted);
  if (ok && handle && !redacted) { S.fileHandle = handle; S.fileName = handle.name; S.signedOk = true; updateTitle(); markListSaved(); }   // the copy's signature is already broken: don't ask again
  if (ok && redacted) alert('Saved the redacted copy.\n\nEverything under the Whiteout/Redact boxes is permanently removed in that copy ' +
                            '(those pages are saved as images). Comments (sticky notes) are left out of it. Your original file is unchanged.');
}
async function writeOut(fn, marksClean = true) {
  if (S.editor) commitEditor();
  busy(true, 'Saving…');
  try {
    const where = await fn();
    if (marksClean) { S.dirty = false; updateTitle(); }
    status('Saved ' + where, 6000);
    if (marksClean) markListSaved();
    toast('✓ Saved', where + (S.listIdx < S.list.length - 1 ? '  ·  next file: Ctrl+PgDn' : ''));
    return true;
  } catch (e) {
    console.error(e);
    alert(saveError(e, 'Could not save'));
    return false;
  } finally { busy(false); }
}
// Edge writes to a temporary copy and only swaps it in at the end, so a failed save leaves the file as it was:
// throw that copy away, so it doesn't linger or keep the file locked
async function writeFile(handle, data) {
  const w = await handle.createWritable();
  try { await w.write(data); await w.close(); }
  catch (e) { try { await w.abort(); } catch (e2) { /* already gone */ } throw e; }
}
function saveError(e, head) {
  const why = e?.name === 'QuotaExceededError' ? 'There is not enough free space on the disk.'
    : e?.name === 'NoModificationAllowedError' || e?.name === 'NotReadableError' ? 'The file is open in another program, or it is read-only.'
      : e?.name === 'NotAllowedError' ? 'Edge was not allowed to change the file.' : e?.message || String(e);
  return `${head}: ${why}\n\nThe file on disk was not changed, and your changes are still here. Free some space or close the file in the other program, then save again, or use Save as to save somewhere else.`;
}
function download(bytes, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
// Print from inside the app: draw every page (with your additions) as a sharp picture into a hidden
// frame, then open the normal print dialog. Works the same in a browser tab and in the installed app.
async function printDoc() {
  if (!S.pdf) return;
  if (S.editor) commitEditor();
  if (!(await lockAllows('print'))) return;
  busy(true, 'Preparing for print…');
  let pdf = null;
  const urls = [];
  try {
    pdf = await S.pdfjs.getDocument(docParams(await buildPdf({ notes: !!loadJson(PRINT_NOTES_KEY, false) }))).promise;
    for (let i = 1; i <= pdf.numPages; i++) {
      busy(true, `Preparing page ${i} of ${pdf.numPages} for print…`);
      const page = await pdf.getPage(i);
      const vp = page.getViewport({ scale: 3 });          // about 216 dpi
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: vp, intent: 'print',
                          annotationMode: S.pdfjs.AnnotationMode.ENABLE }).promise;
      const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.92));
      urls.push(URL.createObjectURL(blob));
      c.width = c.height = 0;
      page.cleanup();
    }
  } catch (e) {
    urls.forEach((u) => URL.revokeObjectURL(u));
    busy(false);
    alert('Could not prepare the print copy:\n' + e.message);
    return;
  } finally { if (pdf) closeDoc(pdf); }

  const frame = document.createElement('iframe');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });
  document.body.appendChild(frame);
  const d = frame.contentDocument;
  d.open();
  d.write(`<!DOCTYPE html><html><head><title>${esc(S.fileName || 'pdFU')}</title><style>
    @page { margin: 0; }
    html, body { margin: 0; padding: 0; }
    .p { height: 100vh; overflow: hidden; display: flex; align-items: center; justify-content: center; break-after: page; }
    .p:last-child { break-after: auto; }
    img { max-width: 100%; max-height: 100vh; }
  </style></head><body>${urls.map((u) => `<div class="p"><img src="${u}"></div>`).join('')}</body></html>`);
  d.close();
  const cleanup = () => { frame.remove(); urls.forEach((u) => URL.revokeObjectURL(u)); };
  try {
    await Promise.all([...d.images].map((im) => im.decode()));
    busy(false);
    frame.contentWindow.focus();
    frame.contentWindow.print();                // returns when the print dialog closes
  } catch (e) {
    busy(false);
    alert('Could not open the print dialog:\n' + e.message);
  } finally { setTimeout(cleanup, 1000); }
}

/* ============================== pictures become PDFs ============================== */
// A PNG or JPG (a scan, a photo, a screenshot) opens as a PDF: one page per picture, at its real size when
// the picture says how many dots per inch it has, else on a sheet of paper. The picture goes in untouched
// where it can (PNG and JPG), so nothing is lost. Nothing is saved until you save it as a PDF.
const IMG_RE = /\.(png|jpe?g|jfif|gif|webp|bmp)$/i;
const IMG_TYPES = { 'image/png': ['.png'], 'image/jpeg': ['.jpg', '.jpeg', '.jfif'], 'image/gif': ['.gif'], 'image/webp': ['.webp'], 'image/bmp': ['.bmp'] };
const OPEN_TYPES = [{ description: 'PDFs and pictures', accept: { 'application/pdf': ['.pdf'], ...IMG_TYPES } }];
const isImageName = (name, type) => IMG_RE.test(name || '') || !!IMG_TYPES[type || ''];
const isPdfName = (name, type) => /\.pdf$/i.test(name || '') || type === 'application/pdf';
const be32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
function imageDpi(b) {                          // dots per inch the picture records: PNG pHYs, JPEG JFIF, or null
  if (b[0] === 0x89 && b[1] === 0x50) {
    for (let i = 8; i + 12 <= b.length;) {
      const len = be32(b, i), type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
      if (type === 'pHYs' && b[i + 16] === 1) return [be32(b, i + 8) * 0.0254, be32(b, i + 12) * 0.0254];
      if (type === 'IDAT' || type === 'IEND') break;
      i += 12 + len;
    }
  } else if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i + 16 < b.length && b[i] === 0xff;) {
      const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
      if (m === 0xe0 && String.fromCharCode(...b.subarray(i + 4, i + 9)) === 'JFIF\0') {
        const u = b[i + 11], x = (b[i + 12] << 8) | b[i + 13], y = (b[i + 14] << 8) | b[i + 15];
        if (u === 1) return [x, y];
        if (u === 2) return [x * 2.54, y * 2.54];
      }
      if (m === 0xda) break;
      i += 2 + len;
    }
  }
  return null;
}
function jpegTurned(b) {                        // a phone photo stored sideways with a note to turn it (EXIF orientation)
  for (let i = 2; i + 4 < b.length && b[i] === 0xff;) {
    const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
    if (m === 0xe1 && String.fromCharCode(...b.subarray(i + 4, i + 10)) === 'Exif\0\0') {
      const t = i + 10, le = b[t] === 0x49, u16 = (o) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o) => (le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : be32(b, o));
      const ifd = t + u32(t + 4), n = u16(ifd);
      for (let k = 0; k < n; k++) { const e = ifd + 2 + 12 * k; if (u16(e) === 0x0112) return u16(e + 8) > 1; }
      return false;
    }
    if (m === 0xda) break;
    i += 2 + len;
  }
  return false;
}
const paperSize = () => (/^(en-(US|CA|PH)|es-(MX|US)|fr-CA)$/i.test(navigator.language || '') ? [612, 792] : [595.28, 841.89]);
function picturePage(w, h, dpi) {              // [page width, height, x, y, drawn width, height] in points
  if (dpi && dpi[0] >= 100 && dpi[0] <= 1200 && dpi[1] >= 100 && dpi[1] <= 1200) {
    const pw = w / dpi[0] * 72, ph = h / dpi[1] * 72;
    if (Math.min(pw, ph) >= 144 && Math.max(pw, ph) <= 1440) return [pw, ph, 0, 0, pw, ph];   // a scan: its real size
  }
  let [PW, PH] = paperSize();
  if (w > h) [PW, PH] = [PH, PW];
  if (Math.min(w, h) >= 1000 && Math.abs(w / h - PW / PH) < 0.03) return [PW, PH, 0, 0, PW, PH];  // a full-page scan that doesn't say its size
  const s = Math.min((PW - 72) / w, (PH - 72) / h, 0.75);        // else on the paper, half-inch margins, never bigger than on screen
  return [PW, PH, (PW - w * s) / 2, (PH - h * s) / 2, w * s, h * s];
}
async function imagesToPdf(files, title) {
  const P = PDFLib, doc = await P.PDFDocument.create();
  for (const f of files) {
    const b = new Uint8Array(await f.arrayBuffer());
    let bmp;
    try { bmp = await createImageBitmap(new Blob([b])); }
    catch (e) { throw new Error(`${f.name} could not be read as a picture.`); }
    const { width: w, height: h } = bmp, png = b[0] === 0x89 && b[1] === 0x50, jpg = b[0] === 0xff && b[1] === 0xd8;
    let img = null;
    try { if (png) img = await doc.embedPng(b); else if (jpg && !jpegTurned(b)) img = await doc.embedJpg(b); } catch (e) { img = null; }
    if (!img) {                                 // GIF, WebP, BMP, a photo to turn upright, or a file pdf-lib can't take as it is
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(bmp, 0, 0);
      const asJpg = jpg || /webp/i.test(f.type || f.name);
      const out = await new Promise((ok) => c.toBlob(ok, asJpg ? 'image/jpeg' : 'image/png', 0.92));
      const ob = new Uint8Array(await out.arrayBuffer());
      img = asJpg ? await doc.embedJpg(ob) : await doc.embedPng(ob);
      c.width = c.height = 0;
    }
    bmp.close();
    const [pw, ph, x, y, dw, dh] = picturePage(w, h, jpg && jpegTurned(b) ? null : imageDpi(b));
    doc.addPage([pw, ph]).drawImage(img, { x, y, width: dw, height: dh });
  }
  doc.setTitle(title); doc.setProducer('pdFU'); doc.setCreator('pdFU');
  return doc.save({ useObjectStreams: false });
}
const picName = (name) => name.replace(IMG_RE, '') + '.pdf';
// files about to be opened: pictures are turned into PDFs first (several at once: one PDF, or one each)
async function picturesToPdfs(entries) {
  const pics = entries.filter((e) => isImageName(e.name, e.file?.type));
  if (!pics.length) return entries;
  await libsReady;                               // makes the PDFs with pdf-lib
  let together = false;
  if (pics.length > 1) {
    const d = $('#dlg-pics');
    $('#pics-one').textContent = `One PDF with ${pics.length} pages`;
    $('#pics-text').textContent = `You opened ${pics.length} pictures. Put them together as pages of one PDF (in name order), or make a separate PDF for each?`;
    const pick = await new Promise((res) => {
      $('#pics-one').onclick = () => { d.close(); res('one'); };
      $('#pics-each').onclick = () => { d.close(); res('each'); };
      d.onclose = () => { if (!d.open) res(null); };
      d.showModal();
    });
    if (!pick) return entries.filter((e) => !pics.includes(e));
    together = pick === 'one';
  }
  busy(true, 'Making the PDF…');
  try {
    const files = [];
    for (const e of pics) files.push(e.handle ? await e.handle.getFile() : e.file);
    const make = async (fs, name) => ({ file: new File([await imagesToPdf(fs, name.replace(/\.pdf$/i, ''))], name, { type: 'application/pdf' }), name, pictures: fs.length });
    const made = [];
    if (together) {
      const order = files.map((f, i) => [f, i]).sort((a, b) => a[0].name.localeCompare(b[0].name, undefined, { numeric: true, sensitivity: 'base' }));
      made.push(await make(order.map(([f]) => f), picName(order[0][0].name)));
    } else for (const f of files) made.push(await make([f], picName(f.name)));
    const out = [];                                 // in the order they came, the combined PDF where the first picture was
    let first = true;
    for (const e of entries) {
      if (!pics.includes(e)) out.push(e);
      else if (!together) out.push(made.shift());
      else if (first) { out.push(made[0]); first = false; }
    }
    return out;
  } catch (e) {
    alert('Could not make a PDF from the picture:\n' + e.message);
    return entries.filter((x) => !pics.includes(x));
  } finally { busy(false); }
}

// Ctrl+V with a picture copied (a screenshot, a picture from a web page or a document, a file copied in
// Explorer): onto the page as a picture you can move and resize; with no PDF open, as a new PDF;
// in Pages, as a new page. Copied PDF files open next to the others.
document.addEventListener('paste', (e) => {
  if (document.querySelector('dialog[open]') || S.editor) return;      // the signature and header dialogs take their own
  if (e.target.closest?.('input, textarea, select, [contenteditable="true"], .qp-field')) return;
  const files = [...(e.clipboardData?.files || [])];
  const pics = files.filter((f) => isImageName(f.name, f.type)), pdfs = files.filter((f) => isPdfName(f.name, f.type));
  if (!pics.length && !pdfs.length) return;
  e.preventDefault();
  const named = (f) => (/^image\.\w+$/i.test(f.name) ? new File([f], 'Pasted picture.' + (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg'), { type: f.type }) : f);
  if (FORM.on) { status('Finish preparing the form first (Done or Cancel at the top right), then paste.', 5000); return; }
  if (ORG.on) { orgInsertFiles([...pdfs, ...pics.map(named)]); return; }
  if (!S.pdf || !pics.length) { addEntries([...pdfs, ...pics.map(named)].map((f) => ({ file: f, name: f.name }))); return; }
  if (pdfs.length) addEntries(pdfs.map((f) => ({ file: f, name: f.name })));
  pastePicture(pics[0]);
});
async function pastePicture(file) {
  let bmp;
  try { bmp = await createImageBitmap(file); } catch (e) { alert('That picture could not be read.'); return; }
  const { width: w, height: h } = bmp, s0 = Math.min(1, 3000 / Math.max(w, h));     // very big pictures are scaled down a little
  const c = document.createElement('canvas');
  c.width = Math.round(w * s0); c.height = Math.round(h * s0);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const key = 'pic' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  S.images[key] = c.toDataURL('image/png');
  c.width = c.height = 0;
  const pi = currentPage(), pg = S.pages[pi];
  let pw = w * 0.75, ph = h * 0.75;                     // the size it has on screen, but at most 60% of the page
  const fit = Math.min(1, pg.w * 0.6 / pw, pg.h * 0.6 / ph); pw *= fit; ph *= fit;
  const r = pg.el.getBoundingClientRect(), v = viewer.getBoundingClientRect(), sc = r.width / pg.w;
  const cx = ((Math.max(r.left, v.left) + Math.min(r.right, v.right)) / 2 - r.left) / sc;     // the middle of what you can see of the page
  const cy = ((Math.max(r.top, v.top) + Math.min(r.bottom, v.bottom)) / 2 - r.top) / sc;
  snapshot();
  const it = { id: S.nextId++, page: pi, kind: 'signature', pic: true, img: key, x: clamp(cx - pw / 2, 0, Math.max(0, pg.w - pw)), y: clamp(cy - ph / 2, 0, Math.max(0, pg.h - ph)),
               w: pw, h: ph, color: S.colors.signature, width: Math.max(1, pw / 110) };
  S.items.push(it);
  setTool('select');
  S.selected = new Set([it.id]);
  changed();
  status('Picture pasted. Drag it to move it, drag a corner to resize it, Delete removes it.', 6000);
}

/* ============================== opening UI ============================== */
async function addDialog() {                  // the + after the tabs: open more files, keep these
  if (!window.showOpenFilePicker) { addingFiles = true; $('#file-input').click(); return; }
  try {
    const hs = await window.showOpenFilePicker({ id: 'quickpdf-open', multiple: true, types: OPEN_TYPES });
    await addEntries(hs.map((h) => ({ handle: h, name: h.name })));
  } catch (e) { if (e.name !== 'AbortError') console.error(e); }
}
let addingFiles = false;
async function openDialog() {
  addingFiles = false;
  if (window.showOpenFilePicker) {
    try {
      const hs = await window.showOpenFilePicker({ id: 'quickpdf-open', multiple: true, types: OPEN_TYPES });
      return openFiles(hs.map((h) => ({ handle: h, name: h.name })));
    } catch (e) { if (e.name === 'AbortError') return; }
  }
  $('#file-input').click();
}
$('#file-input').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) (addingFiles ? addEntries : openFiles)(fs.map((f) => ({ file: f, name: f.name }))); addingFiles = false; };
let dragDepth = 0;
window.addEventListener('dragenter', (e) => { if (e.dataTransfer?.types?.includes('Files') && !document.querySelector('dialog[open]')) { dragDepth++; document.body.classList.add('dragover'); e.preventDefault(); } });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragover'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragover');
  if (document.querySelector('dialog[open]')) return;
  const items = [...(e.dataTransfer?.items || [])].filter((i) => i.kind === 'file');
  if (!items.length) return;
  if (ORG.on) { orgInsertFiles(items.map((i) => i.getAsFile()).filter(Boolean), orgGapAt(e.clientX, e.clientY)[0]); return; }
  // read every handle before awaiting anything: the drop data is gone after the first await
  const pending = items.map((item) => [item.getAsFileSystemHandle ? item.getAsFileSystemHandle().catch(() => null) : Promise.resolve(null), item.getAsFile()]);
  const entries = [];
  for (const [hp, f] of pending) {
    const handle = await hp;
    const file = handle && handle.kind === 'file' ? null : f;
    const name = handle?.name || f?.name || '';
    if (!isPdfName(name, f?.type) && !isImageName(name, f?.type)) continue;
    entries.push(handle && handle.kind === 'file' ? { handle, name } : { file, name });
  }
  if (!entries.length) { alert('Please drop a PDF or a picture (PNG, JPG).'); return; }
  openFiles(entries);
});
window.addEventListener('beforeunload', (e) => { if (S.dirty && !S.restarting) { e.preventDefault(); e.returnValue = ''; leaveAsked = Date.now(); } });

/* ============================== keyboard ============================== */
window.addEventListener('keydown', (e) => {
  if (CMP.on) { if (!document.querySelector('dialog[open]')) compareKey(e); return; }
  if (ORG.on) { organizerKey(e); return; }
  if (e.key === 'F3' && S.pdf && !document.querySelector('dialog[open]')) { e.preventDefault(); findStep(e.shiftKey ? -1 : 1); return; }
  const tag = e.target.tagName;
  const typing = tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'SELECT' || e.target.closest?.('.qp-field') || document.querySelector('dialog[open]');
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (FORM.on && !document.querySelector('dialog[open]') && formKey(e, typing)) return;
  if (mod && !document.querySelector('dialog[open]')) {
    if (k === 'f' || k === 'g') { e.preventDefault(); k === 'f' ? openFind() : findStep(e.shiftKey ? -1 : 1); return; }
    if (k === 's') { e.preventDefault(); e.shiftKey ? saveAs() : save(); return; }
    if (k === 'o') { e.preventDefault(); openDialog(); return; }
    if (k === 'b' && !typing && !S.editor && S.pdf) { e.preventDefault(); addBookmark(); return; }
    if (k === 'p') { e.preventDefault(); printDoc(); return; }
    if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); nextFile(e.key === 'PageDown' ? 1 : -1); return; }
    if (k === '=' || k === '+') { e.preventDefault(); zoomStep(1); return; }
    if (k === '-') { e.preventDefault(); zoomStep(-1); return; }
    if (k === '0') { e.preventDefault(); setZoom(1); return; }
    if (k === '1') { e.preventDefault(); fitWidth(); return; }
    if (k === '2') { e.preventDefault(); fitPage(); return; }
    if (typing) return;
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); return; }
    if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); return; }
    if (k === 'd') { e.preventDefault(); duplicateSelected(); return; }
    if (k === 'a') { e.preventDefault(); setTool('select'); S.selected = new Set(S.items.map((i) => i.id)); renderAllAnnots(); return; }
    return;
  }
  if (typing || e.altKey) return;
  if (e.key === 'Escape' && LOUPE.on && !S.drag) { setLoupe(false); return; }
  if (k === 'q' && S.pdf) { e.preventDefault(); setLoupe(!LOUPE.on); return; }
  if (e.key === 'Escape') {
    if (S.drag && S.drag.type === 'draw') { S.items.pop(); S.drag = null; renderAllAnnots(); return; }
    if (S.tool !== 'select') setTool('select'); else { S.selected.clear(); renderAllAnnots(); }
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelected(); return; }
  if (e.key === ' ') { e.preventDefault(); useFavourite(); return; }
  if ((e.key === '[' || e.key === ']') && S.selected.size) {          // turn: 1° (Shift 5°)
    const sel = S.items.filter((i) => S.selected.has(i.id) && ROT_KINDS.has(i.kind));
    if (sel.length) {
      e.preventDefault(); snapshot();
      const d = (e.key === '[' ? -1 : 1) * (e.shiftKey ? 5 : 1);
      sel.forEach((i) => { i.rot = +((((i.rot || 0) + d + 540) % 360) - 180).toFixed(1); });
      changed();
    }
    return;
  }
  if (e.key.startsWith('Arrow') && S.selected.size) {
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    const [dx, dy] = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    snapshot();
    for (const it of S.items) if (S.selected.has(it.id)) moveItem(it, { ...it }, dx, dy);
    changed();
    return;
  }
  if (e.key === 'PageDown') { e.preventDefault(); goToPage(currentPage() + 1); return; }
  if (e.key === 'PageUp') { e.preventDefault(); goToPage(currentPage() - 1); return; }
  if (e.key === '?') { $('#help').showModal(); return; }
  const tool = KEYED_TOOLS.find((t) => t[2].toLowerCase() === k);
  if (tool && S.pdf) { e.preventDefault(); closeShapesMenu(); setTool(tool[0]); }
});

/* ============================== Shapes drop-down ============================== */
const ico = (body) => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const SHAPE_ICONS = {
  rect: ico('<rect x="4" y="6" width="16" height="12" rx="1"/>'),
  rrect: ico('<rect x="4" y="6" width="16" height="12" rx="4"/>'),
  cloud: ico('<path d="M7 18a3 3 0 0 1-1.5-5.6A3 3 0 0 1 9 8a3.5 3.5 0 0 1 6.2-.4A3 3 0 0 1 19 11a3 3 0 0 1-.5 6 3 3 0 0 1-4 1.3 3 3 0 0 1-4 .1A3 3 0 0 1 7 18z"/>'),
  hlpen: ico('<path d="M3 17c3-6 6-9 8-8s-2 7 1 7 4-6 8-7" stroke-width="5" stroke-opacity=".55"/>'),
  ellipse: ico('<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>'),
  line: ico('<line x1="5" y1="19" x2="19" y2="5"/>'),
  arrow: ico('<line x1="5" y1="19" x2="18" y2="6"/><polyline points="10,6 18,6 18,14"/>'),
  underline: ico('<path d="M8 5v6a4 4 0 0 0 8 0V5"/><line x1="5" y1="20" x2="19" y2="20"/>'),
  strike: ico('<path d="M16 7.5c-.8-1.6-2.4-2.5-4.3-2.5-2.4 0-4.2 1.4-4.2 3.3 0 1.1.6 2 1.8 2.6M8 16.5c.8 1.6 2.5 2.5 4.4 2.5 2.5 0 4.3-1.4 4.3-3.4 0-.9-.3-1.6-1-2.1"/><line x1="4" y1="12" x2="20" y2="12"/>'),
  bubble: ico('<path d="M5 5h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2h-9l-4 4v-4H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/>'),
  pen: ico('<path d="M3 17c3-6 5-9 7-8s-1 6 1 7 4-6 6-6 1 5 4 5"/>'),
  check: ico('<polyline points="4,12.5 9.5,18 20,6"/>'),
  stamp: '<svg viewBox="0 0 24 24" width="20" height="20"><rect x="1.5" y="6" width="21" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><text x="12" y="14.6" text-anchor="middle" font-size="7.2" font-weight="bold" font-family="Arial" fill="currentColor">COPY</text></svg>',
  cross: ico('<line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/>'),
  marker: '<svg viewBox="0 0 24 24" width="20" height="20"><circle cx="12" cy="12" r="9" fill="currentColor"/><text x="12" y="16.3" text-anchor="middle" font-size="12" font-weight="bold" font-family="Arial" fill="#23272e">1</text></svg>',
};
const ico16 = (body) => ico(body).replace('width="20" height="20"', 'width="16" height="16"');
const TOOL_ICONS = {
  note: ico16('<path d="M4 4h16v11h-8l-5 4.5V15H4z"/><line x1="8" y1="8" x2="16" y2="8"/><line x1="8" y1="11.5" x2="13.5" y2="11.5"/>'),
  select: ico16('<path d="M5 3l14 8-6 1.6L10 19z"/>'),
  hand: ico16('<path d="M8 12V5.5a1.5 1.5 0 0 1 3 0V11M11 10V4.5a1.5 1.5 0 0 1 3 0V11M14 10.5V6a1.5 1.5 0 0 1 3 0v8a6 6 0 0 1-6 6h-.5a6 6 0 0 1-4.8-2.4L3.5 14a1.6 1.6 0 0 1 2.5-2l2 2"/>'),
  text: ico16('<polyline points="5,7 5,4 19,4 19,7"/><line x1="12" y1="4" x2="12" y2="20"/><line x1="9" y1="20" x2="15" y2="20"/>'),
  edittext: ico16('<polyline points="3,7 3,4 13,4 13,7"/><line x1="8" y1="4" x2="8" y2="17"/><path d="M14.5 20.5l1-3.5 5-5 2.5 2.5-5 5z"/>'),
  highlight: ico16('<path d="M14 4l6 6-8 8H6v-6z"/><line x1="3" y1="21" x2="21" y2="21"/>'),
  signature: ico16('<path d="M3 17c2.5-5 4.5-9 6-9 2 0-1 9 1 9s2.5-5 4-5 0 4 2 4 3-2 5-2"/><line x1="3" y1="21" x2="21" y2="21"/>'),
  whiteout: ico16('<rect x="4" y="6" width="16" height="12" rx="1.5"/><path d="M8 10h8M8 14h5" stroke-dasharray="2 2"/>'),
  redact: '<svg viewBox="0 0 24 24" width="16" height="16"><rect x="3" y="7" width="18" height="10" rx="1.5" fill="currentColor"/></svg>',
  highlightsel: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="8" width="18" height="8" rx="1" fill="currentColor" fill-opacity=".45" stroke="none"/><path d="M5 12h14"/><path d="M3 4h18M3 20h18" stroke-width="1.5"/></svg>',
  whiteoutsel: ico16('<path d="M3 5h18M3 19h18"/><rect x="5" y="9" width="14" height="6" rx="1"/><path d="M12 8v8" stroke-width="1.5"/>'),
  redactsel: '<svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 5h18M3 19h18"/><rect x="4" y="9" width="16" height="6" rx="1" fill="currentColor" stroke="none"/></svg>',
  stamp: ico16('<path d="M9 3h6v5l3 3H6l3-3z"/><rect x="4" y="13" width="16" height="4" rx="1"/><line x1="5" y1="21" x2="19" y2="21"/>'),
};
S.lastShape = 'rect';
function updateShapesButton(active) {
  const b = $('#b-shapes');
  if (!b) return;
  b.classList.toggle('on', active);
  b.querySelector('.ico').innerHTML = SHAPE_ICONS[S.lastShape].replace('width="20" height="20"', 'width="16" height="16"');
  b.title = active ? `Shapes: ${SHAPES.find((s) => s[0] === S.lastShape)[1]} (click for more shapes)` : 'Shapes: box, circle, line, arrow, check mark, cross, speech bubble, revision cloud, numbered marker';
  document.querySelectorAll('#shapes-menu [data-shape]').forEach((m) => m.classList.toggle('on', m.dataset.shape === S.tool));
}
function toggleShapesMenu() {
  const m = $('#shapes-menu');
  if (m.classList.contains('open')) { closeShapesMenu(); return; }
  const r = $('#b-shapes').getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(r.left, window.innerWidth - 420)) + 'px';
  m.style.top = r.bottom + 6 + 'px';
  m.classList.add('open');
  $('#b-shapes').classList.add('menu-open');
}
// Highlight ▾: clicking the button starts the last-used kind and opens a small menu of the kinds
const DROPS = { hl: { list: HLS, last: 'highlight' } };
function updateDropButton(k) {
  const D = DROPS[k], b = $('#b-' + k);
  if (!b) return;
  const active = D.list.some((h) => h[0] === S.tool);
  if (active) D.last = S.tool;
  b.classList.toggle('on', active);
  b.querySelector('.ico').innerHTML = TOOL_ICONS[D.last] || SHAPE_ICONS[D.last].replace('width="20" height="20"', 'width="16" height="16"');
  document.querySelectorAll(`#${k}-menu [data-t]`).forEach((m) => m.classList.toggle('on', m.dataset.t === S.tool));
}
const updateHlButton = () => updateDropButton('hl');
function closeDropMenu(k) { $(`#${k}-menu`).classList.remove('open'); $('#b-' + k)?.classList.remove('menu-open'); }
const closeHlMenu = () => closeDropMenu('hl');
function toggleDropMenu(k) {
  const m = $(`#${k}-menu`), D = DROPS[k];
  if (m.classList.contains('open')) { closeDropMenu(k); return; }
  closeHlMenu();
  if (S.pdf && !D.list.some((h) => h[0] === S.tool)) setTool(D.last);
  const r = $('#b-' + k).getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(r.left, window.innerWidth - 300)) + 'px';
  m.style.top = r.bottom + 6 + 'px';
  m.classList.add('open'); $('#b-' + k).classList.add('menu-open');
}
document.addEventListener('pointerdown', (e) => { for (const k in DROPS) if (!e.target.closest(`#${k}-menu, #b-${k}`)) closeDropMenu(k); }, true);
window.addEventListener('blur', closeHlMenu);
S.lastHide = 'whiteout';
function updateHideButton() {
  const b = $('#b-hide');
  if (!b) return;
  const active = HIDES.some((h) => h[0] === S.tool);
  if (active) S.lastHide = S.tool;
  b.classList.toggle('on', active);
  b.querySelector('.ico').innerHTML = TOOL_ICONS[S.lastHide];
  document.querySelectorAll('#hide-menu [data-hide]').forEach((m) => m.classList.toggle('on', m.dataset.hide === S.tool));
}
function toggleHideMenu() {
  const m = $('#hide-menu');
  if (m.classList.contains('open')) { closeHideMenu(); return; }
  const r = $('#b-hide').getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(r.left, window.innerWidth - 300)) + 'px';
  m.style.top = r.bottom + 6 + 'px';
  m.classList.add('open'); $('#b-hide').classList.add('menu-open');
}
function closeHideMenu() { $('#hide-menu').classList.remove('open'); $('#b-hide')?.classList.remove('menu-open'); }
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#hide-menu, #b-hide')) closeHideMenu(); }, true);
window.addEventListener('blur', closeHideMenu);
function closeShapesMenu() { $('#shapes-menu').classList.remove('open'); $('#b-shapes')?.classList.remove('menu-open'); }
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#shapes-menu, #b-shapes')) closeShapesMenu(); }, true);
window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#shapes-menu').classList.contains('open')) { closeShapesMenu(); e.stopImmediatePropagation(); } }, true);
window.addEventListener('blur', closeShapesMenu);

/* ============================== Pages: sort, add and remove pages ============================== */
// A grid of every page. Nothing changes in the document until Done: then the clean copy of the PDF
// (S.baseBytes) is rebuilt in the new order and the annotations move with their pages.
// Entries: { id, src: 'doc' | 'ext' | 'blank', i (page in its file), ext (key of an inserted PDF), w, h }
const ORG = { on: false, list: [], start: '', sel: new Set(), anchor: null, undo: [], redo: [], ext: new Map(), size: 150, drag: null, thumbs: new Map(), queue: [], busy: false, obs: null };
const ORG_SIZE_KEY = 'quickpdf.orgSize.v1';
let orgUid = 1;
const orgSig = (l) => JSON.stringify(l.map((e) => [e.src, e.i, e.ext, e.w, e.h, e.rot || 0]));
const orgEl = () => $('#organizer');
function openOrganizer() {
  if (FORM.on) return;
  if (!S.pdf) { status('Open a PDF first.', 3000); return; }
  if (S.editor) commitEditor();
  closeCtx?.();
  ORG.list = S.pages.map((pg) => ({ id: orgUid++, src: 'doc', i: pg.index, w: pg.w, h: pg.h }));
  ORG.start = orgSig(ORG.list);
  Object.assign(ORG, { on: true, sel: new Set(), anchor: null, undo: [], redo: [], ext: new Map(), drag: null });
  ORG.thumbs.clear();
  ORG.size = clamp(+localStorage.getItem(ORG_SIZE_KEY) || 150, 90, 300);
  $('#org-size').value = ORG.size;
  orgEl().classList.add('on');
  document.body.classList.add('organizing');
  const cur = currentPage();
  renderOrg();
  const card = $('#org-grid').children[cur];
  if (card) { ORG.sel = new Set([ORG.list[cur].id]); ORG.anchor = ORG.list[cur].id; markOrgSel(); card.scrollIntoView({ block: 'center' }); }
  status('Drag pages to put them in order. Click to select (Ctrl or Shift for several), Del removes, Done applies.', 8000);
}
function closeOrganizer() {
  ORG.on = false; ORG.drag = null;
  ORG.obs?.disconnect(); ORG.queue = [];
  orgEl().classList.remove('on');
  document.body.classList.remove('organizing');
  for (const x of ORG.ext.values()) closeDoc(x.pdf);
  ORG.ext.clear(); ORG.thumbs.clear();
  $('#org-grid').innerHTML = '';
  viewer.focus({ preventScroll: true });
}
function cancelOrganizer() {
  if (orgSig(ORG.list) !== ORG.start && !confirm('Leave without changing the pages?')) return;
  closeOrganizer();
  status('Pages not changed.', 3000);
}
function orgSnap() { ORG.undo.push(ORG.list.map((e) => ({ ...e }))); ORG.redo = []; if (ORG.undo.length > 100) ORG.undo.shift(); }
function orgUndo(redo = false) {
  const from = redo ? ORG.redo : ORG.undo, to = redo ? ORG.undo : ORG.redo;
  if (!from.length) return;
  to.push(ORG.list); ORG.list = from.pop();
  ORG.sel = new Set([...ORG.sel].filter((id) => ORG.list.some((e) => e.id === id)));
  renderOrg();
}
const orgKey = (e) => (e.src === 'doc' ? 'd' + e.i : e.src === 'ext' ? `x${e.ext}:${e.i}` : `b${e.w}x${e.h}`) + 'r' + (e.rot || 0);
// old page point -> the page turned q quarter turns clockwise (W × H before turning), as an SVG matrix
const turnMatrix = (q, W, H) => ['', `matrix(0 1 -1 0 ${H} 0)`, `matrix(-1 0 0 -1 ${W} ${H})`, `matrix(0 -1 1 0 0 ${W})`][q];
function orgRotate(dir) {
  if (!ORG.sel.size) { status('Click a page first (Ctrl+A selects them all), then turn it.', 4000); return; }
  orgSnap();
  for (const e of ORG.list) if (ORG.sel.has(e.id)) { e.rot = ((e.rot || 0) + dir + 4) % 4; [e.w, e.h] = [e.h, e.w]; }
  renderOrg();
}
function orgTitle(e) {
  if (e.src === 'doc') return `Page ${e.i + 1} of this file`;
  if (e.src === 'ext') return `Page ${e.i + 1} of ${ORG.ext.get(e.ext)?.name || 'another file'}`;
  return 'Blank page';
}
function renderOrg() {
  const grid = $('#org-grid'), z = ORG.size;
  ORG.obs?.disconnect();
  grid.style.setProperty('--org-w', z + 'px');
  grid.innerHTML = ORG.list.map((e, n) => {
    const h = Math.round(z * Math.min(e.h / e.w, 1.6));
    const tag = e.src === 'ext' ? `<span class="org-tag" title="${esc(orgTitle(e))}">+ ${esc(ORG.ext.get(e.ext)?.name.replace(/\.pdf$/i, '') || 'added')}</span>`
              : e.src === 'blank' ? '<span class="org-tag">Blank</span>' : '';
    return `<div class="org-card${ORG.sel.has(e.id) ? ' sel' : ''}" data-id="${e.id}" title="${esc(orgTitle(e))}">` +
      `<div class="org-pv" style="width:${z}px;height:${h}px">${tag}</div>` +
      `<div class="org-foot"><button class="org-b" data-a="rl" title="Turn left ([)">↺</button><span class="org-n">${n + 1}</span>` +
      `<button class="org-b" data-a="rr" title="Turn right (])">↻</button><button class="org-b" data-a="dup" title="Duplicate this page (Ctrl+D)">⧉</button><button class="org-b del" data-a="del" title="Remove this page (Del)">🗑</button></div></div>`;
  }).join('');
  ORG.obs = new IntersectionObserver((ents) => {
    for (const en of ents) if (en.isIntersecting) { ORG.queue.push(en.target); ORG.obs.unobserve(en.target); }
    pumpOrg();
  }, { root: $('#org-scroll'), rootMargin: '300px 0px' });
  for (const c of grid.children) ORG.obs.observe(c);
  updateOrgBar();
}
function markOrgSel() {
  for (const c of $('#org-grid').children) c.classList.toggle('sel', ORG.sel.has(+c.dataset.id));
  updateOrgBar();
}
function updateOrgBar() {
  const n = ORG.list.length, s = ORG.sel.size;
  $('#org-count').textContent = `${n} page${n === 1 ? '' : 's'}` + (s ? ` · ${s} selected` : '');
  $('#org-del').disabled = $('#org-dup').disabled = $('#org-rl').disabled = $('#org-rr').disabled = !s;
  $('#org-undo').disabled = !ORG.undo.length; $('#org-redo').disabled = !ORG.redo.length;
}
// page pictures, a few at a time, with the annotations drawn on top
async function pumpOrg() {
  if (ORG.busy) return;
  ORG.busy = true;
  try {
    while (ORG.on && ORG.queue.length) {
      const card = ORG.queue.shift();
      if (!card.isConnected) continue;
      const e = ORG.list.find((x) => x.id === +card.dataset.id), pv = card.querySelector('.org-pv');
      if (!e || pv.querySelector('canvas')) continue;
      const dpr = window.devicePixelRatio || 1, wpx = Math.round(ORG.size * dpr), key = orgKey(e) + '@' + wpx;
      let src = ORG.thumbs.get(key);
      if (!src) {
        src = document.createElement('canvas');
        if (e.src === 'blank') { src.width = wpx; src.height = Math.round(wpx * e.h / e.w); const g = src.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, src.width, src.height); }
        else {
          const proxy = e.src === 'doc' ? S.pages[e.i]?.proxy : await ORG.ext.get(e.ext)?.pdf.getPage(e.i + 1);
          if (!proxy) continue;
          const vp = proxy.getViewport({ scale: wpx / e.w, rotation: (proxy.rotate + 90 * (e.rot || 0)) % 360 });
          src.width = Math.max(1, Math.floor(vp.width)); src.height = Math.max(1, Math.floor(vp.height));
          try { await proxy.render({ canvasContext: src.getContext('2d'), viewport: vp, annotationMode: AM() }).promise; } catch (err) { continue; }
        }
        ORG.thumbs.set(key, src);
      }
      if (!ORG.on || !card.isConnected) continue;
      const c = document.createElement('canvas');                    // a copy: one page can be shown twice
      c.width = src.width; c.height = src.height; c.getContext('2d').drawImage(src, 0, 0);
      pv.prepend(c);
      if (e.src === 'doc') {
        const its = S.items.filter((it) => it.page === e.i);
        const q = e.rot || 0, pg = S.pages[e.i];
        if (its.length) pv.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 ${e.w} ${e.h}" preserveAspectRatio="none"><g transform="${turnMatrix(q, pg.w, pg.h)}">` +
          its.filter((it) => it.kind === 'highlight' || it.hl).map((it) => itemSvg(it, 1, true)).join('') +
          its.filter((it) => !(it.kind === 'highlight' || it.hl)).map((it) => itemSvg(it, 1, true)).join('') + '</g></svg>');
      }
      await sleep(0);
    }
  } finally { ORG.busy = false; }
}
// where new pages go: after the last selected page, else at the end
const orgInsertAt = () => { let at = -1; ORG.list.forEach((e, n) => { if (ORG.sel.has(e.id)) at = n; }); return at < 0 ? ORG.list.length : at + 1; };
function orgAddBlank() {
  const at = orgInsertAt(), near = ORG.list[at - 1] || ORG.list[at] || { w: 612, h: 792 };
  orgSnap();
  const e = { id: orgUid++, src: 'blank', w: near.w, h: near.h };
  ORG.list.splice(at, 0, e);
  ORG.sel = new Set([e.id]); ORG.anchor = e.id;
  renderOrg(); orgScrollTo(e.id);
}
function orgDelete() {
  if (!ORG.sel.size) return;
  if (ORG.sel.size >= ORG.list.length) { alert('A PDF needs at least one page, so the last page can\'t be removed.'); return; }
  orgSnap();
  const first = ORG.list.findIndex((e) => ORG.sel.has(e.id));
  ORG.list = ORG.list.filter((e) => !ORG.sel.has(e.id));
  const next = ORG.list[Math.min(first, ORG.list.length - 1)];
  ORG.sel = new Set(next ? [next.id] : []); ORG.anchor = next?.id ?? null;
  renderOrg();
}
function orgDuplicate() {
  if (!ORG.sel.size) return;
  orgSnap();
  const picked = ORG.list.filter((e) => ORG.sel.has(e.id)), at = orgInsertAt();
  const copies = picked.map((e) => ({ ...e, id: orgUid++ }));
  ORG.list.splice(at, 0, ...copies);
  ORG.sel = new Set(copies.map((e) => e.id));
  renderOrg(); orgScrollTo(copies[0].id);
}
function orgScrollTo(id) { $(`#org-grid [data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' }); }
// Pages from other PDFs: from the button, or dropped onto the grid from Explorer
async function orgInsertFiles(files, at = orgInsertAt()) {
  const added = [];
  busy(true, 'Adding pages…');
  try {
    for (const f of files) {
      const pic = isImageName(f.name, f.type);
      if (!isPdfName(f.name, f.type) && !pic) continue;
      try {
        let bytes = pic ? await imagesToPdf([f], f.name) : new Uint8Array(await f.arrayBuffer());
        if (looksEncrypted(bytes)) {
          const u = await unlockPdf(bytes, f.name);
          busy(true, 'Adding pages…');
          if (!u) continue;
          const p = u.lock?.perms;
          if (p && !u.lock.owner && !p.all && !p.assembly) { alert(`The author of ${f.name} doesn't allow its pages to be used in other files.`); continue; }
          bytes = u.bytes;
        }
        const pdf = await S.pdfjs.getDocument(docParams(bytes.slice())).promise;
        const key = String(orgUid++);
        ORG.ext.set(key, { name: f.name, bytes, pdf });
        for (let i = 0; i < pdf.numPages; i++) {
          const vp = (await pdf.getPage(i + 1)).getViewport({ scale: 1 });
          added.push({ id: orgUid++, src: 'ext', ext: key, i, w: vp.width, h: vp.height });
        }
      } catch (e) { alert(`Could not add ${f.name}:\n${e.name === 'PasswordException' ? 'it is password protected' : e.message}`); }
    }
  } finally { busy(false); }
  if (!added.length) return;
  orgSnap();
  ORG.list.splice(at, 0, ...added);
  ORG.sel = new Set(added.map((e) => e.id)); ORG.anchor = added[0].id;
  renderOrg(); orgScrollTo(added[0].id);
  status(`Added ${added.length} page${added.length === 1 ? '' : 's'}. Drag them where you want them, then press Done.`, 6000);
}
async function orgPickFiles() {
  if ('showOpenFilePicker' in window) {
    try {
      const hs = await window.showOpenFilePicker({ id: 'quickpdf-insert', multiple: true, types: OPEN_TYPES });
      orgInsertFiles(await Promise.all(hs.map((h) => h.getFile())));
    } catch (e) { if (e.name !== 'AbortError') console.warn(e); }
    return;
  }
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'application/pdf,.pdf,image/png,image/jpeg,image/gif,image/webp,image/bmp'; inp.multiple = true;
  inp.onchange = () => orgInsertFiles([...inp.files]);
  inp.click();
}
// the gap under the pointer: [index to insert at, x, y, height] of the marker
function orgGapAt(cx, cy) {
  const cards = [...$('#org-grid').children];
  if (!cards.length) return [0, 0, 0, 0];
  let best = null;
  cards.forEach((c, n) => {
    const r = c.getBoundingClientRect();
    if (cy < r.top - 14 || cy > r.bottom + 14) return;            // on this row
    const before = cx < r.left + r.width / 2, d = Math.abs(cx - (before ? r.left : r.right));
    if (!best || d < best.d) best = { d, at: before ? n : n + 1, x: before ? r.left - 6 : r.right + 6, y: r.top, h: r.height };
  });
  if (!best) {                                                    // above or below everything
    const first = cards[0].getBoundingClientRect(), last = cards[cards.length - 1].getBoundingClientRect();
    return cy < first.top ? [0, first.left - 6, first.top, first.height] : [cards.length, last.right + 6, last.top, last.height];
  }
  return [best.at, best.x, best.y, best.h];
}
function orgShowGap(cx, cy) {
  const [at, x, y, h] = orgGapAt(cx, cy), m = $('#org-gap'), host = $('#org-scroll').getBoundingClientRect();
  m.style.display = 'block'; m.style.left = x - host.left - 2 + 'px'; m.style.top = y - host.top + $('#org-scroll').scrollTop + 'px'; m.style.height = h + 'px';
  return at;
}
function orgMoveSelected(at) {
  const moving = ORG.list.filter((e) => ORG.sel.has(e.id));
  const before = ORG.list.slice(0, at).filter((e) => !ORG.sel.has(e.id)).length;
  const rest = ORG.list.filter((e) => !ORG.sel.has(e.id));
  const next = [...rest.slice(0, before), ...moving, ...rest.slice(before)];
  if (orgSig(next) === orgSig(ORG.list) && next.every((e, n) => e.id === ORG.list[n].id)) return false;
  orgSnap();
  ORG.list = next;
  renderOrg();
  return true;
}
function wireOrganizer() {
  const grid = $('#org-grid'), scroller = $('#org-scroll');
  grid.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const card = ev.target.closest('.org-card');
    if (!card) return;
    const id = +card.dataset.id, a = ev.target.closest('[data-a]')?.dataset.a;
    if (a) {                                                       // the little buttons act on that page
      ev.preventDefault();
      if (!ORG.sel.has(id)) ORG.sel = new Set([id]);
      if (a === 'del') orgDelete(); else if (a === 'rl' || a === 'rr') orgRotate(a === 'rl' ? -1 : 1); else orgDuplicate();
      return;
    }
    ev.preventDefault();
    if (ev.shiftKey && ORG.anchor != null) {
      const i1 = ORG.list.findIndex((e) => e.id === ORG.anchor), i2 = ORG.list.findIndex((e) => e.id === id);
      const [lo, hi] = i1 < i2 ? [i1, i2] : [i2, i1];
      ORG.sel = new Set(ORG.list.slice(lo, hi + 1).map((e) => e.id));
    } else if (ev.ctrlKey || ev.metaKey) {
      ORG.sel.has(id) ? ORG.sel.delete(id) : ORG.sel.add(id); ORG.anchor = id;
    } else if (!ORG.sel.has(id)) { ORG.sel = new Set([id]); ORG.anchor = id; }
    else ORG.pendingSingle = id;                                   // click (no drag) on a selected page: just that one
    markOrgSel();
    ORG.drag = { x: ev.clientX, y: ev.clientY, on: false, id };
    grid.setPointerCapture(ev.pointerId);
  });
  grid.addEventListener('pointermove', (ev) => {
    const d = ORG.drag;
    if (!d) return;
    if (!d.on && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 6) return;
    if (!d.on) {
      d.on = true; ORG.pendingSingle = null;
      const g = $('#org-ghost'), n = ORG.sel.size, src = $(`#org-grid [data-id="${d.id}"] canvas`);
      g.innerHTML = (src ? `<img src="${src.toDataURL()}">` : '') + (n > 1 ? `<span>${n} pages</span>` : '');
      g.style.display = 'block';
      for (const c of grid.children) if (ORG.sel.has(+c.dataset.id)) c.classList.add('moving');
    }
    const g = $('#org-ghost');
    g.style.left = ev.clientX + 12 + 'px'; g.style.top = ev.clientY + 12 + 'px';
    d.at = orgShowGap(ev.clientX, ev.clientY);
    const r = scroller.getBoundingClientRect();                    // near the top or bottom: scroll
    d.scroll = ev.clientY < r.top + 50 ? -1 : ev.clientY > r.bottom - 50 ? 1 : 0;
    d.cx = ev.clientX; d.cy = ev.clientY;
    if (d.scroll && !d.timer) d.timer = setInterval(() => { if (!ORG.drag?.scroll) return; scroller.scrollTop += ORG.drag.scroll * 18; ORG.drag.at = orgShowGap(ORG.drag.cx, ORG.drag.cy); }, 30);
  });
  const end = (ev) => {
    const d = ORG.drag;
    ORG.drag = null;
    if (!d) return;
    clearInterval(d.timer);
    $('#org-ghost').style.display = 'none'; $('#org-gap').style.display = 'none';
    for (const c of grid.children) c.classList.remove('moving');
    if (d.on && ev.type === 'pointerup' && d.at != null) orgMoveSelected(d.at);
    else if (!d.on && ORG.pendingSingle != null) { ORG.sel = new Set([ORG.pendingSingle]); ORG.anchor = ORG.pendingSingle; markOrgSel(); }
    ORG.pendingSingle = null;
  };
  grid.addEventListener('pointerup', end);
  grid.addEventListener('pointercancel', end);
  grid.addEventListener('dblclick', (ev) => {                      // open that page
    const card = ev.target.closest('.org-card');
    if (!card || ev.target.closest('[data-a]')) return;
    const n = [...grid.children].indexOf(card);
    if (orgSig(ORG.list) === ORG.start) { closeOrganizer(); goToPage(n); }
  });
  scroller.addEventListener('pointerdown', (ev) => { if (ev.target === scroller || ev.target === grid) { ORG.sel.clear(); markOrgSel(); } });
  $('#org-blank').onclick = orgAddBlank;
  $('#org-insert').onclick = orgPickFiles;
  $('#org-dup').onclick = orgDuplicate;
  $('#org-del').onclick = orgDelete;
  $('#org-rl').onclick = () => orgRotate(-1);
  $('#org-rr').onclick = () => orgRotate(1);
  $('#org-undo').onclick = () => orgUndo();
  $('#org-redo').onclick = () => orgUndo(true);
  $('#org-cancel').onclick = cancelOrganizer;
  $('#org-done').onclick = applyOrganizer;
  $('#org-size').oninput = (e) => { ORG.size = +e.target.value; try { localStorage.setItem(ORG_SIZE_KEY, ORG.size); } catch (er) { /* ignore */ } renderOrg(); };
  $('#nav-rl').onclick = () => turnCurrentPage(-1);
  $('#nav-rr').onclick = () => turnCurrentPage(1);
  $('#b-pages').onclick = () => (ORG.on ? applyOrganizer() : openOrganizer());
}
function organizerKey(e) {                     // keys while the Pages view is open
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (document.querySelector('dialog[open]') || /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) && e.target.id !== 'org-size') return;
  if (mod && k === 'z') { e.preventDefault(); orgUndo(e.shiftKey); return; }
  if (mod && k === 'y') { e.preventDefault(); orgUndo(true); return; }
  if (mod && k === 'a') { e.preventDefault(); ORG.sel = new Set(ORG.list.map((x) => x.id)); markOrgSel(); return; }
  if (mod && k === 'd') { e.preventDefault(); orgDuplicate(); return; }
  if (mod && k === 's') { e.preventDefault(); applyOrganizer().then((ok) => ok && (e.shiftKey ? saveAs() : save())); return; }
  if (mod && k === 'o') { e.preventDefault(); orgPickFiles(); return; }
  if (mod) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); orgDelete(); return; }
  if (e.key === '[' || e.key === ']') { e.preventDefault(); orgRotate(e.key === '[' ? -1 : 1); return; }
  if (e.key === 'Escape') { e.preventDefault(); cancelOrganizer(); return; }
  if (e.key === 'Enter') { e.preventDefault(); applyOrganizer(); return; }
  if (e.key.startsWith('Arrow') && ORG.list.length) {             // move the selection
    e.preventDefault();
    const cur = ORG.list.findIndex((x) => x.id === ORG.anchor), cols = Math.max(1, Math.round($('#org-grid').clientWidth / (ORG.size + 28)));
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[e.key];
    const n = clamp((cur < 0 ? 0 : cur) + step, 0, ORG.list.length - 1);
    ORG.anchor = ORG.list[n].id; ORG.sel = new Set([ORG.anchor]); markOrgSel(); orgScrollTo(ORG.anchor);
  }
}
// Done: build the new page order into a fresh copy of the PDF; the annotations move with their pages
async function applyOrganizer() {
  if (!ORG.on) return true;
  if (orgSig(ORG.list) === ORG.start) { closeOrganizer(); return true; }
  const cur = ORG.list.findIndex((e) => ORG.sel.has(e.id));
  return rebuildPages(ORG.list, Math.max(0, cur), () => closeOrganizer());
}
// Turn the page being viewed (the ↺ ↻ buttons at the bottom right)
async function turnCurrentPage(dir) {
  if (!S.pdf || ORG.on || FORM.on) return;
  if (S.editor) commitEditor();
  const cur = currentPage();
  const list = S.pages.map((pg) => ({ src: 'doc', i: pg.index, w: pg.w, h: pg.h, rot: 0 }));
  list[cur].rot = (dir + 4) % 4;
  await rebuildPages(list, cur, null, `Page ${cur + 1} turned ${dir > 0 ? 'right' : 'left'}. Ctrl+Z turns it back.`);
}
// Build the clean copy of the PDF from a page list (order, added, turned pages); annotations follow their pages
async function rebuildPages(list, goTo, before = null, doneMsg = '') {
  const P = PDFLib;
  busy(true, 'Arranging pages…');
  try {
    let base;
    const src = await currentBytes();             // with the form answers written in
    try { base = await P.PDFDocument.load(src, { updateMetadata: false }); }
    catch (e) { throw new Error(/encrypt/i.test(e.message) ? 'This PDF is protected (encrypted), so its pages can\'t be rearranged.' : e.message); }
    const out = await P.PDFDocument.create({ updateMetadata: false });
    const docs = new Map([['doc', base]]);
    for (const e of list) if (e.src === 'ext' && !docs.has('x' + e.ext)) docs.set('x' + e.ext, await P.PDFDocument.load(ORG.ext.get(e.ext).bytes, { updateMetadata: false, ignoreEncryption: false }));
    // copy each source's pages once in one go (shared fonts and pictures stay shared); repeats are copied separately
    const firstCopy = new Map(), seen = new Set();
    for (const [skey, doc] of docs) {
      const idx = [...new Set(list.filter((e) => (e.src === 'doc' ? 'doc' : 'x' + e.ext) === skey && e.src !== 'blank').map((e) => e.i))];
      const pages = await out.copyPages(doc, idx);
      idx.forEach((i, n) => firstCopy.set(skey + ':' + i, pages[n]));
    }
    for (const e of list) {
      if (e.src === 'blank') { out.addPage([e.w, e.h]); continue; }
      const skey = e.src === 'doc' ? 'doc' : 'x' + e.ext, k = skey + ':' + e.i;
      let page;
      if (!seen.has(k)) { seen.add(k); page = firstCopy.get(k); }
      else page = (await out.copyPages(docs.get(skey), [e.i]))[0];
      if (e.rot) page.setRotation(P.degrees((page.getRotation().angle + 90 * e.rot) % 360));
      out.addPage(page);
    }
    keepForm(base, out);
    for (const [get, set] of [['getTitle', 'setTitle'], ['getAuthor', 'setAuthor'], ['getSubject', 'setSubject'], ['getCreator', 'setCreator']]) {
      try { const v = base[get](); if (v) out[set](v); } catch (e) { /* ignore */ }
    }
    try { const kw = base.getKeywords(); if (kw) out.setKeywords([kw]); } catch (e) { /* ignore */ }
    const bytes = await out.save({ useObjectStreams: false });
    // annotations follow their page; a duplicated page gets its own copy
    const undoEntry = { doc: src, items: JSON.stringify(S.items), bm: JSON.stringify(S.bm), bmT: S.bmTouched };
    const old = JSON.parse(undoEntry.items), items = [], used = new Set();
    list.forEach((e, n) => {
      if (e.src !== 'doc') return;
      const again = used.has(e.i); used.add(e.i);
      for (const it of old) if (it.page === e.i) {
        const c = again ? { ...JSON.parse(JSON.stringify(it)), id: S.nextId++ } : JSON.parse(JSON.stringify(it));
        c.page = n;
        if (e.rot) turnItemWithPage(c, e.rot, S.pages[e.i].w, S.pages[e.i].h);    // annotations turn with their page
        items.push(c);
      }
    });
    const n = list.length, gone = old.length - old.filter((it) => used.has(it.page)).length;
    before?.();
    remapBookmarks(list);                          // the new file has no outline of its own: written from S.bm when saved
    await loadBaseBytes(bytes, items);
    renderBookmarks();
    S.undo.push(undoEntry); S.redo = [];
    goToPage(goTo);
    if (doneMsg) { status(doneMsg, 5000); return true; }
    status(`Pages arranged: ${n} page${n === 1 ? '' : 's'}` + (gone ? ` (${gone} annotation${gone === 1 ? '' : 's'} on removed pages went with them)` : '') +
           '. Ctrl+Z puts them back. Save to keep the change.', 8000);
    return true;
  } catch (e) {
    console.error(e);
    alert('Could not change the pages:\n' + e.message);
    return false;
  } finally { busy(false); }
}
// Copying pages copies their form fields but not the form they belong to, which leaves them dead in other
// programs. Gather the copied fields into a form again, with the original's fonts and text settings.
function keepForm(base, out) {
  const P = PDFLib, ctx = out.context, N = (n) => P.PDFName.of(n);
  const roots = new Map();
  for (const page of out.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      let r = annots.get(i), d = ctx.lookup(r);
      if (!(r instanceof P.PDFRef) || !(d instanceof P.PDFDict) || d.get(N('Subtype')) !== N('Widget')) continue;
      d.set(N('P'), page.ref);                            // the widget's own page: the copy still names the page it came from
      for (let k = 0; k < 32; k++) {                      // up to the top field (a field can have parts on several pages)
        const par = d.get(N('Parent'));
        if (!(par instanceof P.PDFRef) || !(ctx.lookup(par) instanceof P.PDFDict)) break;
        r = par; d = ctx.lookup(par);
      }
      roots.set(r.tag, r);
    }
  }
  if (!roots.size) return;
  const form = ctx.obj({ Fields: [...roots.values()] });
  const old = base.catalog.lookupMaybe(N('AcroForm'), P.PDFDict);
  if (old) {
    const copier = P.PDFObjectCopier.for(base.context, ctx);
    for (const k of ['DA', 'DR', 'Q', 'NeedAppearances']) { const v = old.get(N(k)); if (v) form.set(N(k), copier.copy(v)); }
    // the order totals are worked out in (Acrobat and the script sandbox only recalculate fields listed here):
    // the copies are new objects, so find each listed field again by its full name
    const co = old.lookupMaybe(N('CO'), P.PDFArray);
    if (co) {
      const fullName = (c, d) => {
        const parts = [];
        for (let k = 0; d instanceof P.PDFDict && k < 32; k++) {
          const t = d.lookup(N('T')); if (t) parts.unshift(t.decodeText ? t.decodeText() : String(t));
          d = c.lookup(d.get(N('Parent')));
        }
        return parts.join('.');
      };
      const byName = new Map();
      const walk = (r, k = 0) => {                            // every field under the copied top fields
        const d = ctx.lookup(r); if (!(d instanceof P.PDFDict) || k > 32) return;
        if (d.get(N('T'))) byName.set(fullName(ctx, d), r);
        const kids = d.lookupMaybe(N('Kids'), P.PDFArray);
        if (kids) for (let i = 0; i < kids.size(); i++) walk(kids.get(i), k + 1);
      };
      for (const r of roots.values()) walk(r);
      const order = [];
      for (let i = 0; i < co.size(); i++) { const r = byName.get(fullName(base.context, base.context.lookup(co.get(i)))); if (r) order.push(r); }
      if (order.length) form.set(N('CO'), ctx.obj(order));
    }
  }
  out.catalog.set(N('AcroForm'), ctx.register(form));
}
// show a new clean copy of the document (page changes, or undoing them), keeping the zoom
async function loadBaseBytes(bytes, items) {
  const token = ++S.docToken;
  const pdf = await S.pdfjs.getDocument(docParams(bytes.slice())).promise;
  if (token !== S.docToken) { closeDoc(pdf); return; }
  if (S.pdf) closeDoc(S.pdf);
  Object.assign(S, { pdf, baseBytes: bytes, items, selected: new Set(), dirty: true });
  S.nextId = Math.max(S.nextId, items.reduce((m, it) => Math.max(m, it.id || 0), 0) + 1);
  await buildPages();
  buildThumbs();
  setZoom(S.zoom);
  renderAllAnnots();
  updateTitle();
  if (S.list?.length) updateFileSwitcher();
  await loadFormFields();
}
async function restoreDocState(entry, pushTo) {
  pushTo.push({ doc: await currentBytes(), items: JSON.stringify(S.items), bm: JSON.stringify(S.bm), bmT: S.bmTouched });
  const cur = currentPage();
  if (entry.bm !== undefined) { S.bm = JSON.parse(entry.bm); S.bmTouched = entry.bmT ?? true; }
  await loadBaseBytes(entry.doc, JSON.parse(entry.items));
  renderBookmarks();
  goToPage(Math.min(cur, S.pages.length - 1));
}

/* ============================== OCR: the words on scanned pages ============================== */
// Tesseract reads a picture of each page (in a worker, on this computer) and the words go into the PDF as
// invisible text lying exactly over the printed ones, as Adobe's "Recognize text" does: the page looks the
// same, but Find, selecting, copying and Edit text work. It becomes part of the file (Ctrl+Z takes it out).
const OCR = { worker: null, ready: null, jobs: new Map(), next: 1, running: false, cancel: false };
const OCR_MIN_CHARS = 10;                  // fewer letters than this on a page: it counts as a scan with no text yet
function ocrWorker() {
  if (OCR.ready) return OCR.ready;
  OCR.ready = (async () => {
    const [url, wasm, lang] = await Promise.all([blobUrl('ocr-worker.js', 'text/javascript'), resource('ocr.wasm'), resource('eng.traineddata')]);
    resCache.delete('ocr.wasm'); resCache.delete('eng.traineddata');     // the worker keeps its own copy
    const w = new Worker(url);
    w.onmessage = ({ data }) => {
      const j = OCR.jobs.get(data.id);
      if (!j) return;
      OCR.jobs.delete(data.id);
      if (data.error) j.fail(new Error(data.error)); else j.ok(data);
    };
    w.onerror = (e) => { e.preventDefault?.(); ocrStop(new Error(e.message || 'The text reader stopped')); };
    OCR.worker = w;
    await ocrCall({ init: true, wasm, lang }, [wasm.buffer, lang.buffer]);
    return w;
  })();
  OCR.ready.catch(() => ocrStop());
  return OCR.ready;
}
function ocrCall(msg, transfer = []) {
  const id = OCR.next++;
  return new Promise((ok, fail) => { OCR.jobs.set(id, { ok, fail }); OCR.worker.postMessage({ ...msg, id }, transfer); });
}
function ocrStop(err = new Error('cancelled')) {    // a page can't be interrupted half-way: the worker goes, and starts again next time
  OCR.worker?.terminate();
  OCR.worker = null; OCR.ready = null;
  for (const j of OCR.jobs.values()) j.fail(err);
  OCR.jobs.clear();
}
async function pageLetters(pi) { return (await pageFindText(pi)).s.replace(/\s/g, '').length; }
// a picture of page pi for the reader: 300 dpi, page furniture (fields, comments) left out, turned by rot
async function ocrPicture(pi, rot, dpi = 300) {
  const page = S.pages[pi].proxy;
  const one = page.getViewport({ scale: 1 });
  const scale = (dpi / 72) * Math.min(1, 6000 / (Math.max(one.width, one.height) * dpi / 72), Math.sqrt(36e6 / (one.width * one.height * (dpi / 72) ** 2)));
  const vp = page.getViewport({ scale, rotation: (page.rotate + rot) % 360 });
  const c = document.createElement('canvas');
  c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const g = c.getContext('2d', { alpha: false });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  try {
    await page.render({ canvasContext: g, viewport: vp, annotationMode: S.pdfjs.AnnotationMode.DISABLE }).promise;
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
    return { png: new Uint8Array(await blob.arrayBuffer()), vp, dpi: Math.round(72 * scale) };
  } finally { c.width = c.height = 0; }
}
// Tesseract's table: lines (level 4) holding words (level 5), in picture pixels (times k)
function ocrLines(tsv, k = 1) {
  const lines = new Map();
  for (const row of tsv.split('\n')) {
    const c = row.split('\t');
    if (c.length < 12) continue;
    const key = c.slice(1, 5).join('.'), box = { x: c[6] * k, y: c[7] * k, w: c[8] * k, h: c[9] * k };
    if (c[0] === '4') lines.set(key, { ...box, words: [] });
    else if (c[0] === '5') {
      const t = c.slice(11).join(' ').trim();
      if (t && box.w > 0 && box.h > 0) lines.get(key)?.words.push({ ...box, t, conf: +c[10] });
    }
  }
  return [...lines.values()].filter((l) => l.words.length);
}
function ocrKeep(lines) {                   // without dust, and without short bits the reader doubts
  return lines.map((l) => ({ ...l, words: l.words.filter(({ t, conf }) => {
    const specks = (!/[\p{L}\p{N}&]/u.test(t)) || (t.length === 1 && /\p{L}/u.test(t) && !/[aAI]/.test(t) && conf < 50);   // dust and lines read as | : i
    const unsure = conf < 20 && [...t.matchAll(/[\p{L}\p{N}]/gu)].length < 3;     // a doubtful real word still helps Find: keep it
    return !specks && !unsure;
  }) })).filter((l) => l.words.length);
}
function ocrScore(lines) {                  // letters read with confidence: how well a way up worked
  let good = 0, all = 0, sum = 0;
  for (const l of lines) for (const w of l.words) { all += w.t.length; sum += w.conf * w.t.length; if (w.conf >= 70) good += w.t.length; }
  return { good, all, mean: all ? sum / all : 0, ok: good >= 40 && good >= all * 0.6 };
}
// A poor scan reads differently at different sizes (a faint t can come out as l, or vanish). A second
// reading at another size, word by word, keeps whichever the reader is surer of.
function ocrMerge(a, b) {
  const bw = b.flatMap((l) => l.words);
  for (const l of a) for (const w of l.words) {
    let best = null, bo = 0;
    for (const v of bw) {
      const ix = Math.max(0, Math.min(w.x + w.w, v.x + v.w) - Math.max(w.x, v.x)), iy = Math.max(0, Math.min(w.y + w.h, v.y + v.h) - Math.max(w.y, v.y));
      const i = ix * iy, o = i / (w.w * w.h + v.w * v.h - i);
      if (o > bo) { bo = o; best = v; }
    }
    if (best && bo > 0.5 && best.conf > w.conf + 5) { w.t = best.t; w.conf = best.conf; }
  }
}
async function ocrRead(pi, rot, dpi, k) {
  const pic = await ocrPicture(pi, rot, dpi);
  const { tsv } = await ocrCall({ png: pic.png, dpi: pic.dpi }, [pic.png.buffer]);
  return { raw: ocrLines(tsv, k ? k(pic.vp) : 1), vp: pic.vp };
}
async function ocrPage(pi) {
  let best = null;
  for (const rot of [0, 90, 270, 180]) {     // sideways or upside-down scans: try the other ways up when the first reads badly
    if (OCR.cancel) return best;
    const r = await ocrRead(pi, rot, 300), lines = ocrKeep(r.raw), score = ocrScore(lines);
    if (!best || score.good > best.score.good) best = { ...r, lines, score, rot };
    if (score.ok || (rot === 0 && score.all < 15)) break;      // fine, or next to nothing to read on this page
  }
  if (best && !OCR.cancel && best.score.all >= 15 && best.score.mean < 90) {
    const again = await ocrRead(pi, best.rot, 400, (vp) => best.vp.scale / vp.scale);
    ocrMerge(best.raw, again.raw);
    best.lines = ocrKeep(best.raw);
  }
  return best;
}
// the words as invisible text: each one placed over its picture and stretched to the same width
async function ocrWrite(bytes, results) {
  const P = PDFLib, N = P.PDFName.of;
  const doc = await P.PDFDocument.load(bytes, { updateMetadata: false });
  const font = await doc.embedFont(P.StandardFonts.Helvetica), chars = new Set(font.getCharacterSet());
  const SUBS = { 'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl', '\u2212': '-', '\u2010': '-', '\u2011': '-' };
  const clean = (t) => [...t].map((ch) => SUBS[ch] ?? (chars.has(ch.codePointAt(0)) ? ch : '?')).join('');
  const pages = doc.getPages(), r2 = (v) => Math.round(v * 100) / 100;
  let words = 0;
  for (const [pi, { lines, vp }] of results) {
    const page = pages[pi];
    if (!page || !lines.length) continue;
    page.node.normalize();
    const fname = page.node.newFontDictionary('QPOCR', font.ref);
    const ops = [P.pushGraphicsState(), P.beginText(), P.setTextRenderingMode(P.TextRenderingMode.Invisible)];
    for (const L of lines) {
      const fsPx = L.h / 1.12, base = L.y + L.h - 0.2 * fsPx;   // Tesseract gives boxes, not baselines: a usual descender
      L.words.forEach((w, k) => {
        const text = clean(w.t);
        const p0 = vp.convertToPdfPoint(w.x, base), p1 = vp.convertToPdfPoint(w.x + w.w, base), pu = vp.convertToPdfPoint(w.x, base - fsPx);
        const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), size = Math.hypot(pu[0] - p0[0], pu[1] - p0[1]);
        const units = font.widthOfTextAtSize(text, 1);
        if (!len || !size || !units) return;
        const u = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len], v = [(pu[0] - p0[0]) / size, (pu[1] - p0[1]) / size];
        ops.push(P.setTextMatrix(r2(u[0]) || 0, r2(u[1]) || 0, r2(v[0]) || 0, r2(v[1]) || 0, r2(p0[0]), r2(p0[1])),
                 P.setFontAndSize(fname, r2(size)), P.setCharacterSqueeze(r2(100 * len / (size * units))),
                 P.showText(font.encodeText(k < L.words.length - 1 ? text + ' ' : text)));
        words++;
      });
    }
    ops.push(P.endText(), P.popGraphicsState());
    page.pushOperators(...ops);
  }
  if (!words) return { words: 0 };
  return { words, bytes: await doc.save({ useObjectStreams: false }) };
}
async function ocrPlan() {                   // how many pages have no text yet
  const scans = [];
  for (let pi = 0; pi < S.pages.length; pi++) if (await pageLetters(pi) < OCR_MIN_CHARS) scans.push(pi);
  return scans;
}
function openOcr() {
  if (!S.pdf) return;
  if (ORG.on || FORM.on) { status(`Finish ${ORG.on ? 'arranging pages' : 'preparing the form'} first (Done or Cancel at the top right), then use OCR.`, 6000); return; }
  if (OCR.running) return;
  const d = $('#dlg-ocr'), cur = currentPage(), pdf = S.pdf;
  let scans = null;
  $('#ocr-this-lbl').textContent = `This page only (page ${cur + 1})`;
  $('#ocr-scan-lbl').textContent = 'Scanned pages with no text yet (counting…)';
  d.querySelector('input[value="scan"]').checked = true;
  $('#ocr-choose').style.display = ''; $('#ocr-prog').style.display = 'none';
  $('#ocr-ok').style.display = ''; $('#ocr-ok').disabled = false; $('#ocr-cancel').textContent = 'Cancel';
  ocrPlan().then((s) => {
    if (S.pdf !== pdf) return;
    scans = s;
    const n = S.pages.length;
    $('#ocr-scan-lbl').textContent = !s.length ? 'Scanned pages with no text yet: none, every page already has text'
      : s.length === n ? (n === 1 ? 'The page (it has no text yet)' : `All ${n} pages (none has text yet)`) : `Scanned pages with no text yet: ${s.length} of ${n}`;
    if (!s.length) d.querySelector('input[value="this"]').checked = true;
  });
  ocrWorker().catch(() => {});                 // get the reader ready while the choice is made
  $('#ocr-ok').onclick = async () => {
    const which = d.querySelector('input[name="ocr-which"]:checked').value;
    if (which === 'scan' && !scans) { $('#ocr-scan-lbl').textContent = 'Scanned pages with no text yet (still counting…)'; scans = await ocrPlan(); }
    const list = which === 'all' ? S.pages.map((p, i) => i) : which === 'this' ? [cur] : scans;
    if (!list.length) { d.querySelector('input[value="this"]').checked = true; return; }
    runOcr(list, d);
  };
  $('#ocr-cancel').onclick = () => { if (OCR.running) { OCR.cancel = true; ocrStop(); } else d.close(); };
  d.oncancel = (e) => { if (OCR.running) { e.preventDefault(); OCR.cancel = true; ocrStop(); } };
  d.showModal();
}
async function runOcr(list, d) {
  const token = S.docToken, pdf = S.pdf, t0 = Date.now();
  const bar = $('#ocr-bar i'), msg = $('#ocr-msg');
  const show = (done, text) => { bar.style.width = (100 * done / list.length).toFixed(1) + '%'; msg.textContent = text; };
  Object.assign(OCR, { running: true, cancel: false });
  $('#ocr-choose').style.display = 'none'; $('#ocr-prog').style.display = ''; $('#ocr-ok').style.display = 'none';
  const results = new Map();
  let failed = null;
  try {
    show(0, 'Starting the text reader…');
    await ocrWorker();
    for (let k = 0; k < list.length; k++) {
      if (OCR.cancel) break;
      const left = k ? Math.round((Date.now() - t0) / k * (list.length - k) / 1000) : 0;
      show(k, `Reading page ${list[k] + 1}` + (list.length > 1 ? ` (${k + 1} of ${list.length})` : '') + '…' + (left > 5 ? ` about ${left < 90 ? left + ' s' : Math.round(left / 60) + ' min'} left` : ''));
      const r = await ocrPage(list[k]);
      if (r) results.set(list[k], r);
    }
  } catch (e) { if (!OCR.cancel) { failed = e; console.error(e); } }
  OCR.running = false;
  if (S.pdf !== pdf || token !== S.docToken) { d.close(); return; }    // the file was closed or changed meanwhile
  if (failed) { d.close(); alert('The text reader stopped:\n' + failed.message); return; }
  if (OCR.cancel && !results.size) { d.close(); status('OCR cancelled: nothing changed.', 4000); return; }
  show(list.length, 'Adding the text to the PDF…');
  try {
    const src = await currentBytes();
    const out = await ocrWrite(src, results);
    d.close();
    if (!out.words) { toast('No words found', 'These pages look blank or are pictures without text', 4000, true); return; }
    const undoEntry = { doc: src, items: JSON.stringify(S.items), bm: JSON.stringify(S.bm), bmT: S.bmTouched };
    const page = currentPage(), items = S.items;
    await loadBaseBytes(out.bytes, items);
    S.undo.push(undoEntry); S.redo = [];
    goToPage(page);
    const n = results.size;
    toast(`🔎 Text recognised on ${n} page${n === 1 ? '' : 's'}`, `${out.words} words · Find, select and copy now work${OCR.cancel ? ' (stopped early: the pages read so far)' : ''}`, 5000);
    status('OCR added the words as hidden text under the page pictures. Check names and numbers that matter: scans can be misread. Ctrl+Z takes it out; save to keep it.', 9000);
    if ($('#find').classList.contains('on') && $('#find-input').value) runFind($('#find-input').value);
  } catch (e) {
    d.close(); console.error(e);
    alert('Could not add the text to this PDF:\n' + e.message);
  }
}
async function ocrHint(token) {              // just opened a scan: say there's OCR
  const n = Math.min(3, S.pages.length);
  for (let pi = 0; pi < n; pi++) if (await pageLetters(pi) >= OCR_MIN_CHARS) return;
  if (token !== S.docToken) return;
  if (S.fromPictures) toast(`📄 Made a PDF from ${S.fromPictures === 1 ? 'the picture' : S.fromPictures + ' pictures'}`, 'OCR (top bar) reads the words · Save keeps it as a PDF', 6500);
  else toast('This PDF looks like a scan', 'OCR (top bar) reads its words so you can find and copy them', 6000);
}

/* ============================== Shrink: a smaller file for email ============================== */
// Big PDFs are nearly always big pictures: scans and photos at far more detail than a screen or a printer
// needs. Each picture is scaled down to the chosen detail (dots per inch at full-page size) and saved as a
// JPEG at the chosen quality; qpdf then packs the rest tightly. Text, fields and drawings stay as they are.
const SHRINK_LEVELS = {
  light: { dpi: 200, q: 0.8, label: 'A little smaller', note: 'pictures stay sharp' },
  email: { dpi: 150, q: 0.7, label: 'Good for email', note: 'looks the same on screen and printed' },
  small: { dpi: 110, q: 0.55, label: 'Smaller', note: 'scanned text still easy to read' },
  tiny: { dpi: 80, q: 0.45, label: 'Smallest', note: 'pictures get soft; small print can blur' },
};
const fmtSize = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
async function inflate(bytes) { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); }
function unpredictPng(raw, bpp, rowLen, h) {    // PNG row filters (PDF Predictor 10-15)
  const out = new Uint8Array(rowLen * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (rowLen + 1)], src = y * (rowLen + 1) + 1, o = y * rowLen;
    for (let x = 0; x < rowLen; x++) {
      const a = x >= bpp ? out[o + x - bpp] : 0, b = y ? out[o - rowLen + x] : 0, c = x >= bpp && y ? out[o - rowLen + x - bpp] : 0;
      let v = raw[src + x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      out[o + x] = v;
    }
  }
  return out;
}
function imageColours(ctx, cs) {                // 1 (grey) or 3 (RGB) colour parts, or 0 for kinds left alone
  const P = PDFLib, N = P.PDFName.of;
  cs = ctx.lookup(cs);
  if (cs === N('DeviceGray')) return 1;
  if (cs === N('DeviceRGB')) return 3;
  if (cs instanceof P.PDFArray && cs.size()) {
    const kind = ctx.lookup(cs.get(0));
    if (kind === N('CalGray')) return 1;
    if (kind === N('CalRGB')) return 3;
    if (kind === N('ICCBased')) { const n = ctx.lookup(cs.get(1))?.dict?.lookup(N('N')); const v = n?.asNumber?.(); return v === 1 || v === 3 ? v : 0; }
  }
  return 0;
}
async function shrinkImages(doc, lvl, progress) {
  const P = PDFLib, N = P.PDFName.of, ctx = doc.context;
  const longest = Math.max(...doc.getPages().map((p) => { const { width, height } = p.getSize(); return Math.max(width, height); }));
  const maxDim = Math.round(lvl.dpi * longest / 72);   // a picture covering the biggest page at the chosen detail
  const images = [], masks = new Set();
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof P.PDFRawStream) || obj.dict.get(N('Subtype')) !== N('Image')) continue;
    images.push([ref, obj]);
    for (const k of ['SMask', 'Mask']) { const m = obj.dict.get(N(k)); if (m instanceof P.PDFRef) masks.add(m.tag); }
  }
  let changed = 0;
  for (let i = 0; i < images.length; i++) {
    progress(i, images.length);
    const [ref, s] = images[i], d = s.dict, num = (k) => d.lookup(N(k))?.asNumber?.();
    try {
      if (masks.has(ref.tag) || s.contents.length < 20000 || d.lookup(N('ImageMask')) === P.PDFBool.True || d.get(N('Decode')) ||
          d.lookup(N('Mask')) instanceof P.PDFArray || num('BitsPerComponent') !== 8) continue;
      let filter = d.lookup(N('Filter'));
      if (filter instanceof P.PDFArray) filter = filter.size() === 1 ? ctx.lookup(filter.get(0)) : null;
      const w = num('Width'), h = num('Height'), colours = imageColours(ctx, d.get(N('ColorSpace')));
      if (!w || !h || !colours || (filter !== undefined && filter !== N('DCTDecode') && filter !== N('FlateDecode'))) continue;   // none: plain pixels
      const f = Math.min(1, maxDim / Math.max(w, h)), nw = Math.max(1, Math.round(w * f)), nh = Math.max(1, Math.round(h * f));
      const opts = { resizeWidth: nw, resizeHeight: nh, resizeQuality: 'high' };
      let bmp;
      if (filter === N('DCTDecode')) bmp = await createImageBitmap(new Blob([s.contents], { type: 'image/jpeg' }), opts);
      else {
        let raw = filter ? await inflate(s.contents) : s.contents;
        const parms = ctx.lookup(d.get(N('DecodeParms'))), pred = parms?.lookup?.(N('Predictor'))?.asNumber?.() || 1;
        if (pred === 2) continue;                       // TIFF predictor: rare, left alone
        if (pred >= 10) raw = unpredictPng(raw, colours, w * colours, h);
        if (raw.length < w * h * colours) continue;
        const rgba = new Uint8ClampedArray(w * h * 4);
        for (let p = 0, q = 0; p < w * h; p++, q += colours) {
          rgba[p * 4] = raw[q]; rgba[p * 4 + 1] = raw[colours === 3 ? q + 1 : q]; rgba[p * 4 + 2] = raw[colours === 3 ? q + 2 : q]; rgba[p * 4 + 3] = 255;
        }
        bmp = await createImageBitmap(new ImageData(rgba, w, h), opts);
      }
      const c = document.createElement('canvas');
      c.width = nw; c.height = nh;
      const g = c.getContext('2d', { alpha: false });
      g.fillStyle = '#fff'; g.fillRect(0, 0, nw, nh); g.drawImage(bmp, 0, 0);
      bmp.close();
      const jpg = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, 'image/jpeg', lvl.q))).arrayBuffer());
      c.width = c.height = 0;
      if (jpg.length > s.contents.length * 0.9) continue;          // not worth losing quality for
      const nd = ctx.obj({});
      for (const [k, v] of d.entries()) if (!['Filter', 'DecodeParms', 'Length', 'Width', 'Height', 'ColorSpace', 'BitsPerComponent'].includes(k.asString().slice(1))) nd.set(k, v);
      nd.set(N('Filter'), N('DCTDecode')); nd.set(N('Width'), P.PDFNumber.of(nw)); nd.set(N('Height'), P.PDFNumber.of(nh));
      nd.set(N('ColorSpace'), N('DeviceRGB')); nd.set(N('BitsPerComponent'), P.PDFNumber.of(8));
      ctx.assign(ref, P.PDFRawStream.of(nd, jpg));
      changed++;
    } catch (e) { console.warn('Left a picture as it was', e); }
    if (i % 4 === 3) await sleep(0);
  }
  return { images: images.length, changed };
}
async function shrinkBytes(src, lvl, progress) {
  const doc = await PDFLib.PDFDocument.load(src, { updateMetadata: false });
  const r = await shrinkImages(doc, lvl, progress);
  progress(1, 1, 'Packing the file…');
  let best = await doc.save({ useObjectStreams: true });
  try {                                          // qpdf: drops leftovers, packs the rest as tightly as it goes
    const q = await qpdf(['--object-streams=generate', '--recompress-flate', '--compression-level=9', '/in.pdf', '/out.pdf'], best);
    if (q.bytes && q.bytes.length < best.length) best = q.bytes;
  } catch (e) { console.warn(e); }
  return { ...r, bytes: best };
}
function openShrink() {
  if (!S.pdf) return;
  if (ORG.on || FORM.on) { status(`Finish ${ORG.on ? 'arranging pages' : 'preparing the form'} first (Done or Cancel at the top right), then shrink.`, 6000); return; }
  const d = $('#dlg-shrink'), size = S.baseBytes.length;
  $('#sh-now').textContent = `This PDF is ${fmtSize(size)}.` + (size > 20e6 ? ' Outlook and Gmail take attachments up to about 20–25 MB.' : '');
  $('#sh-levels').innerHTML = Object.entries(SHRINK_LEVELS).map(([k, l]) =>
    `<label class="sh-opt"><input type="radio" name="sh-level" value="${k}"${k === 'email' ? ' checked' : ''}> <span><b>${l.label}</b> <span class="sh-hint">${l.note}</span></span></label>`).join('');
  $('#sh-choose').style.display = ''; $('#sh-prog').style.display = 'none'; $('#sh-ok').style.display = ''; $('#sh-cancel').disabled = false;
  $('#sh-ok').onclick = () => runShrink(d, SHRINK_LEVELS[d.querySelector('input[name="sh-level"]:checked').value]);
  $('#sh-cancel').onclick = () => d.close();
  d.oncancel = (e) => { if ($('#sh-cancel').disabled) e.preventDefault(); };
  d.showModal();
}
async function runShrink(d, lvl) {
  const token = S.docToken, pdf = S.pdf, bar = $('#sh-bar i'), msg = $('#sh-msg');
  $('#sh-choose').style.display = 'none'; $('#sh-prog').style.display = ''; $('#sh-ok').style.display = 'none'; $('#sh-cancel').disabled = true;
  const progress = (i, n, text) => { bar.style.width = (100 * i / Math.max(1, n)).toFixed(1) + '%'; msg.textContent = text || `Shrinking pictures… ${i + 1} of ${n}`; };
  progress(0, 1, 'Looking at the pictures…');
  try {
    const src = await currentBytes(), before = S.baseBytes.length;
    const r = await shrinkBytes(src, lvl, progress);
    d.close();
    if (S.pdf !== pdf || token !== S.docToken) return;
    if (before - r.bytes.length < Math.max(before * 0.05, 50e3)) {      // a few percent or a few KB: not worth a change
      toast('Already about as small as it gets', r.images ? 'its pictures are already compact' : 'it has no big pictures to shrink', 4500, true);
      return;
    }
    const undoEntry = { doc: src, items: JSON.stringify(S.items), bm: JSON.stringify(S.bm), bmT: S.bmTouched };
    const page = currentPage();
    await loadBaseBytes(r.bytes, S.items);
    S.undo.push(undoEntry); S.redo = [];
    goToPage(page);
    toast(`📦 ${fmtSize(before)} → ${fmtSize(r.bytes.length)}`, `${Math.round(100 - 100 * r.bytes.length / before)}% smaller · ${r.changed} picture${r.changed === 1 ? '' : 's'} shrunk`, 6000);
    status('Look over the pages: Ctrl+Z puts the full quality back. Save as keeps the original file as it was.', 10000);
  } catch (e) {
    d.close(); console.error(e);
    alert('Could not shrink this PDF:\n' + e.message);
  }
}

/* ============================== Export: pages as pictures, or the text ============================== */
// Pictures are drawn from the file as it would be saved (markups, header & footer and form answers in),
// the same way Print draws them. Several pictures go into a folder you pick, or one ZIP file. Text comes
// from the PDF's own text (or the OCR text), line by line, for pasting into an email or document.
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function zipFiles(files) {                       // [{ name, bytes }] -> a ZIP (stored: pictures don't compress further)
  const enc = new TextEncoder(), parts = [], dir = [];
  let off = 0;
  const now = new Date(), dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)), dd = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate());
  for (const f of files) {
    const name = enc.encode(f.name), crc = crc32(f.bytes), n = f.bytes.length;
    const h = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, dt, 2], [12, dd, 2], [14, crc, 4], [18, n, 4], [22, n, 4], [26, name.length, 2], [28, 0, 2]]
      .forEach(([o, v, s]) => (s === 4 ? h.setUint32(o, v, true) : h.setUint16(o, v, true)));
    const c = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, dt, 2], [14, dd, 2], [16, crc, 4], [20, n, 4], [24, n, 4], [28, name.length, 2],
     [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, off, 4]].forEach(([o, v, s]) => (s === 4 ? c.setUint32(o, v, true) : c.setUint16(o, v, true)));
    parts.push(new Uint8Array(h.buffer), name, f.bytes); dir.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + n;
  }
  const size = dir.reduce((s, p) => s + p.length, 0), e = new DataView(new ArrayBuffer(22));
  [[0, 0x06054b50, 4], [8, files.length, 2], [10, files.length, 2], [12, size, 4], [16, off, 4]].forEach(([o, v, s]) => (s === 4 ? e.setUint32(o, v, true) : e.setUint16(o, v, true)));
  return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: 'application/zip' });
}
async function saveBlob(blob, name, desc, mime, ext) {   // Save dialog where Edge has one, else Downloads; false if cancelled
  if (window.showSaveFilePicker) {
    try {
      const h = await window.showSaveFilePicker({ suggestedName: name, types: [{ description: desc, accept: { [mime]: [ext] } }] });
      await writeFile(h, blob);
      return h.name;
    } catch (e) {
      if (e.name === 'AbortError') return false;
      if (e.name === 'QuotaExceededError' || e.name === 'NoModificationAllowedError' || e.name === 'NotReadableError') { alert(saveError(e, 'Not saved')); return false; }
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return name + ' (to your Downloads folder)';
}
// one page's text, a line per line. hide: boxes (PDF space) whose letters are left out (Whiteout, Redact);
// edits: [box, new words] for edited lines, whose words take the old ones' place, so the reading order stays the same
async function pageText(pdf, i, hide = [], edits = []) {
  const tc = await (await pdf.getPage(i + 1)).getTextContent();
  const inBox = (r, x, y) => x >= r[0] - 1 && x <= r[2] + 1 && y >= r[1] - 1 && y <= r[3] + 1;
  const used = new Set();
  let s = '';
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    const m = it.transform, h = Math.hypot(m[2], m[3]) || 1, n = Math.max(1, it.str.length), sc = Math.hypot(m[0], m[1]) || 1;
    const ux = m[0] / sc, uy = m[1] / sc, cw = (it.width || 0) / n;
    const at = (d) => [m[4] + ux * d - uy * h * 0.35, m[5] + uy * d + ux * h * 0.35];
    let str = it.str;
    if (edits.length && str.trim()) {
      const e = edits.findIndex(([r]) => inBox(r, ...at((it.width || 0) / 2)));
      if (e >= 0) { str = used.has(e) ? '' : edits[e][1]; used.add(e); }
    }
    if (hide.length && str === it.str && str.trim()) {
      str = [...str].map((ch, k) => (hide.some((r) => inBox(r, ...at(cw * (k + 0.5)))) ? '' : ch)).join('');
    }
    s += str; if (it.hasEOL) s += '\n';
  }
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const baseName = () => (S.fileName || 'document.pdf').replace(/\.pdf$/i, '');
function openExport() {
  if (!S.pdf) return;
  if (ORG.on || FORM.on) { status(`Finish ${ORG.on ? 'arranging pages' : 'preparing the form'} first (Done or Cancel at the top right), then export.`, 6000); return; }
  const d = $('#dlg-export'), n = S.pages.length, cur = currentPage();
  $('#ex-this-lbl').textContent = `This page (page ${cur + 1})`;
  $('#ex-all-lbl').textContent = n === 1 ? 'The page' : `All ${n} pages`;
  d.querySelector('input[name="ex-pages"][value="this"]').checked = true;
  $('#ex-list').value = ''; $('#ex-err').textContent = '';
  const which = () => d.querySelector('input[name="ex-kind"]:checked').value;
  const pages = () => {
    const w = d.querySelector('input[name="ex-pages"]:checked').value;
    if (w === 'this') return [cur];
    if (w === 'all') return S.pages.map((p, i) => i);
    const r = parsePages($('#ex-list').value, n);
    return r instanceof Set ? [...r].sort((a, b) => a - b) : r;
  };
  const refresh = () => {
    const pics = which() !== 'text', list = pages();
    $('#ex-pic-opts').style.display = pics ? '' : 'none';
    $('#ex-copy').disabled = pics && (!Array.isArray(list) || list.length !== 1);
    $('#ex-copy').title = $('#ex-copy').disabled ? 'Copy works with one page at a time' : pics ? 'Copy the picture, to paste into an email or document (Ctrl+V)' : 'Copy the text, to paste anywhere (Ctrl+V)';
    $('#ex-err').textContent = '';
  };
  d.oninput = (e) => { if (e.target.id === 'ex-list') d.querySelector('input[name="ex-pages"][value="list"]').checked = true; refresh(); };
  refresh();
  const go = async (copy) => {
    const list = pages();
    if (!Array.isArray(list)) { $('#ex-err').textContent = list || 'Type the pages, e.g. 1-3, 5'; return; }
    if (!list.length) { $('#ex-err').textContent = 'Type the pages, e.g. 1-3, 5'; return; }
    const kind = which(), opts = { dpi: +$('#ex-dpi').value, marks: $('#ex-marks').checked };
    d.close();
    if (S.lock?.perms && !S.lock.owner && !S.lock.perms.extract && !(await askOwner('copying its text and pictures'))) return;
    if (kind === 'text') exportText(list, copy); else exportPictures(list, kind, opts, copy);
  };
  $('#ex-save').onclick = () => go(false);
  $('#ex-copy').onclick = () => go(true);
  $('#ex-cancel').onclick = () => d.close();
  d.showModal();
}
async function exportText(list, copy) {
  busy(true, 'Getting the text…');
  let txt = '';
  try {
    // the text as the page shows it: edited lines with their new words, words under Whiteout/Redact boxes left out,
    // and the text boxes you added after the page's own text
    const parts = [];
    for (const i of list) {
      const inv = invert(S.pages[i].transform);
      const box = (b) => {
        const pts = [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].map(([x, y]) => apply6(inv, x, y));
        return [Math.min(...pts.map((q) => q[0])), Math.min(...pts.map((q) => q[1])), Math.max(...pts.map((q) => q[0])), Math.max(...pts.map((q) => q[1]))];
      };
      const mine = S.items.filter((it) => it.page === i);
      const hide = mine.filter((it) => it.kind === 'redact' || it.kind === 'whiteout').map(box);
      const edits = mine.filter((it) => it.kind === 'text' && it.cover).map((it) => [box(it.cover), it.text]);
      let t = await pageText(S.pdf, i, hide, edits);
      const added = mine.filter((it) => (it.kind === 'text' && !it.cover && it.text.trim()) || (it.kind === 'bubble' && it.text?.trim())).sort((a, b) => a.y - b.y || a.x - b.x);
      if (added.length) t += (t ? '\n\n' : '') + added.map((it) => it.text).join('\n');
      parts.push(list.length > 1 ? `--- Page ${i + 1} ---\n${t}` : t);
    }
    txt = parts.join('\n\n');
  } catch (e) { busy(false); alert('Could not get the text:\n' + e.message); return; }
  busy(false);
  if (!txt.replace(/---.*---/g, '').trim()) { toast('No text on ' + (list.length > 1 ? 'these pages' : 'this page'), 'It looks like a scan: OCR (top bar) reads its words first', 5500, true); return; }
  if (copy) {
    try { await navigator.clipboard.writeText(txt); toast('📋 Text copied', `${txt.length.toLocaleString()} characters · paste with Ctrl+V`, 3500); }
    catch (e) { alert('Could not copy:\n' + e.message); }
    return;
  }
  const name = `${baseName()}${list.length === 1 ? ` - page ${list[0] + 1}` : ''}.txt`;
  const where = await saveBlob(new Blob(['\ufeff' + txt.replace(/\n/g, '\r\n')], { type: 'text/plain' }), name, 'Text', 'text/plain', '.txt');
  if (where) toast('✓ Text saved', where, 4000);
}
async function exportPictures(list, kind, { dpi, marks }, copy) {
  const jpg = kind === 'jpg', mime = jpg ? 'image/jpeg' : 'image/png', ext = jpg ? '.jpg' : '.png';
  let pdf = null, own = false;
  const shots = [];
  busy(true, 'Preparing…');
  try {
    // without markups, the page's content changes still show: edited words, Whiteout and Redact boxes
    const content = (it) => it.kind === 'redact' || it.kind === 'whiteout' || (it.kind === 'text' && it.cover);
    if (marks && (S.items.some((it) => it.kind !== 'note') || S.hf || S.wm)) { pdf = await S.pdfjs.getDocument(docParams(await buildPdf({ notes: false }))).promise; own = true; }
    else if (!marks && S.items.some(content)) {
      const keep = { items: S.items, hf: S.hf, wm: S.wm };
      let bytes;
      try { S.items = keep.items.filter(content); S.hf = null; S.wm = null; bytes = await buildPdf({ notes: false }); } finally { S.items = keep.items; S.hf = keep.hf; S.wm = keep.wm; }
      pdf = await S.pdfjs.getDocument(docParams(bytes)).promise; own = true;
    } else pdf = S.pdf;
    for (const [k, i] of list.entries()) {
      busy(true, list.length > 1 ? `Drawing page ${i + 1} (${k + 1} of ${list.length})…` : 'Drawing the page…');
      const page = await pdf.getPage(i + 1), one = page.getViewport({ scale: 1 });
      const scale = Math.min(dpi / 72, Math.sqrt(40e6 / (one.width * one.height)));     // very big pages: kept under 40 million dots
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      const g = c.getContext('2d', { alpha: false });
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: g, viewport: vp, intent: 'print', annotationMode: S.pdfjs.AnnotationMode.ENABLE_STORAGE }).promise;
      const blob = copy ? await new Promise((ok) => c.toBlob(ok, 'image/png')) : await new Promise((ok) => c.toBlob(ok, mime, 0.9));
      shots.push({ name: `${baseName()} - page ${String(i + 1).padStart(String(S.pages.length).length, '0')}${ext}`, blob });
      c.width = c.height = 0;
    }
  } catch (e) {
    busy(false); console.error(e);
    alert('Could not make the pictures:\n' + e.message);
    return;
  } finally { if (own && pdf) closeDoc(pdf); }
  busy(false);
  if (copy) {
    try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': shots[0].blob })]); toast('📋 Picture copied', 'paste it into an email or document with Ctrl+V', 3500); }
    catch (e) { alert('Could not copy the picture:\n' + e.message); }
    return;
  }
  if (shots.length === 1) {
    const where = await saveBlob(shots[0].blob, shots[0].name, jpg ? 'JPG picture' : 'PNG picture', mime, ext);
    if (where) toast('✓ Picture saved', where, 4000);
    return;
  }
  if (window.showDirectoryPicker) {               // several: into a folder of your choice
    let dir = null;
    try { dir = await window.showDirectoryPicker({ id: 'quickpdf-export', mode: 'readwrite' }); }
    catch (e) { if (e.name === 'AbortError') return; }
    if (dir) {
      try {
        for (const s of shots) await writeFile(await dir.getFileHandle(s.name, { create: true }), s.blob);
        toast(`✓ ${shots.length} pictures saved`, `in the folder ${dir.name}`, 4500);
        return;
      } catch (e) { console.warn(e); }
    }
  }
  const zip = zipFiles(await Promise.all(shots.map(async (s) => ({ name: s.name, bytes: new Uint8Array(await s.blob.arrayBuffer()) }))));
  const where = await saveBlob(zip, `${baseName()} - pages.zip`, 'ZIP file', 'application/zip', '.zip');
  if (where) toast(`✓ ${shots.length} pictures saved`, where, 4500);
}

/* ============================== Compare two versions ============================== */
// The words of both files are lined up (the same way programs compare text: the longest run of words they
// share), and what is left over is a change: red where it is only in this file, green where it is only in
// the other. The two files sit side by side, scrolling together, with a list of the changes to step through.
const CMP = { on: false, pdfA: null, pdfB: null, nameA: '', nameB: '', A: [], B: [], changes: [], cur: -1, obs: null, sync: true, lock: false };
const cmpCharW = (() => {                       // letters' widths relative to each other (an i is narrower than an M)
  let g = null; const cache = new Map();
  return (ch) => {
    if (!cache.has(ch)) { g ||= Object.assign(document.createElement('canvas').getContext('2d'), { font: '100px Helvetica, Arial, sans-serif' }); cache.set(ch, g.measureText(ch).width || 50); }
    return cache.get(ch);
  };
})();
async function docWords(pdf, progress) {        // every word: { t, page, box: [x0, y0, x1, y1] in PDF units }
  const words = [];
  for (let p = 0; p < pdf.numPages; p++) {
    progress?.(p, pdf.numPages);
    const tc = await (await pdf.getPage(p + 1)).getTextContent();
    let cur = null;
    const end = () => { if (cur) words.push(cur); cur = null; };
    for (const it of tc.items) {
      if (typeof it.str !== 'string' || !it.str) { if (it.hasEOL) end(); continue; }
      const [a, b, c, d, e, f] = it.transform, n = it.str.length;
      const sx = Math.hypot(a, b) || 1, h = Math.hypot(c, d) || it.height || 10;
      const ux = a / sx, uy = b / sx, vx = c / h, vy = d / h;
      const cw = [...it.str].map(cmpCharW), total = cw.reduce((t, v) => t + v, 0) || 1;
      let run = 0;
      for (let k = 0; k < n; k++) {
        const ch = it.str[k], x0 = it.width * run / total;
        run += cw[k] ?? 0;
        const x1 = it.width * run / total;
        if (/\s/.test(ch)) { end(); continue; }
        const pts = [[x0, -0.22 * h], [x1, -0.22 * h], [x0, 0.88 * h], [x1, 0.88 * h]].map(([x, y]) => [e + ux * x + vx * y, f + uy * x + vy * y]);
        const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
        const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
        const sx0 = e + ux * x0, sy0 = f + uy * x0;
        if (cur && Math.hypot(sx0 - cur.ex, sy0 - cur.ey) > 0.3 * h) end();   // a gap with no space in the text: a new word
        if (!cur) cur = { t: '', page: p, box };
        else cur.box = [Math.min(cur.box[0], box[0]), Math.min(cur.box[1], box[1]), Math.max(cur.box[2], box[2]), Math.max(cur.box[3], box[3])];
        cur.t += ch; cur.ex = e + ux * x1; cur.ey = f + uy * x1;
      }
      if (it.hasEOL) end();
    }
    end();
  }
  return words;
}
// Myers' difference: the shortest list of words to take out and put in. null when the files are too different.
function diffWords(A, B, maxD = 3000) {
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const a = A.slice(pre, A.length - suf), b = B.slice(pre, B.length - suf), n = a.length, m = b.length, MAX = n + m;
  const ops = [];                                  // from the end backwards: 'e' same, 'd' only in A, 'i' only in B
  if (n || m) {
    const V = new Int32Array(2 * MAX + 3), trace = [];
    let D = -1;
    outer: for (let d = 0; d <= Math.min(MAX, maxD); d++) {
      trace.push(V.slice(MAX + 1 - d, MAX + 1 + d + 1));
      for (let k = -d; k <= d; k += 2) {
        let x = k === -d || (k !== d && V[MAX + 1 + k - 1] < V[MAX + 1 + k + 1]) ? V[MAX + 1 + k + 1] : V[MAX + 1 + k - 1] + 1, y = x - k;
        while (x < n && y < m && a[x] === b[y]) { x++; y++; }
        V[MAX + 1 + k] = x;
        if (x >= n && y >= m) { D = d; break outer; }
      }
    }
    if (D < 0) return null;
    let x = n, y = m;
    for (let d = D; d > 0; d--) {
      const vp = trace[d], get = (k) => vp[k + d], k = x - y;
      const pk = k === -d || (k !== d && get(k - 1) < get(k + 1)) ? k + 1 : k - 1, px = get(pk), py = px - pk;
      while (x > px + (pk === k - 1 ? 1 : 0) && y > py + (pk === k + 1 ? 1 : 0)) { ops.push('e'); x--; y--; }
      if (pk === k + 1) { ops.push('i'); y--; } else { ops.push('d'); x--; }
    }
    while (x > 0 && y > 0) { ops.push('e'); x--; y--; }
  }
  const script = [...Array(pre).fill('e'), ...ops.reverse(), ...Array(suf).fill('e')];
  const hunks = [];                                // { a: [indexes], b: [indexes], atA, atB }: where each change sits
  let i = 0, j = 0, h = null;
  for (const op of script) {
    if (op === 'e') { if (h) hunks.push(h); h = null; i++; j++; continue; }
    h ||= { a: [], b: [], atA: i, atB: j };
    if (op === 'd') h.a.push(i++); else h.b.push(j++);
  }
  if (h) hunks.push(h);
  return hunks;
}
function openCompare() {
  if (!S.pdf) return;
  if (ORG.on || FORM.on) { status(`Finish ${ORG.on ? 'arranging pages' : 'preparing the form'} first (Done or Cancel at the top right), then compare.`, 6000); return; }
  const others = (S.list || []).map((e, i) => [e, i]).filter(([, i]) => i !== S.listIdx);
  if (!others.length) { cmpPickFile(); return; }
  const d = $('#dlg-cmp');
  $('#cmp-files').innerHTML = others.map(([e, i]) => `<button data-i="${i}">📄 ${esc(e.name)}</button>`).join('');
  $('#cmp-files').onclick = async (ev) => {
    const b = ev.target.closest('[data-i]');
    if (!b) return;
    d.close();
    const e = S.list[+b.dataset.i];
    try { startCompare(e.handle ? await e.handle.getFile() : e.file); } catch (err) { alert('Could not read ' + e.name + ':\n' + err.message); }
  };
  $('#cmp-pick').onclick = () => { d.close(); cmpPickFile(); };
  $('#cmp-cancel').onclick = () => d.close();
  d.showModal();
}
async function cmpPickFile() {
  if (window.showOpenFilePicker) {
    try { const [h] = await window.showOpenFilePicker({ id: 'quickpdf-compare', types: [{ description: 'PDF', accept: { 'application/pdf': ['.pdf'] } }] }); startCompare(await h.getFile()); }
    catch (e) { if (e.name !== 'AbortError') console.warn(e); }
    return;
  }
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'application/pdf,.pdf';
  inp.onchange = () => inp.files[0] && startCompare(inp.files[0]);
  inp.click();
}
async function startCompare(file) {
  busy(true, 'Opening ' + file.name + '…');
  let pdfB = null;
  try {
    let bytes = new Uint8Array(await file.arrayBuffer());
    if (looksEncrypted(bytes)) { const u = await unlockPdf(bytes, file.name); busy(true, 'Opening…'); if (!u) return; bytes = u.bytes; }
    pdfB = await S.pdfjs.getDocument(docParams(bytes)).promise;
    const A = await docWords(S.pdf, (p, n) => busy(true, `Reading this file… page ${p + 1} of ${n}`));
    const B = await docWords(pdfB, (p, n) => busy(true, `Reading ${file.name}… page ${p + 1} of ${n}`));
    busy(false);
    const scan = A.length < 5 ? (S.fileName || 'This file') : B.length < 5 ? file.name : '';
    if (scan) { closeDoc(pdfB); alert(`${scan} has no text to compare: it looks like a scan.\n\nOpen it and use OCR (top bar) to read its words, save it, then compare again.`); return; }
    busy(true, 'Comparing…'); await sleep(0);
    const hunks = diffWords(A.map((w) => w.t), B.map((w) => w.t));
    busy(false);
    Object.assign(CMP, { pdfA: S.pdf, pdfB, nameA: S.fileName || 'This file', nameB: file.name, A, B, cur: -1, changes: hunks || [], tooMany: !hunks });
    showCompare();
  } catch (e) {
    busy(false); if (pdfB) closeDoc(pdfB); console.error(e);
    alert('Could not compare:\n' + (e?.name === 'PasswordException' ? 'it is password protected' : e.message));
  } finally { busy(false); }
}
const cmpSnip = (words, idx) => { const t = idx.map((i) => words[i].t).join(' '); return t.length > 70 ? t.slice(0, 67) + '…' : t; };
function mergeBoxes(words, idx) {                // a box per run of words on one line (and page)
  const out = [];
  for (const i of idx) {
    const w = words[i], last = out.at(-1), bh = w.box[3] - w.box[1];
    if (last && last.page === w.page && Math.abs(last.box[1] - w.box[1]) < bh * 0.5 && w.box[0] - last.box[2] < bh * 1.5 && w.box[0] >= last.box[0] - 1) {
      last.box = [Math.min(last.box[0], w.box[0]), Math.min(last.box[1], w.box[1]), Math.max(last.box[2], w.box[2]), Math.max(last.box[3], w.box[3])];
    } else out.push({ page: w.page, box: [...w.box] });
  }
  return out;
}
function caretAt(words, at, other) {           // where a word is missing on this side: a thin mark after the word before
  const w = words[at - 1] || words[at];
  if (!w) return null;
  const h = w.box[3] - w.box[1], x = words[at - 1] ? w.box[2] + h * 0.1 : w.box[0] - h * 0.25;
  return { page: w.page, box: [x, w.box[1], x + Math.max(1.5, h * 0.12), w.box[3]], caret: true };
}
async function showCompare() {
  CMP.on = true;
  document.body.classList.add('comparing');
  const el = $('#cmp');
  el.classList.add('on');
  $('#cmp-name-a').textContent = CMP.nameA; $('#cmp-name-b').textContent = CMP.nameB;
  $('#cmp-name-a').title = CMP.nameA; $('#cmp-name-b').title = CMP.nameB;
  $('#cmp-sync').checked = CMP.sync;
  CMP.marks = CMP.changes.map((h, n) => ({
    n, a: h.a.length ? mergeBoxes(CMP.A, h.a) : [caretAt(CMP.A, h.atA)].filter(Boolean),
    b: h.b.length ? mergeBoxes(CMP.B, h.b) : [caretAt(CMP.B, h.atB)].filter(Boolean),
  }));
  const n = CMP.changes.length;
  $('#cmp-count').textContent = CMP.tooMany ? 'Too different to compare word by word' : n ? `${n} change${n === 1 ? '' : 's'}` : 'No differences in the text';
  $('#cmp-list').innerHTML = CMP.tooMany ? '<p class="cmp-none">These files share too little text to line up: they look like different documents.</p>'
    : !n ? '<p class="cmp-none">✓ The text is the same in both files.<br><span>Pictures, drawings, signatures and layout aren\'t compared.</span></p>'
    : CMP.changes.map((h, i) => {
      const pa = CMP.marks[i].a[0]?.page, pb = CMP.marks[i].b[0]?.page;
      const kind = h.a.length && h.b.length ? 'Changed' : h.a.length ? 'Removed' : 'Added';
      const where = pa === pb || pb === undefined ? `p.${(pa ?? pb) + 1}` : pa === undefined ? `p.${pb + 1}` : `p.${pa + 1} / ${pb + 1}`;
      const body = kind === 'Changed' ? `<s>${esc(cmpSnip(CMP.A, h.a))}</s> → <ins>${esc(cmpSnip(CMP.B, h.b))}</ins>`
        : kind === 'Removed' ? `<s>${esc(cmpSnip(CMP.A, h.a))}</s>` : `<ins>${esc(cmpSnip(CMP.B, h.b))}</ins>`;
      return `<button class="cmp-item" data-n="${i}"><span class="cmp-k ${kind.toLowerCase()}">${kind}</span><span class="cmp-p">${where}</span><span class="cmp-t">${body}</span></button>`;
    }).join('');
  await Promise.all([cmpBuildCol($('#cmp-a'), CMP.pdfA, 'a'), cmpBuildCol($('#cmp-b'), CMP.pdfB, 'b')]);
  if (n && !CMP.tooMany) cmpSelect(0);
}
async function cmpBuildCol(col, pdf, side) {
  col.innerHTML = '';
  const pages = [];
  for (let p = 0; p < pdf.numPages; p++) {
    const page = await pdf.getPage(p + 1), vp = page.getViewport({ scale: 1 });
    const div = document.createElement('div');
    div.className = 'cmp-page'; div.dataset.p = p; div.style.aspectRatio = `${vp.width} / ${vp.height}`;
    let marks = '';
    for (const m of CMP.marks) for (const r of m[side]) {
      if (r.page !== p) continue;
      const [x0, y0] = vp.convertToViewportPoint(r.box[0], r.box[1]), [x1, y1] = vp.convertToViewportPoint(r.box[2], r.box[3]), l = Math.min(x0, x1), t = Math.min(y0, y1);
      marks += `<i class="cmp-m ${side}${r.caret ? ' caret' : ''}" data-n="${m.n}" style="left:${(100 * l / vp.width).toFixed(3)}%;top:${(100 * t / vp.height).toFixed(3)}%;` +
               `width:${(100 * Math.abs(x1 - x0) / vp.width).toFixed(3)}%;height:${(100 * Math.abs(y1 - y0) / vp.height).toFixed(3)}%"></i>`;
    }
    div.innerHTML = `<canvas></canvas>${marks}<span class="cmp-pn">${p + 1}</span>`;
    col.appendChild(div);
    pages.push(div);
  }
  CMP.obs ||= new IntersectionObserver((ents) => { for (const e of ents) if (e.isIntersecting) cmpDraw(e.target); }, { rootMargin: '600px 0px' });
  pages.forEach((d) => CMP.obs.observe(d));
}
async function cmpDraw(div) {
  if (div.dataset.drawn) return;
  div.dataset.drawn = '1';
  const pdf = div.parentElement.id === 'cmp-a' ? CMP.pdfA : CMP.pdfB;
  try {
    const page = await pdf.getPage(+div.dataset.p + 1), one = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale: Math.min(4, div.clientWidth * (window.devicePixelRatio || 1) / one.width) });
    const c = div.querySelector('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    await page.render({ canvasContext: c.getContext('2d', { alpha: false }), viewport: vp, annotationMode: S.pdfjs.AnnotationMode.ENABLE }).promise;
  } catch (e) { if (CMP.on) console.warn(e); }
}
function cmpSelect(n, scroll = true) {
  if (!CMP.changes.length) return;
  CMP.cur = (n + CMP.changes.length) % CMP.changes.length;
  document.querySelectorAll('#cmp .cmp-m.cur, #cmp .cmp-item.cur').forEach((e) => e.classList.remove('cur'));
  document.querySelectorAll(`#cmp [data-n="${CMP.cur}"]`).forEach((e) => e.classList.add('cur'));
  $(`#cmp-list [data-n="${CMP.cur}"]`)?.scrollIntoView({ block: 'nearest' });
  $('#cmp-count').textContent = `${CMP.cur + 1} of ${CMP.changes.length} change${CMP.changes.length === 1 ? '' : 's'}`;
  if (!scroll) return;
  CMP.lock = true;                                 // both sides go to the change, not to each other
  for (const side of ['a', 'b']) {
    const m = $(`#cmp-${side} .cmp-m[data-n="${CMP.cur}"]`), col = $(`#cmp-${side}`);
    if (!m) continue;
    const r = m.getBoundingClientRect(), cr = col.getBoundingClientRect();
    col.scrollTop += r.top - cr.top - col.clientHeight * 0.35;
  }
  setTimeout(() => { CMP.lock = false; }, 120);
}
function cmpScrolled(from) {                    // scrolling one side moves the other to the same page and spot
  if (!CMP.sync || CMP.lock) return;
  const to = from.id === 'cmp-a' ? $('#cmp-b') : $('#cmp-a');
  const fp = [...from.children], tp = [...to.children];
  const top = from.scrollTop, cur = fp.findLast((d) => d.offsetTop <= top + 1) || fp[0];
  if (!cur) return;
  const frac = (top - cur.offsetTop) / Math.max(1, cur.offsetHeight), target = tp[Math.min(+cur.dataset.p, tp.length - 1)];
  if (!target) return;
  CMP.lock = true;
  to.scrollTop = target.offsetTop + frac * target.offsetHeight;
  requestAnimationFrame(() => { CMP.lock = false; });
}
function closeCompare() {
  if (!CMP.on) return;
  CMP.on = false;
  CMP.obs?.disconnect(); CMP.obs = null;
  $('#cmp').classList.remove('on'); document.body.classList.remove('comparing');
  $('#cmp-a').innerHTML = $('#cmp-b').innerHTML = $('#cmp-list').innerHTML = '';
  if (CMP.pdfB) closeDoc(CMP.pdfB);
  Object.assign(CMP, { pdfA: null, pdfB: null, A: [], B: [], changes: [], marks: [] });
}
function compareKey(e) {
  if (e.key === 'Escape') { e.preventDefault(); closeCompare(); }
  else if (e.key === 'F3' || (e.key === 'Enter' && !e.target.closest('input'))) { e.preventDefault(); cmpSelect(CMP.cur + (e.shiftKey ? -1 : 1)); }
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest('#cmp-list')) { e.preventDefault(); cmpSelect(CMP.cur + (e.key === 'ArrowDown' ? 1 : -1)); }
}
function wireCompare() {
  $('#cmp-close').onclick = closeCompare;
  $('#cmp-prev').onclick = () => cmpSelect(CMP.cur - 1);
  $('#cmp-next').onclick = () => cmpSelect(CMP.cur + 1);
  $('#cmp-sync').onchange = (e) => { CMP.sync = e.target.checked; };
  $('#cmp-list').onclick = (e) => { const b = e.target.closest('[data-n]'); if (b) cmpSelect(+b.dataset.n); };
  for (const id of ['#cmp-a', '#cmp-b']) {
    $(id).addEventListener('scroll', (e) => cmpScrolled(e.target), { passive: true });
    $(id).addEventListener('click', (e) => { const m = e.target.closest('.cmp-m'); if (m) cmpSelect(+m.dataset.n); });
  }
}
/* ---------- the More menu ---------- */
function toggleMoreMenu() {
  const m = $('#more-menu');
  if (m.classList.contains('open')) { closeMoreMenu(); return; }
  const r = $('#b-more').getBoundingClientRect();
  m.style.left = Math.max(6, Math.min(r.left, window.innerWidth - 300)) + 'px';
  m.style.top = r.bottom + 6 + 'px';
  m.classList.add('open'); $('#b-more').classList.add('menu-open');
}
function closeMoreMenu() { $('#more-menu').classList.remove('open'); $('#b-more')?.classList.remove('menu-open'); }
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#more-menu, #b-more')) closeMoreMenu(); }, true);
window.addEventListener('blur', closeMoreMenu);

/* ============================== Header & footer ============================== */
// One set of settings for the whole document (S.hf), drawn on every page it applies to, on screen and
// when saving. Page numbers are worked out as pages are drawn, so they stay right after pages move.
const HF_KEY = 'quickpdf.hf.v1', HF_SLOTS = ['hl', 'hc', 'hr', 'fl', 'fc', 'fr'];
const HF_FONTS = { sans: ['Helvetica', 'Helvetica-Bold', FONT_CSS], serif: ['Times-Roman', 'Times-Bold', STD_CSS.Times], mono: ['Courier', 'Courier-Bold', STD_CSS.Courier] };
const hfDefaults = () => ({ hl: '', hc: '', hr: '', fl: '', fc: '', fr: 'Page {page} of {pages}', apply: 'all', range: '', start: 1, skipCount: false,
                            dateMode: 'fixed', date: todayISO(), dateFmt: 'MMM D, YYYY', pics: {}, font: 'sans', bold: false, size: 9, color: '#000000', margin: 36 });
function hfLastUsed() { try { const v = JSON.parse(localStorage.getItem(HF_KEY)); if (v) return { ...hfUnpack(v), date: todayISO() }; } catch (e) { /* ignore */ } return hfDefaults(); }
// the text of one slot on page i (0-based), or '' where the header/footer doesn't apply
function hfPageInfo(hf, i, n) {
  let on = hf.apply === 'all' || (hf.apply === 'skip' && i > 0);
  if (hf.apply === 'list') { const set = parsePages(hf.range || '', n); on = set instanceof Set && set.has(i); }
  if (!on) return null;
  const skipped = hf.apply === 'skip' && hf.skipCount, start = Math.max(0, Math.round(+hf.start || 1));
  return { num: start + i - (skipped ? 1 : 0), total: start + (n - (skipped ? 1 : 0)) - 1 };
}
// 'today' is worked out each time the page is drawn, saved or printed; 'fixed' (and files from before the choice) keep hf.date
const hfDateISO = (hf) => (hf.dateMode === 'today' ? todayISO() : hf.date || todayISO());
function hfText(hf, slot, info) {
  const t = hf[slot] || '';
  if (!t.trim()) return '';
  const date = fmtDate(hf.dateFmt || 'MMM D, YYYY', new Date(hfDateISO(hf) + 'T12:00:00'));
  return t.replace(/\{page\}/gi, info.num).replace(/\{pages\}/gi, info.total).replace(/\{date\}/gi, date)
          .replace(/\{file\}/gi, (S.fileName || '').replace(/\.pdf$/i, ''));
}
// Text widths in the standard PDF fonts (the same numbers on screen and when saving), for centring text beside a picture
const HF_GAP = 5, hfEmbedders = {};
function hfTextWidth(hf, t, s) {
  const face = (HF_FONTS[hf.font] || HF_FONTS.sans)[hf.bold ? 1 : 0];
  try { return (hfEmbedders[face] ||= PDFLib.StandardFontEmbedder.for(face)).widthOfTextAtSize(t, s); } catch (e) { return t.length * s * 0.55; }
}
const hfPic = (hf, slot) => { const p = hf.pics && hf.pics[slot]; return p && S.images[p.img] ? p : null; };
const hfPicH = (p) => clamp(+p.h || 30, 6, 216);
// What goes where on page i, in the page's (as shown) coordinates: texts are [text, x, baseline y, anchor],
// pictures {img, x, y, w, h}. A picture sits at the edge of its box with the box's text beside it, centred on it.
function hfLayout(hf, i, n, W, H) {
  const out = { texts: [], pics: [] }, info = hf && hfPageInfo(hf, i, n);
  if (!info) return out;
  const m = clamp(+hf.margin || 24, 4, 144), s = clamp(+hf.size || 9, 4, 72);
  // a band with pictures is as tall as its tallest one; everything in the band is centred on that height
  const band = { h: 0, f: 0 };
  for (const slot of HF_SLOTS) { const p = hfPic(hf, slot); if (p) band[slot[0]] = Math.max(band[slot[0]], hfPicH(p)); }
  for (const slot of HF_SLOTS) {
    const text = hfText(hf, slot, info), p = hfPic(hf, slot), a = slot[1], top = slot[0] === 'h', bh = band[slot[0]];
    const mid = top ? m + bh / 2 : H - m - bh / 2, base = bh ? mid + s * 0.35 : top ? m + s * 0.75 : H - m;
    if (!p) {
      if (text) out.texts.push([text, a === 'l' ? m : a === 'c' ? W / 2 : W - m, base, a]);
      continue;
    }
    const ph = hfPicH(p), pw = ph * (p.ar || 1), y = mid - ph / 2;
    const gap = text ? HF_GAP : 0, tw = text ? hfTextWidth(hf, text, s) : 0;
    let x;
    if (a === 'l') { x = m; if (text) out.texts.push([text, x + pw + gap, base, 'l']); }
    else if (a === 'r') { x = W - m - pw; if (text) out.texts.push([text, x - gap, base, 'r']); }
    else { x = W / 2 - (pw + gap + tw) / 2; if (text) out.texts.push([text, x + pw + gap, base, 'l']); }
    out.pics.push({ img: p.img, x, y, w: pw, h: ph });
  }
  return out;
}
// inline: the pictures as data (for drawing into an image), otherwise the page's cached picture links
function hfSvg(hf, i, n, W, H, inline) {
  if (!hf) return '';
  const f = HF_FONTS[hf.font] || HF_FONTS.sans, s = clamp(+hf.size || 9, 4, 72), L = hfLayout(hf, i, n, W, H);
  return L.pics.map((p) => `<image href="${inline ? S.images[p.img] : imgHref(p.img)}" x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" preserveAspectRatio="none"/>`).join('') +
    L.texts.map(([t, x, y, a]) =>
    `<text x="${x}" y="${y}" text-anchor="${a === 'l' ? 'start' : a === 'c' ? 'middle' : 'end'}" font-family="${esc(f[2])}" font-size="${s}"` +
    `${hf.bold ? ' font-weight="bold"' : ''} fill="${esc(hf.color || '#000')}" xml:space="preserve">${esc(t)}</text>`).join('');
}
// PDF drawing operators for page i (inside the same flipped space the annotations use)
function hfOps(hf, i, n, W, H, font, fname, charset, imageName) {
  const P = PDFLib, s = clamp(+hf.size || 9, 4, 72), [r, g, b] = hexRgb(hf.color || '#000000'), ops = [], L = hfLayout(hf, i, n, W, H);
  for (const p of L.pics) ops.push(P.pushGraphicsState(), P.concatTransformationMatrix(p.w, 0, 0, -p.h, p.x, p.y + p.h), P.drawObject(imageName(p.img)), P.popGraphicsState());
  for (const [t, x, y, a] of L.texts) {
    const safe = [...t].map((ch) => (charset.has(ch.codePointAt(0)) ? ch : '?')).join(''), w = font.widthOfTextAtSize(safe, s);
    const x0 = a === 'l' ? x : a === 'c' ? x - w / 2 : x - w;
    ops.push(P.setFillingRgbColor(r, g, b), P.beginText(), P.setFontAndSize(fname, s), P.setTextMatrix(1, 0, 0, -1, x0, y), P.showText(font.encodeText(safe)), P.endText());
  }
  return ops;
}
// Settings with their pictures' data, for keeping in this browser (last used, presets), and back
function hfPack(hf) {
  const picData = {};
  for (const slot of HF_SLOTS) { const p = hfPic(hf, slot); if (p) picData[p.img] = S.images[p.img]; }
  return { ...hf, picData };
}
function hfUnpack(v) {
  const hf = { ...hfDefaults(), ...v, pics: { ...(v.pics || {}) } };
  for (const [k, url] of Object.entries(v.picData || {})) if (url) S.images[k] = url;
  delete hf.picData;
  return hf;
}
function hfStore(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
}

// ---- the Header & footer window ----
let hfEdit = null, hfFocus = 'fr', hfPrevPage = 0;
function openHeaderFooter() {
  if (FORM.on) return;
  if (!S.pdf) { status('Open a PDF first.', 3000); return; }
  if (S.editor) commitEditor();
  hfEdit = S.hf ? { ...S.hf, pics: { ...(S.hf.pics || {}) } } : hfLastUsed();
  hfPrevPage = Math.min(currentPage(), S.pages.length - 1);
  $('#dlg-hf').classList.remove('pv-big'); $('#hf-preview').dataset.key = '';
  hfFill();
  $('#hf-remove').style.display = S.hf ? '' : 'none';
  hfFocus = 'fr';
  hfPresetList('');
  $('#dlg-hf').showModal();
  hfRead();
  $('#hf-' + (HF_SLOTS.find((k) => hfEdit[k]) || 'fr')).focus();
}
// put hfEdit into the window's boxes
function hfFill() {
  for (const k of HF_SLOTS) $('#hf-' + k).value = hfEdit[k] || '';
  $('#hf-apply').value = hfEdit.apply; $('#hf-range').value = hfEdit.range || '';
  $('#hf-start').value = hfEdit.start; $('#hf-skipcount').checked = !!hfEdit.skipCount;
  $('#hf-date').value = hfEdit.date || todayISO();
  $(hfEdit.dateMode === 'today' ? '#hf-dm-today' : '#hf-dm-fixed').checked = true;
  hfDateOptions(hfEdit.dateFmt);
  $('#hf-font').value = hfEdit.font; $('#hf-bold').checked = !!hfEdit.bold;
  $('#hf-size').value = hfEdit.size; $('#hf-color').value = hfEdit.color; $('#hf-margin').value = hfEdit.margin;
  hfPicList();
}
// ---- pictures (company logos and the like), one per box ----
const HF_SLOT_NAMES = { hl: 'Header left', hc: 'Header centre', hr: 'Header right', fl: 'Footer left', fc: 'Footer centre', fr: 'Footer right' };
const ptLen = (pt) => `${(pt / 72).toFixed(2)}″ · ${Math.round(pt / 72 * 25.4)} mm`;
function hfPicList() {
  const used = HF_SLOTS.filter((k) => hfPic(hfEdit, k));
  $('#hf-pics').innerHTML = used.map((k) => {
    const p = hfEdit.pics[k];
    return `<div class="hf-pic" data-slot="${k}"><img src="${imgHref(p.img)}" alt=""><b>${HF_SLOT_NAMES[k]}</b>` +
      `<label>Height <input type="range" min="8" max="144" step="1" value="${hfPicH(p)}" data-h></label><span class="hint" data-hv>${ptLen(hfPicH(p))}</span>` +
      `<button type="button" data-del title="Take this picture out">✕</button></div>`;
  }).join('');
  for (const k of HF_SLOTS) $('#hf-' + k).placeholder = (hfPic(hfEdit, k) ? 'Text beside the picture' : { l: 'Left', c: 'Centre', r: 'Right' }[k[1]]);
  $('#hf-' + 'hl').closest('form').classList.toggle('has-pics', used.length > 0);
}
// a picture file → a PNG no bigger than 1000px (keeps transparency); SVG logos work too
async function hfLoadPicture(file) {
  if (!file || !/^image\//.test(file.type)) { alert('Please choose a picture file (PNG, JPG or SVG).'); return null; }
  const url = URL.createObjectURL(file), im = new Image();
  try { im.src = url; await im.decode(); } catch (e) { URL.revokeObjectURL(url); alert('Could not read that picture. Try saving it as a PNG or JPG first.'); return null; }
  const w0 = im.naturalWidth || 300, h0 = im.naturalHeight || 150, k = Math.min(1, 1000 / Math.max(w0, h0)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * k)); c.height = Math.max(1, Math.round(h0 * k));
  c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
  URL.revokeObjectURL(url);
  const key = newImgKey();
  S.images[key] = c.toDataURL('image/png');
  return { img: key, ar: c.width / c.height };
}
async function hfAddPicture(file) {
  const slot = hfFocus, pic = await hfLoadPicture(file);
  if (!pic) return;
  const old = hfEdit.pics[slot];
  hfEdit.pics = { ...hfEdit.pics, [slot]: { ...pic, h: old ? hfPicH(old) : 30 } };
  hfPicList(); hfRead();
  status(`Picture added to ${HF_SLOT_NAMES[slot].toLowerCase()}. Text typed in that box goes beside it.`, 5000);
}
// ---- presets: whole setups kept in this browser, pictures included ----
const HF_PRESETS_KEY = 'quickpdf.hfPresets.v1';
const hfPresets = () => loadJson(HF_PRESETS_KEY, {}) || {};
function hfPresetList(sel) {
  const names = Object.keys(hfPresets()).sort((a, b) => a.localeCompare(b));
  $('#hf-preset').innerHTML = `<option value="">${names.length ? 'Choose a preset…' : 'No presets saved yet'}</option>` +
    names.map((n) => `<option>${esc(n)}</option>`).join('');
  $('#hf-preset').value = sel || '';
  $('#hf-preset').disabled = !names.length;
  $('#hf-preset-del').disabled = !$('#hf-preset').value;
}
function hfPresetSave() {
  hfRead();
  const cur = $('#hf-preset').value, name = (prompt('Name for this preset (for example "QC report" or "Drawings"):', cur) || '').trim();
  if (!name) return;
  const all = hfPresets();
  if (all[name] && name !== cur && !confirm(`Replace the preset "${name}"?`)) return;
  const { date, ...keep } = hfEdit;                  // the date is today's when the preset is used, unless it is fixed
  all[name] = hfPack(keep.dateMode === 'fixed' ? hfEdit : keep);
  if (!hfStore(HF_PRESETS_KEY, all)) { alert('Could not save the preset: this browser\'s storage for pdFU is full. Try a smaller picture, or delete an old preset.'); return; }
  hfPresetList(name);
  status(`Preset "${name}" saved. Choose it from Preset in any document.`, 5000);
}
function hfPresetUse(name) {
  const v = hfPresets()[name];
  if (!v) return;
  hfEdit = { ...hfUnpack(v), ...(v.date ? {} : { date: todayISO() }) };
  hfFill(); hfRead();
  $('#hf-preset-del').disabled = false;
}
function hfPresetDelete() {
  const name = $('#hf-preset').value;
  if (!name || !confirm(`Delete the preset "${name}"?`)) return;
  const all = hfPresets(); delete all[name]; hfStore(HF_PRESETS_KEY, all);
  hfPresetList('');
}
// the format list shows the chosen date (or today) written each way
function hfDateOptions(keep) {
  const iso = $('#hf-dm-today').checked ? todayISO() : $('#hf-date').value || todayISO();
  $('#hf-datefmt').innerHTML = DATE_FMTS.map((f) => `<option value="${f}">${esc(fmtDate(f, new Date(iso + 'T12:00:00')))}</option>`).join('');
  $('#hf-datefmt').value = keep;
}
function hfRead() {
  for (const k of HF_SLOTS) hfEdit[k] = $('#hf-' + k).value;
  Object.assign(hfEdit, { apply: $('#hf-apply').value, range: $('#hf-range').value.trim(), start: Math.max(0, Math.round(+$('#hf-start').value || 1)),
    skipCount: $('#hf-skipcount').checked, dateMode: $('#hf-dm-today').checked ? 'today' : 'fixed', date: $('#hf-date').value || todayISO(), dateFmt: $('#hf-datefmt').value, font: $('#hf-font').value,
    bold: $('#hf-bold').checked, size: clamp(+$('#hf-size').value || 9, 4, 72), color: $('#hf-color').value, margin: clamp(+$('#hf-margin').value || 24, 4, 144) });
  $('#hf-range').style.display = hfEdit.apply === 'list' ? '' : 'none';
  $('#hf-skiprow').style.display = hfEdit.apply === 'skip' ? '' : 'none';
  $('#hf-date').disabled = hfEdit.dateMode === 'today';
  // most office printers can't print the outer 0.17–0.25″, and "Fit to page" shrinks the page a little more
  $('#hf-margin-val').textContent = ptLen(hfEdit.margin) + (hfEdit.margin < 22 ? ' – too close for many printers' : '');
  $('#hf-margin-val').classList.toggle('warn', hfEdit.margin < 22);
  let err = '';
  if (hfEdit.apply === 'list') { const r = parsePages(hfEdit.range, S.pages.length); if (!(r instanceof Set)) err = r; }
  $('#hf-err').textContent = err;
  $('#hf-ok').disabled = !!err;
  hfPreview();
}
async function hfPreview() {
  const pg = S.pages[hfPrevPage], box = $('#hf-preview');
  if (!pg) return;
  const n = S.pages.length, big = $('#dlg-hf').classList.contains('pv-big'), dpr = window.devicePixelRatio || 1;
  const info = hfPageInfo(hfEdit, hfPrevPage, n), m = clamp(+hfEdit.margin || 24, 4, 144), sz = clamp(+hfEdit.size || 9, 4, 72);
  // the document's own page count, and under it how this page is numbered when that differs
  const note = !info ? 'No header or footer on this page' : HF_SLOTS.some((k) => /\{page\}/i.test(hfEdit[k] || '')) && info.num !== hfPrevPage + 1 ? `Numbered as page ${info.num}` : '';
  $('#hf-pv-label').innerHTML = `Document page ${hfPrevPage + 1} of ${n}<small>${esc(note)}</small>`;
  $('#hf-pv-prev').disabled = hfPrevPage <= 0; $('#hf-pv-next').disabled = hfPrevPage >= n - 1;
  $('#hf-pv-big').textContent = big ? '← Back to the settings' : '🔍 Enlarge preview';
  box.title = big ? 'Click to go back to the settings' : 'Click to enlarge';
  const overlay = (y0, y1) => S.items.filter((it) => it.page === hfPrevPage).map((it) => itemSvg(it, 1, true)).join('') +
    `<g stroke="#1e88e5" stroke-dasharray="3 3" stroke-width="${big ? 0.5 : 0.8}" opacity=".55">` +
    [m, pg.h - m].filter((y) => y >= y0 && y <= y1).map((y) => `<line x1="0" x2="${pg.w}" y1="${y}" y2="${y}"/>`).join('') + '</g>' +
    hfSvg(hfEdit, hfPrevPage, n, pg.w, pg.h);
  if (big) {
    // close-ups of the top and bottom of the page, as wide as the window allows, so small text can be read
    const dlg = $('#dlg-hf'), cs = getComputedStyle(dlg), inner = dlg.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const picH = Math.max(0, ...HF_SLOTS.map((k) => hfPic(hfEdit, k)).filter(Boolean).map(hfPicH));
    const wpx = Math.round(clamp(inner - 4, 260, 900)), sc = wpx / pg.w, band = Math.min(pg.h / 2, m + Math.max(sz, picH) + 36);
    const key = `big/${hfPrevPage}/${wpx}/${Math.round(band)}`;
    if (box.dataset.key !== key) {
      box.dataset.key = key; box.style.width = wpx + 'px'; box.style.height = '';
      const bh = Math.round(band * sc);
      box.innerHTML = ['Top of the page', 'Bottom of the page'].map((t, k) =>
        `<div class="hf-cap">${t}</div><div class="hf-band" style="height:${bh}px"><canvas width="${Math.round(wpx * dpr)}" height="${Math.round(bh * dpr)}"></canvas>` +
        `<svg viewBox="0 ${k ? pg.h - band : 0} ${pg.w} ${band}" preserveAspectRatio="none"></svg></div>`).join('');
      const full = document.createElement('canvas'), vp = pg.proxy.getViewport({ scale: sc * dpr });
      full.width = Math.floor(vp.width); full.height = Math.floor(vp.height);
      try { await pg.proxy.render({ canvasContext: full.getContext('2d'), viewport: vp, annotationMode: AM() }).promise; } catch (e) { /* ignore */ }
      if (box.dataset.key !== key) return;                                    // the page changed while drawing
      box.querySelectorAll('.hf-band canvas').forEach((c, k) => {
        const g = c.getContext('2d'), y = k ? full.height - c.height : 0;
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(full, 0, y, full.width, c.height, 0, 0, c.width, c.height);
      });
    }
    box.querySelectorAll('.hf-band svg').forEach((svg, k) => (svg.innerHTML = k ? overlay(pg.h - band, pg.h) : overlay(0, band)));
    hfOverlapCheck(pg);
    return;
  }
  const wpx = 300, hpx = Math.round(wpx * pg.h / pg.w), key = `small/${hfPrevPage}`;
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    const c = document.createElement('canvas'), vp = pg.proxy.getViewport({ scale: (wpx * dpr) / pg.w });
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    box.style.width = wpx + 'px'; box.style.height = hpx + 'px';
    box.innerHTML = ''; box.appendChild(c);
    box.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 ${pg.w} ${pg.h}" preserveAspectRatio="none"></svg>`);
    try { await pg.proxy.render({ canvasContext: c.getContext('2d'), viewport: vp, annotationMode: AM() }).promise; } catch (e) { /* ignore */ }
  }
  const svg = box.querySelector('svg');
  if (svg) svg.innerHTML = overlay(0, pg.h);
  hfOverlapCheck(pg);
}
// Warn when, on the page being previewed, the header or footer lands on the document's own text
async function hfOverlapCheck(pg) {
  const i = hfPrevPage, runs = await pageRuns(pg).catch(() => []);
  if (i !== hfPrevPage || !hfEdit) return;
  const s = clamp(+hfEdit.size || 9, 4, 72), L = hfLayout(hfEdit, i, S.pages.length, pg.w, pg.h);
  const boxes = L.pics.map((p) => [p.x, p.y, p.x + p.w, p.y + p.h]).concat(L.texts.map(([t, x, y, a]) => {
    const w = hfTextWidth(hfEdit, t, s), x0 = a === 'l' ? x : a === 'c' ? x - w / 2 : x - w;
    return [x0, y - s * 0.75, x0 + w, y + s * 0.2];
  }));
  const hit = runs.some((r) => { const r0 = [r.x, r.base - r.size * 0.75, r.x + r.w, r.base + r.size * 0.15];
    return boxes.some((b) => b[0] < r0[2] - 1 && r0[0] < b[2] - 1 && b[1] < r0[3] - 1 && r0[1] < b[3] - 1); });
  const tall = L.pics.some((p) => p.h > 72 * 1.25);
  $('#hf-warn').textContent = hit ? '⚠ On this page the header or footer runs into the document\'s own text. Move it nearer the edge, make it smaller, or check it\'s what you want.'
    : tall ? '⚠ A picture reaches well into the page. Check the other pages don\'t have content there.' : '';
}
function hfApply(next) {
  if (next) {
    next.pics = Object.fromEntries(HF_SLOTS.filter((k) => hfPic(next, k)).map((k) => [k, next.pics[k]]));
    if (!HF_SLOTS.some((k) => next[k].trim() || next.pics[k])) next = null;
    else if (!hfStore(HF_KEY, hfPack(next))) hfStore(HF_KEY, { ...next, pics: {} });     // too big to remember with its pictures
  }
  S.undo.push({ hf: JSON.stringify(S.hf || null) }); S.redo = [];
  S.hf = next;
  changed();
  status(next ? 'Header & footer added. Ctrl+Z undoes; Header & footer again to change them.' : 'Header & footer removed.', 6000);
}
function wireHeaderFooter() {
  $('#b-ocr').onclick = openOcr;
  $('#b-more').onclick = toggleMoreMenu;
  $('#more-menu').onclick = (e) => { const b = e.target.closest('[data-act]'); if (!b) return; closeMoreMenu(); ({ hf: openHeaderFooter, wm: openWatermark, shrink: openShrink, compare: openCompare, export: openExport })[b.dataset.act](); };
  wireCompare();
  $('#hf-form').addEventListener('input', hfRead);
  $('#hf-form').addEventListener('change', hfRead);
  for (const k of HF_SLOTS) $('#hf-' + k).addEventListener('focus', () => (hfFocus = k));
  $('#hf-tokens').addEventListener('pointerdown', (e) => e.preventDefault());       // keep the cursor in the text box
  $('#hf-tokens').onclick = (e) => {
    const b = e.target.closest('[data-tok]');
    if (!b) return;
    const inp = $('#hf-' + hfFocus), tok = b.dataset.tok, a = inp.selectionStart ?? inp.value.length, z = inp.selectionEnd ?? a;
    inp.value = inp.value.slice(0, a) + tok + inp.value.slice(z);
    inp.focus(); inp.setSelectionRange(a + tok.length, a + tok.length);
    hfRead();
  };
  for (const id of ['#hf-date', '#hf-dm-fixed', '#hf-dm-today']) $(id).addEventListener('change', () => { hfDateOptions($('#hf-datefmt').value); hfRead(); });
  const pvBig = (on) => { $('#dlg-hf').classList.toggle('pv-big', on); hfPreview(); };
  $('#hf-preview').onclick = () => pvBig(!$('#dlg-hf').classList.contains('pv-big'));
  $('#hf-pv-big').onclick = () => pvBig(!$('#dlg-hf').classList.contains('pv-big'));
  // Esc in the enlarged preview goes back to the settings rather than closing the window
  $('#dlg-hf').addEventListener('cancel', (e) => { if ($('#dlg-hf').classList.contains('pv-big')) { e.preventDefault(); pvBig(false); } });
  $('#hf-pic-add').onclick = () => $('#hf-pic-file').click();
  $('#hf-pic-file').onchange = (e) => { hfAddPicture(e.target.files[0]); e.target.value = ''; };
  $('#dlg-hf').addEventListener('paste', (e) => {
    const file = [...(e.clipboardData?.files || [])].find((f) => /^image\//.test(f.type));
    if (file) { e.preventDefault(); hfAddPicture(file); }
  });
  $('#hf-pics').addEventListener('input', (e) => {
    const row = e.target.closest('.hf-pic');
    if (!row || !e.target.matches('[data-h]')) return;
    e.stopPropagation();
    const k = row.dataset.slot;
    hfEdit.pics = { ...hfEdit.pics, [k]: { ...hfEdit.pics[k], h: +e.target.value } };
    row.querySelector('[data-hv]').textContent = ptLen(+e.target.value);
    $('#hf-preview').dataset.key = $('#dlg-hf').classList.contains('pv-big') ? '' : $('#hf-preview').dataset.key;
    hfPreview();
  });
  $('#hf-pics').addEventListener('change', (e) => { if (e.target.matches('[data-h]')) e.stopPropagation(); });
  $('#hf-pics').addEventListener('click', (e) => {
    const row = e.target.closest('.hf-pic');
    if (!row || !e.target.closest('[data-del]')) return;
    const { [row.dataset.slot]: gone, ...rest } = hfEdit.pics;
    hfEdit.pics = rest; hfPicList(); hfRead();
  });
  $('#hf-preset').onchange = () => { if ($('#hf-preset').value) hfPresetUse($('#hf-preset').value); else $('#hf-preset-del').disabled = true; };
  $('#hf-preset-save').onclick = hfPresetSave;
  $('#hf-preset-del').onclick = hfPresetDelete;
  $('#hf-pv-prev').onclick = () => { hfPrevPage = Math.max(0, hfPrevPage - 1); hfPreview(); };
  $('#hf-pv-next').onclick = () => { hfPrevPage = Math.min(S.pages.length - 1, hfPrevPage + 1); hfPreview(); };
  $('#hf-cancel').onclick = () => $('#dlg-hf').close();
  $('#hf-remove').onclick = () => { $('#dlg-hf').close(); hfApply(null); };
  $('#hf-ok').onclick = () => { hfRead(); if ($('#hf-ok').disabled) return; $('#dlg-hf').close(); hfApply({ ...hfEdit }); };
}

/* ============================== Watermark ============================== */
// One watermark for the whole document (S.wm), like the header & footer: drawn on every page it applies to,
// on screen and when saving, over the page as see-through ink (multiply), so the page always shows through.
// In the saved PDF it is marked as decoration (an Artifact), so screen readers and copy-paste skip it.
const WM_KEY = 'quickpdf.wm.v1', WM_COLORS = ['#808080', '#d32f2f', '#1e40af', '#2e7d32'];
const WM_PRESETS = ['COPY', 'DRAFT', 'CONFIDENTIAL'];
const wmDefaults = () => ({ kind: 'text', text: 'DRAFT', img: null, ar: 1, color: '#808080', font: 'sans', opacity: 0.25, angle: 'diag', size: 100, pos: 'c', apply: 'all', range: '' });
function wmLastUsed() {
  const v = loadJson(WM_KEY, null);
  if (!v) return wmDefaults();
  const wm = { ...wmDefaults(), ...v };
  if (v.picData && wm.img) S.images[wm.img] = v.picData;
  delete wm.picData;
  if (wm.kind === 'image' && !S.images[wm.img]) wm.kind = 'text';
  return wm;
}
const wmOn = (wm, i, n) => {
  if (!wm || (wm.kind === 'image' ? !S.images[wm.img] : !(wm.text || '').trim())) return false;
  if (wm.apply !== 'list') return true;
  const set = parsePages(wm.range || '', n);
  return set instanceof Set && set.has(i);
};
// Where it goes on page i (page coordinates as shown): centre, turn (degrees), and the size of the
// unturned text or picture. It fits inside its area whatever the angle, then Size scales it down.
function wmLayout(wm, i, n, W, H) {
  if (!wmOn(wm, i, n)) return null;
  const top = wm.pos === 't', bot = wm.pos === 'b';
  const BW = W * 0.86, BH = top || bot ? H * 0.24 : H * 0.86, cx = W / 2, cy = top ? H * 0.16 : bot ? H * 0.84 : H / 2;
  const rot = wm.angle === 'flat' ? 0 : -Math.atan2(BH, BW) * 180 / Math.PI, a = Math.abs(rot) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  const k = clamp(+wm.size || 100, 10, 100) / 100;
  if (wm.kind === 'image') {
    const ar = wm.ar || 1, h = Math.min(BW / (ar * c + s), BH / (ar * s + c)) * k;
    return { cx, cy, rot, w: h * ar, h };
  }
  const text = wm.text.trim(), u = stampUnits(text, wm), fs = Math.min(BW / (u * c + 0.72 * s), BH / (u * s + 0.72 * c)) * k;
  return { cx, cy, rot, text, fs, w: u * fs, h: fs * 0.72 };
}
// inline: the picture as data (for drawing into an image), otherwise the cached picture link
function wmSvg(wm, i, n, W, H, inline) {
  const L = wmLayout(wm, i, n, W, H);
  if (!L) return '';
  const body = wm.kind === 'image'
    ? `<image href="${inline ? S.images[wm.img] : imgHref(wm.img)}" x="${L.cx - L.w / 2}" y="${L.cy - L.h / 2}" width="${L.w}" height="${L.h}" preserveAspectRatio="none"/>`
    : `<text x="${L.cx - L.w / 2}" y="${L.cy + L.h / 2}" font-family="${esc(stampFontCss(wm))}" font-weight="bold" font-size="${L.fs}" textLength="${L.w}" ` +
      `lengthAdjust="spacingAndGlyphs" fill="${esc(wm.color || '#808080')}" xml:space="preserve">${esc(L.text)}</text>`;
  return `<g class="wm" opacity="${clamp(+wm.opacity || 0.25, 0.03, 1)}" transform="rotate(${L.rot} ${L.cx} ${L.cy})">${body}</g>`;
}
// PDF operators for page i, inside the same flipped page space the annotations use
function wmOps(wm, i, n, W, H, f) {
  const P = PDFLib, L = wmLayout(wm, i, n, W, H);
  if (!L) return [];
  const a = (L.rot * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a), { cx, cy } = L;
  const ops = [P.beginMarkedContent('Artifact'), P.pushGraphicsState(), P.setGraphicsState(f.ink(clamp(+wm.opacity || 0.25, 0.03, 1))),
               P.concatTransformationMatrix(c, sn, -sn, c, cx - c * cx + sn * cy, cy - sn * cx - c * cy)];
  if (wm.kind === 'image') ops.push(P.concatTransformationMatrix(L.w, 0, 0, -L.h, cx - L.w / 2, cy + L.h / 2), P.drawObject(f.imageName(wm.img)));
  else {
    const label = [...L.text].filter((ch) => f.set.has(ch.codePointAt(0))).join('');
    if (label) {
      const squeeze = (L.w / (f.font.widthOfTextAtSize(label, L.fs) || 1)) * 100;     // the same width as on screen
      ops.push(P.setFillingRgbColor(...hexRgb(wm.color || '#808080')), P.beginText(), P.setFontAndSize(f.name(), L.fs), P.setCharacterSqueeze(squeeze),
               P.setTextMatrix(1, 0, 0, -1, cx - L.w / 2, cy + L.h / 2), P.showText(f.font.encodeText(label)), P.endText());
    }
  }
  ops.push(P.popGraphicsState(), P.endMarkedContent());
  return ops;
}

// ---- the Watermark window ----
let wmEdit = null, wmPrevPage = 0;
function openWatermark() {
  if (FORM.on) return;
  if (!S.pdf) { status('Open a PDF first.', 3000); return; }
  if (S.editor) commitEditor();
  wmEdit = S.wm ? { ...S.wm } : wmLastUsed();
  wmPrevPage = Math.min(currentPage(), S.pages.length - 1);
  $('#wm-preview').dataset.key = '';
  wmFill();
  $('#wm-remove').style.display = S.wm ? '' : 'none';
  $('#dlg-wm').showModal();
  wmRead();
  if (wmEdit.kind === 'text') $('#wm-text').select();
}
function wmFill() {
  $('#wm-text').value = wmEdit.text || '';
  $('#wm-font').value = wmEdit.font in STAMP_FONTS ? wmEdit.font : 'sans';
  $(wmEdit.angle === 'flat' ? '#wm-a-flat' : '#wm-a-diag').checked = true;
  $('#wm-p-' + (wmEdit.pos || 'c')).checked = true;
  $('#wm-size').value = wmEdit.size; $('#wm-opacity').value = Math.round(wmEdit.opacity * 100);
  $('#wm-apply').value = wmEdit.apply; $('#wm-range').value = wmEdit.range || '';
  $('#wm-color-any').value = wmEdit.color;
}
function wmRead() {
  Object.assign(wmEdit, { text: $('#wm-text').value, font: $('#wm-font').value, angle: $('#wm-a-flat').checked ? 'flat' : 'diag',
    pos: $('#wm-p-t').checked ? 't' : $('#wm-p-b').checked ? 'b' : 'c', size: +$('#wm-size').value, opacity: +$('#wm-opacity').value / 100,
    apply: $('#wm-apply').value, range: $('#wm-range').value.trim() });
  const pic = wmEdit.kind === 'image' && S.images[wmEdit.img];
  $('#dlg-wm').classList.toggle('is-pic', !!pic);
  $('#wm-pic').innerHTML = pic ? `<img src="${imgHref(wmEdit.img)}" alt=""><span>Picture watermark</span><button type="button" id="wm-pic-del" title="Use text instead">✕ Use text instead</button>` : '';
  $('#wm-presets').querySelectorAll('[data-wm]').forEach((b) => b.classList.toggle('on', !pic && b.dataset.wm === wmEdit.text.trim()));
  $('#wm-colors').querySelectorAll('[data-c]').forEach((b) => b.classList.toggle('on', b.dataset.c === wmEdit.color));
  $('#wm-colors .custom').classList.toggle('on', !WM_COLORS.includes(wmEdit.color));
  if (!WM_COLORS.includes(wmEdit.color)) $('#wm-colors .custom').style.background = wmEdit.color; else $('#wm-colors .custom').style.background = '';
  $('#wm-size-val').textContent = wmEdit.size >= 100 ? 'Fills the area' : wmEdit.size + '%';
  $('#wm-opacity-val').textContent = wmEdit.opacity <= 0.15 ? 'Faint' : wmEdit.opacity <= 0.3 ? 'Light' : wmEdit.opacity <= 0.45 ? 'Medium' : 'Strong';
  $('#wm-range').style.display = wmEdit.apply === 'list' ? '' : 'none';
  let err = '';
  if (wmEdit.apply === 'list') { const r = parsePages(wmEdit.range, S.pages.length); if (!(r instanceof Set)) err = r; }
  if (!pic && !wmEdit.text.trim()) err = 'Type the watermark\'s wording, or choose a picture.';
  $('#wm-err').textContent = err;
  $('#wm-ok').disabled = !!err;
  wmPreview();
}
async function wmPreview() {
  const pg = S.pages[wmPrevPage], box = $('#wm-preview');
  if (!pg) return;
  const n = S.pages.length, dpr = window.devicePixelRatio || 1;
  $('#wm-pv-label').innerHTML = `Page ${wmPrevPage + 1} of ${n}<small>${wmOn(wmEdit, wmPrevPage, n) ? '' : 'No watermark on this page'}</small>`;
  $('#wm-pv-prev').disabled = wmPrevPage <= 0; $('#wm-pv-next').disabled = wmPrevPage >= n - 1;
  const wpx = 300, hpx = Math.round(wpx * pg.h / pg.w), key = `${wmPrevPage}`;
  if (box.dataset.key !== key) {
    box.dataset.key = key;
    const c = document.createElement('canvas'), vp = pg.proxy.getViewport({ scale: (wpx * dpr) / pg.w });
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    box.style.width = wpx + 'px'; box.style.height = hpx + 'px';
    box.innerHTML = ''; box.appendChild(c);
    box.insertAdjacentHTML('beforeend', `<svg class="wm-ink" viewBox="0 0 ${pg.w} ${pg.h}" preserveAspectRatio="none"></svg><svg viewBox="0 0 ${pg.w} ${pg.h}" preserveAspectRatio="none"></svg>`);
    try { await pg.proxy.render({ canvasContext: c.getContext('2d'), viewport: vp, annotationMode: AM() }).promise; } catch (e) { /* ignore */ }
  }
  const [ink, top] = box.querySelectorAll('svg');
  if (!ink) return;
  ink.innerHTML = wmSvg(wmEdit, wmPrevPage, n, pg.w, pg.h) + S.items.filter((it) => it.page === wmPrevPage && (it.kind === 'highlight' || it.hl)).map((it) => itemSvg(it, 1, true)).join('');
  top.innerHTML = S.items.filter((it) => it.page === wmPrevPage && !(it.kind === 'highlight' || it.hl)).map((it) => itemSvg(it, 1, true)).join('');
}
async function wmUsePicture(file) {
  const pic = await hfLoadPicture(file);
  if (!pic) return;
  Object.assign(wmEdit, { kind: 'image', img: pic.img, ar: pic.ar });
  if (wmEdit.color === '#808080' && wmEdit.opacity <= 0.25) wmEdit.opacity = 0.2;
  wmRead();
}
function wmApply(next) {
  if (next) {
    if (next.kind !== 'image') { next.img = null; next.text = next.text.trim(); }
    const keep = { ...next, picData: next.kind === 'image' ? S.images[next.img] : null };
    if (!hfStore(WM_KEY, keep)) hfStore(WM_KEY, { ...next, kind: 'text', img: null });   // too big to remember with its picture
  }
  S.undo.push({ wm: JSON.stringify(S.wm || null) }); S.redo = [];
  S.wm = next;
  changed();
  status(next ? 'Watermark added. Ctrl+Z undoes; Watermark… again to change it.' : 'Watermark removed.', 6000);
}
function wireWatermark() {
  $('#wm-colors').innerHTML = WM_COLORS.map((c) => `<button type="button" class="swatch" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('') + customSwatch('wm-color-any');
  $('#wm-form').addEventListener('input', wmRead);
  $('#wm-form').addEventListener('change', wmRead);
  $('#wm-colors').onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) { wmEdit.color = b.dataset.c; wmRead(); } };
  $('#wm-color-any').addEventListener('input', (e) => { e.stopPropagation(); wmEdit.color = e.target.value; wmRead(); });
  $('#wm-presets').onclick = (e) => {
    const b = e.target.closest('[data-wm]');
    if (b) { wmEdit.kind = 'text'; $('#wm-text').value = b.dataset.wm; wmRead(); return; }
    if (e.target.closest('#wm-pic-add')) $('#wm-pic-file').click();
  };
  $('#wm-text').addEventListener('input', () => { if (wmEdit.kind === 'image') wmEdit.kind = 'text'; }, true);
  $('#wm-pic-file').onchange = (e) => { wmUsePicture(e.target.files[0]); e.target.value = ''; };
  $('#wm-pic').onclick = (e) => { if (e.target.closest('#wm-pic-del')) { wmEdit.kind = 'text'; wmRead(); $('#wm-text').focus(); } };
  $('#dlg-wm').addEventListener('paste', (e) => {
    const file = [...(e.clipboardData?.files || [])].find((f) => /^image\//.test(f.type));
    if (file) { e.preventDefault(); wmUsePicture(file); }
  });
  $('#wm-pv-prev').onclick = () => { wmPrevPage = Math.max(0, wmPrevPage - 1); wmPreview(); };
  $('#wm-pv-next').onclick = () => { wmPrevPage = Math.min(S.pages.length - 1, wmPrevPage + 1); wmPreview(); };
  $('#wm-cancel').onclick = () => $('#dlg-wm').close();
  $('#wm-remove').onclick = () => { $('#dlg-wm').close(); wmApply(null); };
  $('#wm-ok').onclick = () => { wmRead(); if ($('#wm-ok').disabled) return; $('#dlg-wm').close(); wmApply({ ...wmEdit }); };
}

/* ============================== Find (Ctrl+F) ============================== */
// Searches the words of every page (not only the pages drawn so far), highlights each match on the page
// and steps through them. Text is read from the PDF once per page and kept while the document is open.
const FIND = { q: '', hits: [], cur: -1, token: 0, texts: new Map(), pdf: null, searching: false, timer: 0 };
const findMeasure = document.createElement('canvas').getContext('2d');
async function pageFindText(pi) {
  if (FIND.pdf !== S.pdf) { FIND.texts.clear(); FIND.pdf = S.pdf; }
  let t = FIND.texts.get(pi);
  if (t) return t;
  let items = [];
  try { items = (await S.pages[pi].proxy.getTextContent()).items.filter((it) => typeof it.str === 'string'); } catch (e) { /* no text */ }
  let s = '';
  const ik = [], io = [];
  const add = (ch, k, o) => { s += ch; ik.push(k); io.push(o); };
  items.forEach((it, k) => {
    for (let j = 0; j < it.str.length; j++) {
      const ch = it.str[j];
      if (/\s/.test(ch)) { if (s && !s.endsWith(' ')) add(' ', k, j); continue; }
      const lo = ch.toLowerCase();
      add(lo.length === 1 ? lo : ch, k, j);
    }
    if (it.hasEOL && s && !s.endsWith(' ')) add(' ', k, it.str.length);
  });
  t = { s, items, ik: Int32Array.from(ik), io: Int32Array.from(io) };
  FIND.texts.set(pi, t);
  return t;
}
function findNorm(q) { return q.replace(/\s+/g, ' ').trim().split('').map((c) => { const l = c.toLowerCase(); return l.length === 1 ? l : c; }).join(''); }
// outline of characters a..b-1 of a page's text, as polygons in page points (one per piece of text)
function findPolys(pi, a, b) {
  const t = FIND.texts.get(pi), pg = S.pages[pi], out = [];
  if (!t || !pg) return out;
  let i = a;
  while (i < b) {
    const k = t.ik[i];
    let j = i;
    while (j + 1 < b && t.ik[j + 1] === k) j++;
    const it = t.items[k], str = it.str, tr = it.transform;
    const o0 = t.io[i], o1 = Math.min(str.length, t.io[j] + 1);
    findMeasure.font = '100px Helvetica, Arial, sans-serif';
    const full = findMeasure.measureText(str).width || 1;
    const f0 = findMeasure.measureText(str.slice(0, o0)).width / full, f1 = findMeasure.measureText(str.slice(0, o1)).width / full;
    const ul = Math.hypot(tr[0], tr[1]) || 1, vl = Math.hypot(tr[2], tr[3]) || 1;
    const u = [tr[0] / ul, tr[1] / ul], v = [tr[2] / vl, tr[3] / vl], fs = it.height || vl, W = it.width || 0;
    const pt = (sx, sy) => apply6(pg.transform, tr[4] + u[0] * sx + v[0] * sy, tr[5] + u[1] * sx + v[1] * sy);
    const y0 = -0.24 * fs, y1 = 0.92 * fs;
    if (W > 0) out.push([pt(f0 * W, y0), pt(f1 * W, y0), pt(f1 * W, y1), pt(f0 * W, y1)]);
    i = j + 1;
  }
  return out;
}
function drawFindPage(pi) {
  const pg = S.pages[pi];
  if (!pg?.find) return;
  let html = '';
  FIND.hits.forEach((h, n) => {
    if (h.page !== pi) return;
    for (const poly of findPolys(pi, h.a, h.b)) html += `<polygon class="${n === FIND.cur ? 'cur' : ''}" points="${poly.map((p) => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ')}"/>`;
  });
  pg.find.innerHTML = html;
}
function clearFindMarks() { for (const pg of S.pages) if (pg.find && pg.find.firstChild) pg.find.innerHTML = ''; }
function findCount() {
  const n = FIND.hits.length;
  $('#find-count').textContent = !FIND.q ? '' : FIND.searching ? (n ? `${FIND.cur + 1 || '–'} of ${n}…` : 'Searching…')
    : n ? `${FIND.cur + 1} of ${n}` : FIND.noText ? 'No text: a scan? Try OCR' : 'Not found';
  $('#find').classList.toggle('none', !!FIND.q && !FIND.searching && !n);
}
function showHit(n, scroll = true) {
  const old = FIND.hits[FIND.cur];
  FIND.cur = n;
  const h = FIND.hits[n];
  if (old && old.page !== h?.page) drawFindPage(old.page);
  if (!h) { findCount(); return; }
  drawFindPage(h.page);
  findCount();
  if (!scroll) return;
  const polys = findPolys(h.page, h.a, h.b);
  if (!polys.length) { goToPage(h.page); return; }
  const xs = polys.flat().map((p) => p[0]), ys = polys.flat().map((p) => p[1]);
  const x = (Math.min(...xs) + Math.max(...xs)) / 2, y = (Math.min(...ys) + Math.max(...ys)) / 2;
  const pg = S.pages[h.page], r = pg.el.getBoundingClientRect(), v = viewer.getBoundingClientRect(), sc = r.width / pg.w;
  const sx = r.left + x * sc, sy = r.top + y * sc;
  if (sy < v.top + 40 || sy > v.bottom - 80 || sx < v.left + 20 || sx > v.right - 20) scrollToSpot(h.page, x, y);
}
async function runFind(q) {
  const token = ++FIND.token;
  q = findNorm(q);
  const shown = new Set(FIND.hits.map((h) => h.page));
  FIND.q = q; FIND.hits = []; FIND.cur = -1; FIND.noText = false;
  shown.forEach(drawFindPage);
  if (!q || !S.pdf) { FIND.searching = false; findCount(); return; }
  FIND.searching = true; findCount();
  const start = currentPage(), n = S.pages.length;
  let anyText = false;
  for (let pi = 0; pi < n; pi++) {
    const t = await pageFindText(pi);
    if (token !== FIND.token) return;
    if (t.s) anyText = true;
    let at = t.s.indexOf(q), found = false;
    while (at >= 0) { FIND.hits.push({ page: pi, a: at, b: at + q.length }); found = true; at = t.s.indexOf(q, at + q.length); }
    if (found) {
      if (FIND.cur < 0 && pi >= start) showHit(FIND.hits.findIndex((h) => h.page === pi));
      else drawFindPage(pi);
    }
    if (pi % 15 === 14) { findCount(); await sleep(0); if (token !== FIND.token) return; }
  }
  FIND.searching = false; FIND.noText = !anyText;
  if (FIND.cur < 0 && FIND.hits.length) showHit(0);
  findCount();
}
function findStep(dir) {
  if (!$('#find').classList.contains('on')) { openFind(); return; }
  const q = $('#find-input').value;
  if (FIND.pdf !== S.pdf || findNorm(q) !== FIND.q) { runFind(q); return; }
  const n = FIND.hits.length;
  if (!n) return;
  showHit(((FIND.cur < 0 ? (dir > 0 ? -1 : 0) : FIND.cur) + dir + n) % n);
}
function openFind() {
  if (!S.pdf) return;
  const bar = $('#find'), inp = $('#find-input');
  const sel = window.getSelection()?.toString().replace(/\s+/g, ' ').trim();
  bar.classList.add('on');
  $('#toast').classList.remove('on');           // a message banner would sit over the find bar
  if (sel && sel.length < 80 && !bar.contains(document.activeElement)) inp.value = sel;
  inp.focus(); inp.select();
  if (inp.value && (FIND.pdf !== S.pdf || findNorm(inp.value) !== FIND.q)) runFind(inp.value);
  else if (FIND.hits.length) new Set(FIND.hits.map((h) => h.page)).forEach(drawFindPage);
}
function closeFind() {
  FIND.token++; FIND.searching = false;
  $('#find').classList.remove('on');
  clearFindMarks();
  viewer.focus({ preventScroll: true });
}
$('#find-input').addEventListener('input', (e) => { clearTimeout(FIND.timer); FIND.timer = setTimeout(() => runFind(e.target.value), 220); });
$('#find-input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); clearTimeout(FIND.timer); findStep(e.shiftKey ? -1 : 1); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeFind(); }
});
$('#find-next').onclick = () => findStep(1);
$('#find-prev').onclick = () => findStep(-1);
$('#find-close').onclick = closeFind;
$('#nav-find').onclick = openFind;

/* ============================== Forms: fill in the PDF's own fields ============================== */
// pdf.js draws each field on the page picture with the answer typed here (its "annotation storage");
// see-through boxes laid over the fields take the typing. Saving writes the answers into the real form
// (with pdf.js), so Adobe and other programs see them as filled-in fields.
const AM = () => (FORM.on ? S.pdfjs.AnnotationMode.ENABLE_FORMS : S.pdfjs.AnnotationMode.ENABLE_STORAGE);   // preparing a form: fields drawn by us
/* ============================== calculated fields and number formats ============================== */
// A field can work out its value from other fields: the sum, product, average, smallest or largest of a list
// (Adobe's AFSimple_Calculate), or a formula such as "Qty1 * Price1 + Qty2 * Price2" (Adobe's simplified field
// notation, kept between BVCALC and EVCALC so Adobe's own form editor shows it too). Adobe and Edge run the
// script; pdFU reads the same definitions and does the sums itself (it never runs a file's scripts).
// Number formats are Adobe's AFNumber_Format: decimals, 1,000s separators and a currency sign.
const CALC_OPS = { SUM: 'Sum (+)', PRD: 'Product (×)', AVG: 'Average', MIN: 'Smallest', MAX: 'Largest', F: 'Formula' };
const NUM_DEFAULT = { dec: 2, sep: 0, neg: 0, cur: '', pre: true };
const jsq = (t) => JSON.stringify(String(t));                     // a JavaScript string
const sfnName = (n) => n.replace(/[\s+\-*/()\\]/g, (c) => '\\' + c); // a field name written in a formula
function calcTokens(expr) {
  const out = [];
  let i = 0;
  while (i < expr.length) {
    const c = expr[i], s = i;
    if (/\s/.test(c)) { i++; continue; }
    if ('+-*/()'.includes(c)) { out.push({ t: 'op', v: c, s, e: ++i }); continue; }
    const m = /^(\d+(\.\d*)?|\.\d+)/.exec(expr.slice(i));
    if (m && !/[\p{L}_]/u.test(expr[i + m[0].length] || '')) { i += m[0].length; out.push({ t: 'num', v: +m[0], s, e: i }); continue; }
    let name = '';
    while (i < expr.length && !/[\s+\-*/()]/.test(expr[i])) { if (expr[i] === '\\' && i + 1 < expr.length) i++; name += expr[i++]; }
    out.push({ t: 'name', v: name, s, e: i });
  }
  return out;
}
function calcParse(expr) {                     // the formula as a tree; throws with a plain-words reason
  const tk = calcTokens(expr || '');
  let i = 0;
  const fail = (m) => { throw new Error(m); };
  const prim = () => {
    const t = tk[i++];
    if (!t) fail('The formula stops too soon.');
    if (t.t === 'num') return { n: t.v };
    if (t.t === 'name') return { f: t.v };
    if (t.v === '(') { const e = sum(); if (tk[i++]?.v !== ')') fail('A bracket is not closed.'); return e; }
    if (t.v === '-') return { op: 'neg', a: prim() };
    if (t.v === '+') return prim();
    fail(`"${t.v}" is in the wrong place.`);
  };
  const prod = () => { let a = prim(); while (tk[i]?.t === 'op' && '*/'.includes(tk[i].v)) { const op = tk[i++].v; a = { op, a, b: prim() }; } return a; };
  const sum = () => { let a = prod(); while (tk[i]?.t === 'op' && '+-'.includes(tk[i].v)) { const op = tk[i++].v; a = { op, a, b: prod() }; } return a; };
  if (!tk.length) fail('The formula is empty.');
  const e = sum();
  if (i < tk.length) {
    const t = tk[i];
    fail(t.v === ')' ? 'There is a ) without a (.' : t.t === 'op' ? `"${t.v}" is in the wrong place.`
      : `Two names or numbers in a row ("${tk[i - 1]?.v} ${t.v}"). A name with a space needs a \\ before the space: pick fields on the page to put them in for you.`);
  }
  return e;
}
function calcNames(a, out = []) { if (a.f !== undefined) out.push(a.f); if (a.a) calcNames(a.a, out); if (a.b) calcNames(a.b, out); return out; }
function calcEval(a, get) {
  if (a.n !== undefined) return a.n;
  if (a.f !== undefined) return get(a.f) ?? 0;
  if (a.op === 'neg') return -calcEval(a.a, get);
  const x = calcEval(a.a, get), y = calcEval(a.b, get);
  return a.op === '+' ? x + y : a.op === '-' ? x - y : a.op === '*' ? x * y : x / y;
}
function calcCompile(a) {
  if (a.n !== undefined) return String(a.n);
  if (a.f !== undefined) return `AFMakeNumber(getField(${jsq(a.f)}).value)`;
  if (a.op === 'neg') return `-(${calcCompile(a.a)})`;
  return `(${calcCompile(a.a)} ${a.op} ${calcCompile(a.b)})`;
}
function calcDeps(c) {
  if (!c) return [];
  if (c.op === 'F') { try { return calcNames(calcParse(c.expr)); } catch (e) { return []; } }
  return c.fields || [];
}
function renameInCalc(c, map) {                 // fields were renamed (Map old → new): formulas and lists follow
  if (!c || !map.size) return;
  if (c.fields) c.fields = c.fields.map((n) => map.get(n) ?? n);
  if (c.op === 'F' && c.expr) {
    let x = c.expr;
    for (const t of calcTokens(c.expr).reverse()) if (t.t === 'name' && map.has(t.v)) x = x.slice(0, t.s) + sfnName(map.get(t.v)) + x.slice(t.e);
    c.expr = x;
  }
}
function calcSummary(c) {
  if (c.op === 'JS') return '= (script)';
  if (c.op === 'F') return '= ' + (c.expr || '…');
  return `= ${CALC_OPS[c.op].replace(/ \(.*/, '').toLowerCase()} of ${c.fields.length === 1 ? c.fields[0] : c.fields.length + ' fields'}`;
}
function calcFromJs(js) {
  if (!js) return null;
  const sfn = js.match(/BVCALC([\s\S]*?)EVCALC/);
  if (sfn) return { op: 'F', expr: sfn[1].trim() };
  const m = js.match(/^\s*AFSimple_Calculate\(\s*["'](SUM|PRD|AVG|MIN|MAX)["']\s*,\s*(?:new\s+Array\s*\(([\s\S]*?)\)|\[([\s\S]*?)\])\s*\)\s*;?\s*$/);
  if (m) {
    const list = m[2] ?? m[3] ?? '', fields = [];
    for (const q of list.matchAll(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g)) fields.push((q[1] ?? q[2]).replace(/\\(.)/g, '$1'));
    return { op: m[1], fields };
  }
  return { op: 'JS', js };                       // a script of its own: kept as it is
}
function calcJs(c) {
  if (c.op === 'JS') return c.js;
  if (c.op === 'F') return `/** BVCALC ${c.expr.replace(/\*\//g, '* /')} EVCALC **/\nvar v = ${calcCompile(calcParse(c.expr))};\nevent.value = isFinite(v) ? v : "";`;
  return `AFSimple_Calculate("${c.op}", new Array(${c.fields.map(jsq).join(', ')}));`;
}
function calcValue(c, get) {                     // get(name) → a number or null (empty)
  if (!c || c.op === 'JS') return null;
  if (c.op === 'F') { try { return calcEval(calcParse(c.expr), get); } catch (e) { return null; } }
  const v = c.fields.map((n) => get(n) ?? 0);
  if (!v.length) return null;
  if (c.op === 'SUM') return v.reduce((a, b) => a + b, 0);
  if (c.op === 'PRD') return v.reduce((a, b) => a * b, 1);
  if (c.op === 'AVG') return v.reduce((a, b) => a + b, 0) / v.length;
  return c.op === 'MIN' ? Math.min(...v) : Math.max(...v);
}
function numFromJs(js) {
  const m = js?.match(/AFNumber_Format\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*\d+\s*,\s*["']((?:[^"'\\]|\\.)*)["']\s*,\s*(true|false)\s*\)/);
  return m ? { dec: +m[1], sep: +m[2], neg: +m[3], cur: m[4].replace(/\\(.)/g, '$1'), pre: m[5] === 'true' } : null;
}
function numJs(n, kind) {
  return `AFNumber_${kind}(${n.dec}, ${n.sep}, ${n.neg || 0}, 0, ${jsq(n.cur || '')}, ${n.pre !== false});`;
}
function parseNum(s, n = null) {                 // what someone typed ("£1,234.50") as a number; null when empty or not a number
  let t = String(s ?? '').trim();
  if (!t) return null;
  if (n && (n.sep === 2 || n.sep === 3)) t = t.replace(/\./g, '').replace(',', '.');
  const neg = /^\(.*\)$/.test(t) || /-/.test(t);
  t = t.replace(/[^\d.]/g, '');
  if (!t || t === '.') return null;
  const v = parseFloat(t);
  return Number.isFinite(v) ? (neg ? -v : v) : null;
}
function fmtNumber(v, n) {
  if (v == null || !Number.isFinite(v)) return '';
  const [ip, fp] = Math.abs(v).toFixed(Math.min(10, n.dec)).split('.');
  const group = n.sep === 0 ? ',' : n.sep === 2 ? '.' : '', point = n.sep === 2 || n.sep === 3 ? ',' : '.';
  let s = (group ? ip.replace(/\B(?=(\d{3})+(?!\d))/g, group) : ip) + (fp ? point + fp : '');
  if (n.cur) s = n.pre !== false ? n.cur + s : s + n.cur;
  return v < 0 && +Math.abs(v).toFixed(n.dec) !== 0 ? (n.neg === 2 || n.neg === 3 ? `(${s})` : '-' + s) : s;
}
// the order to work fields out in: anything a field uses comes before it (a loop is left where it is)
function calcOrder(names, depsOf) {
  const out = [], state = new Map(), set = new Set(names);
  const visit = (n) => {
    if (state.get(n)) return;
    state.set(n, 1);
    for (const d of depsOf(n)) if (set.has(d)) visit(d);
    out.push(n);
  };
  names.forEach(visit);
  return out;
}

/* ---------- doing the sums while someone fills in the form ---------- */
function fieldNumber(name) {
  const ws = S.allFields?.get(name);
  if (!ws?.length) return null;
  const w = ws[0];
  if (w.type === 'checkbox' || w.type === 'radiobutton') {      // a ticked box counts as its value ("5"), else nothing
    const on = ws.find((o) => fieldValue(o) === true);
    return on ? parseNum(on.exportValues) : null;
  }
  return parseNum(fieldValue(w), w.num);
}
function runCalcs() {                            // → the pages whose results changed
  const pages = new Set();
  if (scriptsOn()) return pages;                 // the form's own scripts do the sums
  for (const name of S.calcOrder || []) {
    const ws = S.allFields.get(name), w0 = ws[0];
    const v = calcValue(w0.calc, fieldNumber);
    const raw = v == null || !Number.isFinite(v) ? '' : String(+v.toFixed(10));
    for (const w of ws) {
      if (fieldValue(w) === raw) continue;
      storeField(w, raw);
      pages.add(w.page);
      if (w.el && w.el !== document.activeElement) w.el.value = w.num && raw !== '' ? fmtNumber(+raw, w.num) : raw;
    }
  }
  return pages;
}

/* ---------- the form's own scripts, in a sealed-off sandbox ---------- */
// Forms made in Adobe often carry scripts: totals, number and date formats, checks on what was typed, boxes that
// fill in from others. They run in pdf.js's sandbox (the one Firefox uses): a separate small JavaScript engine
// (QuickJS, compiled to WebAssembly) that can only see the form's fields and Adobe's form functions. It can't
// reach this page, the internet, files or pdFU's saved settings. Settings can turn it off; then pdFU
// does the plain sums itself (see runCalcs) and leaves other scripts alone.
const SCRIPTS_KEY = 'quickpdf.formScripts.v1';
const scriptsWanted = () => loadJson(SCRIPTS_KEY, true) !== false;
const SCRIPT = { sb: null, pdf: null, ids: null, user: false, state: new Map() };
// The sandbox runs in a worker of its own. A script that runs on and on (an endless loop, or one eating memory)
// would otherwise freeze pdFU: here the page sees it has stopped answering, ends the worker and carries on.
const SB_LIMIT = 4000;                         // ms one script event may take before it counts as stuck
let sandboxUrl = null;
async function newSandbox(data) {              // → { dispatchEvent, nukeSandbox } once the sandbox has started
  const url = (sandboxUrl ||= await blobUrl('sandbox-worker.mjs', 'text/javascript'));
  const wasm = await resource('quickjs.wasm');
  const w = new Worker(url, { type: 'module', name: 'form scripts' });
  const sb = {
    n: 0, pending: new Map(), updates: [], dead: false, ready: false, timer: 0,
    dispatchEvent(ev) {
      if (sb.dead) return;
      const n = ++sb.n;
      sb.pending.set(n, performance.now());
      w.postMessage({ t: 'event', n, ev });
      if (!sb.timer) sb.timer = setInterval(watch, 500);
    },
    nukeSandbox() { if (sb.dead) return; sb.dead = true; clearInterval(sb.timer); w.terminate(); },
  };
  const watch = () => {
    const now = performance.now();
    for (const t of sb.pending.values()) if (now - t > SB_LIMIT) { scriptsStuck(sb, 'stopped responding'); return; }
    if (!sb.pending.size) { clearInterval(sb.timer); sb.timer = 0; }
  };
  return new Promise((ok, fail) => {
    const giveUp = setTimeout(() => { sb.nukeSandbox(); fail(new Error('the form scripts took too long to start')); }, 8000);
    const broken = (msg) => { clearTimeout(giveUp); if (sb.ready) scriptsStuck(sb, 'stopped working'); else { sb.nukeSandbox(); fail(new Error(msg)); } };
    w.onmessage = (e) => {
      const m = e.data;
      if (sb.dead) return;
      if (m.t === 'ready') { clearTimeout(giveUp); sb.ready = true; ok(sb); }
      else if (m.t === 'done') sb.pending.delete(m.n);
      else if (m.t === 'update') {
        const now = performance.now();
        sb.updates.push(now);
        while (now - sb.updates[0] > 1000) sb.updates.shift();
        if (sb.updates.length > 5000) { scriptsStuck(sb, 'kept the page too busy'); return; }
        window.dispatchEvent(new CustomEvent('updatefromsandbox', { detail: m.d }));
      } else if (m.t === 'alert') scriptAlert(m.m);
      else if (m.t === 'error') { if (m.n) sb.pending.delete(m.n); if (m.fatal) broken(m.m); else console.warn('Form script:', m.m); }
    };
    w.onerror = (e) => { e.preventDefault?.(); broken(e.message || 'the form scripts failed'); };
    w.postMessage({ t: 'create', wasm, data });
  });
}
function scriptsStuck(sb, why) {               // end a runaway sandbox; pdFU does the plain totals from here on
  if (SCRIPT.sb !== sb) { sb.nukeSandbox(); return; }
  const pdf = SCRIPT.pdf;
  stopScripts();
  SCRIPT.off = pdf;                            // not again for this file
  if (pdf !== S.pdf) return;
  const pages = runCalcs();
  if (pages?.size) refreshFieldPages(pages);
  toast(`⚠ This form's own scripts ${why}`, 'pdFU stopped them for this file. Totals are still added up; the form\'s other scripts are off.', 9000, true);
}
let scriptAlerts = [];
function scriptAlert(msg) {                    // a form's message: as Adobe shows it, but never a flood of them
  if (!scriptsOn()) return;
  const now = Date.now();
  scriptAlerts = scriptAlerts.filter((t) => now - t < 10000);
  if (scriptAlerts.length >= 3) { toast('Form message', msg.slice(0, 200), 5000); return; }
  scriptAlerts.push(now);
  alert(msg);
}
// printing or saving asked for by a script: only straight after a click or key press, and not over and over
SCRIPT.lastUser = 0;
for (const t of ['pointerdown', 'keydown']) window.addEventListener(t, () => { SCRIPT.lastUser = Date.now(); }, true);
function scriptMay(what) {
  const now = Date.now();
  if (now - SCRIPT.lastUser > 2000 || now - (SCRIPT['last' + what] || 0) < 10000) return false;
  SCRIPT['last' + what] = now;
  return true;
}
function stopScripts() {
  const sb = SCRIPT.sb;
  Object.assign(SCRIPT, { sb: null, pdf: null, ids: null, user: false, state: new Map() });
  if (sb) try { sb.nukeSandbox(); } catch (e) { /* gone already */ }
}
const scriptsOn = () => !!SCRIPT.sb && SCRIPT.pdf === S.pdf;
function toSandbox(ev, user = true) {
  const sb = SCRIPT.sb;
  if (!sb || SCRIPT.pdf !== S.pdf) return;
  if (user) SCRIPT.user = true;
  setTimeout(() => { if (SCRIPT.sb === sb) sb.dispatchEvent(ev); }, 0);
}
async function startScripts(pdf, objs, restored) {
  stopScripts();
  if (!scriptsWanted() || !objs || SCRIPT.off === pdf) return false;
  const has = (o) => o?.actions && (o.actions instanceof Map ? o.actions.size : Object.keys(o.actions).length);
  const list = objs instanceof Map ? [...objs.values()].flat() : Object.values(objs).flat();
  let docActions = null, order = null, meta = null;
  try { [docActions, order, meta] = await Promise.all([pdf.getJSActions(), pdf.getCalculationOrderIds(), pdf.getMetadata().catch(() => null)]); }
  catch (e) { return false; }
  if (!list.some(has) && !docActions) return false;          // nothing to run: no sandbox at all
  if (pdf !== S.pdf) return false;
  try {
    const sb = await newSandbox({ objects: objs, calculationOrder: order, appInfo: { platform: navigator.platform, language: navigator.language },
                                  docInfo: { ...(meta?.info || {}), filename: S.fileName || '', numPages: pdf.numPages, actions: docActions } });
    if (pdf !== S.pdf) { sb.nukeSandbox(); return false; }
    Object.assign(SCRIPT, { sb, pdf, ids: new Set(list.map((o) => o.id)), user: false, state: new Map() });
  } catch (e) { console.warn('Form scripts could not start; doing plain sums instead', e); stopScripts(); return false; }
  toSandbox({ id: 'doc', name: 'Open' }, false);
  const cur = currentPage(), pg = S.pages[cur];
  pg?.proxy?.getJSActions().then((actions) => toSandbox({ id: 'page', name: 'PageOpen', pageNumber: cur + 1, actions }, false)).catch(() => {});
  // answers brought back by recovery: tell the scripts, so the totals take them in
  for (const [id, v] of Object.entries(restored || {})) {
    const w = S.widgetById.get(id);
    if (w?.type === 'text') toSandbox({ id, name: 'Keystroke', value: String(v ?? ''), willCommit: true, commitKey: 1, selStart: 0, selEnd: 0 }, false);
  }
  return true;
}
const fieldState = (id) => SCRIPT.state.get(id) || SCRIPT.state.set(id, { formatted: null, committed: null, focused: false, waiting: false, queue: [], commitLater: null }).get(id);
let scriptPages = new Set(), scriptTimer = 0;
// what the scripts change: values, formatted values, hidden or locked fields; also a few viewer commands
window.addEventListener('updatefromsandbox', (e) => {
  if (!scriptsOn()) return;
  const d = { ...(e.detail || {}) }, { id, siblings, command, value } = d;
  if (!id) {
    if (command === 'print') { if (scriptMay('Print')) printDoc(); }
    else if (command === 'SaveAs') { if (scriptMay('Save')) saveAs(); }
    else if (command === 'page-num') goToPage(value);
    else if (command === 'FirstPage') goToPage(0);
    else if (command === 'LastPage') goToPage(S.pages.length - 1);
    else if (command === 'NextPage') goToPage(currentPage() + 1);
    else if (command === 'PrevPage') goToPage(currentPage() - 1);
    else if (command === 'error') console.warn('Form script:', value);
    else if (command === 'println') console.log('Form script:', value);
    return;
  }
  delete d.id; delete d.siblings;
  for (const fid of siblings ? [id, ...siblings] : [id]) {
    const w = S.widgetById.get(fid);
    if (!w) { if (SCRIPT.ids?.has(fid)) S.pdf.annotationStorage.setValue(fid, d); continue; }
    if (scriptUpdate(w, d)) scriptPages.add(w.page);
  }
  clearTimeout(scriptTimer);
  scriptTimer = setTimeout(() => { const p = scriptPages; scriptPages = new Set(); if (p.size) refreshFieldPages(p); }, 30);
});
function scriptUpdate(w, d) {                   // → true when the page needs drawing again
  const el = w.el, st = fieldState(w.id), store = S.pdf.annotationStorage;
  let redraw = false;
  if ('value' in d) {
    let v = d.value;
    if (w.type === 'checkbox') v = v !== 'Off' && v !== false && v != null;
    else if (w.type === 'radiobutton') v = v === true || (v != null && v === w.exportValues);
    else v = v == null ? '' : String(v);
    if (fieldValue(w) !== v) { if (SCRIPT.user) { S.dirty = true; updateTitle(); } redraw = true; }
    S.formVals[w.id] = v;
    store.setValue(w.id, { value: v });
    st.formatted = null;
    if (el && 'value' in el && w.type !== 'checkbox' && w.type !== 'radiobutton') el.value = v;
  }
  if ('formattedValue' in d && w.type === 'text') {
    st.formatted = d.formattedValue;
    store.setValue(w.id, { formattedValue: d.formattedValue });
    if (el && el !== document.activeElement && d.formattedValue != null) el.value = d.formattedValue;
    redraw = true;
  }
  if (d.selRange && el === document.activeElement && el.setSelectionRange) try { el.setSelectionRange(...d.selRange); } catch (e) { /* not a text box */ }
  if (d.selRange && st.waiting && el) setTimeout(() => keyDone(w, el), 0);       // the answer to a key: the next one can go
  const hide = 'hidden' in d ? !!d.hidden : 'display' in d ? d.display % 2 === 1 : null;
  if (hide !== null) { if (el) el.style.visibility = hide ? 'hidden' : ''; store.setValue(w.id, { noView: hide, noPrint: hide }); redraw = true; }
  if ('print' in d) store.setValue(w.id, { noPrint: !d.print });
  if ('readonly' in d && el) el.disabled = !!d.readonly;
  if ('editable' in d && el) el.disabled = !d.editable;
  if ('charLimit' in d && el && 'maxLength' in el) { if (d.charLimit) el.maxLength = d.charLimit; else el.removeAttribute('maxLength'); }
  if (d.focus && el) setTimeout(() => el.focus(), 0);
  if (Array.isArray(d.items) && el?.tagName === 'SELECT') {
    el.innerHTML = d.items.map((o) => `<option value="${esc(o.exportValue)}">${esc(o.displayValue)}</option>`).join('');
    store.setValue(w.id, { items: d.items });
  }
  return redraw;
}
// what someone does in a field, told to the scripts the way Adobe and Firefox tell them
const hasAction = (w, k) => (w.actions instanceof Map ? w.actions.has(k) : !!w.actions?.[k]);
pagesEl.addEventListener('focusin', (e) => {
  const el = e.target.closest('.qp-field'), w = el && S.fieldById.get(el.dataset.fid);
  if (!w || !scriptsOn()) return;
  const st = fieldState(w.id);
  if (st.focused) return;
  st.focused = true;
  if (w.type === 'text') { st.committed = el.value; st.commitKey = 1; }
  if (hasAction(w, 'Focus')) toSandbox({ id: w.id, name: 'Focus', value: 'value' in el && w.type !== 'checkbox' && w.type !== 'radiobutton' ? el.value : fieldValue(w) });
});
pagesEl.addEventListener('focusout', (e) => {
  const el = e.target.closest('.qp-field'), w = el && S.fieldById.get(el.dataset.fid);
  if (!w || !scriptsOn()) return;
  const st = fieldState(w.id);
  st.focused = false;
  if (w.type === 'text') commitText(w, el, st.commitKey || 1);
  if (hasAction(w, 'Blur')) toSandbox({ id: w.id, name: 'Blur', value: w.type === 'text' ? el.value : fieldValue(w) });
  if (w.type === 'text' && st.formatted != null) setTimeout(() => { if (document.activeElement !== el && st.formatted != null) el.value = st.formatted; }, 0);
});
pagesEl.addEventListener('keydown', (e) => {
  const el = e.target.closest('.qp-field'), w = el && S.fieldById.get(el.dataset.fid);
  if (!w || w.type !== 'text' || !scriptsOn()) return;
  const st = fieldState(w.id);
  st.commitKey = 1;
  let key = -1;
  if (e.key === 'Escape') key = 0;
  else if (e.key === 'Enter' && el.tagName !== 'TEXTAREA') key = 2;
  else if (e.key === 'Tab') st.commitKey = 3;
  else if ((st.waiting || st.queue.length) && /^(Home|End|ArrowLeft|ArrowRight)$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault(); st.queue.push({ nav: e.key, shift: e.shiftKey });     // moving the caret waits for the keys before it
  }
  if (key !== -1) commitText(w, el, key);
}, true);
function commitText(w, el, key) {                // Enter, Tab, Esc or leaving the field: the script checks the whole value
  const st = fieldState(w.id);
  if (st.waiting || st.queue.length) { st.commitLater = key; return; }      // after the keys still on their way
  if (st.committed === el.value) return;
  st.committed = el.value;
  toSandbox({ id: w.id, name: 'Keystroke', value: el.value, willCommit: true, commitKey: key, selStart: el.selectionStart, selEnd: el.selectionEnd });
}
// a field with its own keystroke script (numbers only, dates…): each key goes to the script, which answers with the new value
pagesEl.addEventListener('beforeinput', (e) => {
  const el = e.target.closest('.qp-field'), w = el && S.fieldById.get(el.dataset.fid);
  if (!w || w.type !== 'text' || !scriptsOn() || !hasAction(w, 'Keystroke') || e.isComposing) return;
  const key = { type: e.inputType, data: e.data ?? (e.inputType === 'insertFromPaste' || e.inputType === 'insertFromDrop' ? e.dataTransfer?.getData('text/plain') || '' : '') };
  e.preventDefault();
  const st = fieldState(w.id);
  if (st.waiting) st.queue.push(key);            // typing faster than the script answers: each key waits its turn
  else sendKey(w, el, key);
});
function sendKey(w, el, key) {
  const st = fieldState(w.id), { value, selectionStart: a, selectionEnd: b } = el;
  let s0 = a, s1 = b;
  if (key.type === 'deleteContentBackward' && a === b) s0 = Math.max(0, a - 1);
  else if (key.type === 'deleteContentForward' && a === b) s1 = b + 1;
  else if (key.type === 'deleteWordBackward') { while (s0 > 0 && !/\w/.test(value[s0 - 1])) s0--; while (s0 > 0 && /\w/.test(value[s0 - 1])) s0--; }
  else if (key.type === 'deleteWordForward') { const m = value.substring(a).match(/^\W*\w*/); if (m) s1 += m[0].length; }
  st.committed = null; st.waiting = true;
  clearTimeout(st.timer);
  st.timer = setTimeout(() => keyDone(w, el), 500);        // a script that never answers doesn't hold the field forever
  toSandbox({ id: w.id, name: 'Keystroke', value, change: key.data || '', willCommit: false, selStart: s0, selEnd: s1 });
}
function moveCaret(el, { nav, shift }) {
  const n = el.value.length, a = el.selectionStart, b = el.selectionEnd, back = el.selectionDirection === 'backward';
  const head = back ? a : b, anchor = back ? b : a;
  const to = nav === 'Home' ? 0 : nav === 'End' ? n : Math.max(0, Math.min(n, (shift ? head : nav === 'ArrowLeft' ? a : b) + (shift || a === b ? (nav === 'ArrowLeft' ? -1 : 1) : 0)));
  if (!shift) el.setSelectionRange(to, to);
  else el.setSelectionRange(Math.min(anchor, to), Math.max(anchor, to), to < anchor ? 'backward' : 'forward');
}
function keyDone(w, el) {
  const st = fieldState(w.id);
  if (!st.waiting) return;
  st.waiting = false; clearTimeout(st.timer);
  while (st.queue.length && st.queue[0].nav) moveCaret(el, st.queue.shift());
  if (st.queue.length) sendKey(w, el, st.queue.shift());
  else if (st.commitLater != null) { const k = st.commitLater; st.commitLater = null; commitText(w, el, k); }
}
function scriptChoice(w, el) {                   // a tick box, radio button or list changed
  if (!scriptsOn()) return;
  if (w.type === 'combobox' || w.type === 'listbox') {
    const opt = el.selectedOptions?.[0];
    toSandbox({ id: w.id, name: 'Keystroke', value: el.value, change: opt?.textContent ?? el.value, changeEx: el.value, willCommit: true, commitKey: 1, keyDown: false });
    for (const name of ['Validate', 'Action']) if (hasAction(w, name)) toSandbox({ id: w.id, name, value: el.value });
  } else {
    const v = fieldValue(w);
    for (const name of ['Validate', 'Action']) toSandbox({ id: w.id, name, value: v });
  }
}
let calcTimer = 0;
function calcSoon() {                            // typing: the totals follow a moment later
  if (!S.calcOrder?.length || scriptsOn()) return;
  clearTimeout(calcTimer);
  calcTimer = setTimeout(() => { const p = runCalcs(); if (p.size) refreshFieldPages(p); }, 120);
}
const FIELD_TYPES = new Set(['text', 'checkbox', 'radiobutton', 'combobox', 'listbox']);
S.fields = new Map(); S.fieldById = new Map(); S.formVals = {};
let formToken = 0;
async function loadFormFields(vals = null) {
  const pdf = S.pdf, token = S.docToken, mine = ++formToken;
  S.fields = new Map(); S.fieldById = new Map(); S.formVals = {};
  let objs = null;
  try { objs = await pdf.getFieldObjects(); } catch (e) { console.warn('form fields', e); }
  if (pdf !== S.pdf || token !== S.docToken || mine !== formToken) return 0;
  S.allFields = new Map(); S.calcOrder = []; S.widgetById = new Map();
  stopScripts();
  const jsOf = (f, k) => { const a = f.actions instanceof Map ? f.actions.get(k) : f.actions?.[k]; return Array.isArray(a) ? a.join('\n') : a || ''; };
  for (const [name, list] of (objs instanceof Map ? [...objs] : Object.entries(objs || {}))) {   // a Map in pdf.js 6
    for (const f of list) {
      if (!FIELD_TYPES.has(f.type)) continue;
      const w = { ...f, name };
      if (f.type === 'text') { w.num = numFromJs(jsOf(f, 'Format')); w.calc = calcFromJs(jsOf(f, 'Calculate')); if (w.calc?.op === 'JS') w.calc = null; }
      if (!S.allFields.has(name)) S.allFields.set(name, []);
      S.allFields.get(name).push(w);
      S.widgetById.set(w.id, w);
      if (!f.editable || f.hidden || !f.rect || !(f.page >= 0) || !S.pages[f.page]) continue;
      if (!S.fields.has(f.page)) S.fields.set(f.page, []);
      S.fields.get(f.page).push(w);
      S.fieldById.set(w.id, w);
    }
  }
  const calcs = [...S.allFields].filter(([, ws]) => ws[0].calc).map(([n]) => n);
  S.calcOrder = calcOrder(calcs, (n) => calcDeps(S.allFields.get(n)[0].calc));
  if (vals) for (const [id, v] of Object.entries(vals)) { const w = S.fieldById.get(id); if (w) storeField(w, v); }
  S.fieldTabs = S.fieldById.size ? await fieldTabOrder(S.baseBytes) : null;
  if (pdf !== S.pdf || token !== S.docToken || mine !== formToken) return 0;
  for (const pg of S.pages) placeFields(pg);
  if (!FORM.on && await startScripts(pdf, objs, vals)) { if (pdf !== S.pdf) return 0; }
  else if (vals) runCalcs();
  if (vals && Object.keys(S.formVals).length) refreshFieldPages(new Set([...S.fields.keys()]));
  return S.fieldById.size;
}
function fieldValue(w) {                      // what the field holds now: text, true/false for ticks, export value for lists
  if (w.id in S.formVals) return S.formVals[w.id];
  if (w.type === 'checkbox' || w.type === 'radiobutton') return w.value === w.exportValues;
  if (w.type === 'text') return w.value || '';
  return w.value ?? '';
}
function storeField(w, v) {                    // a number field keeps the number, and shows it formatted ("£1,234.50")
  S.formVals[w.id] = v;
  const n = w.num && typeof v === 'string' ? parseNum(v, w.num) : null;
  S.pdf.annotationStorage.setValue(w.id, n == null ? { value: v } : { value: v, formattedValue: fmtNumber(n, w.num) });
}
function sameName(w) { const out = []; for (const list of S.fields.values()) for (const o of list) if (o.name === w.name) out.push(o); return out; }
function setField(w, v, from = null) {         // a change by the user: the same field elsewhere follows
  const pages = new Set();
  for (const o of sameName(w)) {
    let ov = v;
    if (w.type === 'checkbox' && o.type === 'checkbox') ov = !!v && o.exportValues === w.exportValues;
    else if (w.type === 'radiobutton' && o.type === 'radiobutton') ov = o.id === w.id ? true : (o.exportValues === w.exportValues && !!v);
    else if (o.type !== w.type) continue;
    if (fieldValue(o) === ov && o.id in S.formVals) continue;
    storeField(o, ov);
    pages.add(o.page);
    if (o.el && o.el !== from && 'value' in o.el && o.type !== 'checkbox' && o.type !== 'radiobutton') o.el.value = ov ?? '';
  }
  S.dirty = true; updateTitle();
  return pages;
}
function refreshFieldPages(pages) {           // draw those pages again, with the answers
  for (const pi of pages) { const pg = S.pages[pi]; if (pg) { pg.gen = (pg.gen || 0) + 1; pg.baseScale = 0; if (pg.detail) pg.detailScale = 0; } }
  scheduleRender(0);
}
// how Tab goes through each page's fields, as Adobe and Edge do it: the page's Rows or Columns setting, else the
// order the page lists its fields in (Map: field id → place in the list)
async function fieldTabOrder(bytes) {
  const out = new Map();
  if (!bytes || bytes.length > 40e6) return out;                    // a huge file: reading order will do
  try {
    const P = PDFLib, doc = await P.PDFDocument.load(bytes, { updateMetadata: false });
    doc.getPages().forEach((page, i) => {
      const t = page.node.get(P.PDFName.of('Tabs'))?.decodeText?.();
      if (t === 'R' || t === 'C') { out.set(i, t); return; }
      const a = page.node.Annots(), m = new Map();
      if (a) for (let k = 0; k < a.size(); k++) { const r = a.get(k); if (r instanceof P.PDFRef) m.set(`${r.objectNumber}R${r.generationNumber || ''}`, k); }
      out.set(i, m);
    });
  } catch (e) { console.warn('tab order', e); }
  return out;
}
function placeFields(pg) {
  pg.forms?.remove(); pg.forms = null;
  const list = S.fields.get(pg.index);
  if (!list?.length) return;
  const box = document.createElement('div');
  box.className = 'forms';
  const how = S.fieldTabs?.get(pg.index);
  let order;
  if (how instanceof Map && list.every((w) => how.has(w.id))) order = list.slice().sort((a, b) => how.get(a.id) - how.get(b.id));
  else {                                                     // rows (also when unknown) or columns, as the form builder shows them
    const boxes = list.map((f) => { const a = apply6(pg.transform, f.rect[0], f.rect[1]), b = apply6(pg.transform, f.rect[2], f.rect[3]);
      return { f, x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: Math.abs(b[0] - a[0]), h: Math.abs(b[1] - a[1]) }; });
    order = bandOrder(boxes, how === 'C').map((o) => o.f);
  }
  for (const w of order) {
    const [x1, y1, x2, y2] = w.rect;
    const pts = [[x1, y1], [x2, y1], [x1, y2], [x2, y2]].map(([x, y]) => apply6(pg.transform, x, y));
    const l = Math.min(...pts.map((p) => p[0])), r = Math.max(...pts.map((p) => p[0]));
    const t = Math.min(...pts.map((p) => p[1])), b = Math.max(...pts.map((p) => p[1]));
    let el;
    if (w.type === 'text') {
      el = document.createElement(w.multiline ? 'textarea' : 'input');
      if (!w.multiline) el.type = w.password ? 'password' : 'text';
      if (w.charLimit > 0) el.maxLength = w.charLimit;
      el.value = fieldValue(w);
      el.spellcheck = false;
    } else if (w.type === 'combobox' || w.type === 'listbox') {
      el = document.createElement('select');
      const cur = fieldValue(w);
      el.innerHTML = (w.items || []).map((o) => `<option value="${esc(o.exportValue)}">${esc(o.displayValue)}</option>`).join('');
      if (!(w.items || []).some((o) => o.exportValue === cur)) el.insertAdjacentHTML('afterbegin', '<option value="" hidden></option>');
      el.value = cur ?? '';
    } else {
      el = document.createElement('button');
      el.type = 'button';
    }
    el.className = 'qp-field f-' + w.type;
    el.title = w.name;
    Object.assign(el.style, { left: (l / pg.w) * 100 + '%', top: (t / pg.h) * 100 + '%', width: ((r - l) / pg.w) * 100 + '%', height: ((b - t) / pg.h) * 100 + '%' });
    el.style.setProperty('--fs', Math.max(6, Math.min(12, (b - t) * (w.multiline ? 0.5 : 0.7))));
    el.dataset.fid = w.id;
    w.el = el;
    box.appendChild(el);
  }
  pg.forms = box;
  pg.el.appendChild(box);
}
pagesEl.addEventListener('input', (e) => {
  const el = e.target.closest('.qp-field'), w = el && S.fieldById.get(el.dataset.fid);
  if (!w || w.type !== 'text') return;
  setField(w, el.value, el);
  calcSoon();
});
pagesEl.addEventListener('change', (e) => {
  const el = e.target.closest('.qp-field'), w = el && S.fieldById.get(el.dataset.fid);
  if (!w) return;
  if (w.type === 'text') refreshFieldPages(new Set([...sameName(w).map((o) => o.page), ...runCalcs()]));
  else if (w.type === 'combobox' || w.type === 'listbox') { refreshFieldPages(new Set([...setField(w, el.value, el), ...runCalcs()])); scriptChoice(w, el); }
});
pagesEl.addEventListener('click', (e) => {
  const el = e.target.closest('.qp-field'), w = el && S.fieldById.get(el.dataset.fid);
  if (!w || (w.type !== 'checkbox' && w.type !== 'radiobutton')) return;
  refreshFieldPages(new Set([...setField(w, w.type === 'radiobutton' ? true : !fieldValue(w)), ...runCalcs()]));
  scriptChoice(w, el);
});
pagesEl.addEventListener('focusin', (e) => { const el = e.target.closest('.qp-field'); if (el) el.classList.add('editing'); });
pagesEl.addEventListener('focusout', (e) => {
  const el = e.target.closest('.qp-field'), w = el && S.fieldById.get(el.dataset.fid);
  if (!el) return;
  if (w?.type === 'text') { refreshFieldPages(sameName(w).map((o) => o.page)); setTimeout(() => el.classList.remove('editing'), 250); }
  else el.classList.remove('editing');
});
pagesEl.addEventListener('keydown', (e) => {
  const el = e.target.closest('.qp-field');
  if (el && e.key === 'Escape') { e.stopPropagation(); el.blur(); viewer.focus({ preventScroll: true }); }
});
// one of our own markups on top of a field: clicking takes the markup, not the field
pagesEl.addEventListener('mousedown', (e) => {
  if (S.tool !== 'select' || !e.target.closest('.qp-field')) return;
  const pg = pageAt(e.clientX, e.clientY);
  if (pg) { const [x, y] = toPage(pg, e); if (hitItem(pg.index, x, y) || hitHandle(pg.index, x, y)) e.preventDefault(); }
}, true);
// the file with the answers written in (the clean copy itself when nothing was typed)
async function currentBytes() {
  if (!S.pdf || !Object.keys(S.formVals).length) return S.baseBytes;
  return new Uint8Array(await S.pdf.saveDocument());
}

/* ============================== Form builder (Prepare form) ============================== */
// A mode like the Pages view: the PDF's fields become boxes you can add, move, resize, rename and set up.
// While it's on, the page pictures leave the fields out (we draw the boxes), and the other markups are locked.
// Done writes real form fields into the clean copy of the PDF (untouched fields from other programs stay
// exactly as they were) and reopens it, so the form can be filled in straight away. Ctrl+Z after Done undoes it all.
const FIELD_TYPES_UI = [
  ['text', 'Text', 'One line of text'], ['multiline', 'Multi-line', 'A box for several lines of text'],
  ['check', 'Tick box', 'A box to tick'], ['radio', 'Radio button', 'Pick one of several: buttons with the same name form a group'],
  ['dropdown', 'Drop-down', 'Pick from a list'], ['date', 'Date', 'A date (Adobe shows a date picker)'],
  ['signature', 'Signature', 'An empty box someone signs in Adobe (with a digital ID)'],
];
const FIELD_DEFAULT = { text: [160, 18], multiline: [240, 56], check: [12, 12], radio: [12, 12], dropdown: [130, 18], date: [96, 18], signature: [180, 42] };
const FIELD_WORD = { text: 'Text', multiline: 'Text', check: 'Tick box', radio: 'Choice', dropdown: 'List', date: 'Date', signature: 'Signature' };
const DATE_FORMATS = ['dd/mm/yyyy', 'mm/dd/yyyy', 'yyyy-mm-dd', 'd mmm yyyy'];
const FIELD_PROPS = ['ftype', 'name', 'opt', 'options', 'value', 'fontSize', 'align', 'maxLen', 'dateFmt', 'required', 'readOnly', 'border',
                     'font', 'color', 'bc', 'bw', 'bg', 'num', 'calc', 'aaJs'];
// the fonts every PDF reader has built in: [name shown, pdf-lib name, CSS for the preview, weight]
const STD_FONTS = {
  Helv: ['Helvetica', 'Helvetica', 'Helvetica, Arial, sans-serif', 400], HeBo: ['Helvetica Bold', 'HelveticaBold', 'Helvetica, Arial, sans-serif', 700],
  TiRo: ['Times', 'TimesRoman', '"Times New Roman", Times, serif', 400], TiBo: ['Times Bold', 'TimesRomanBold', '"Times New Roman", Times, serif', 700],
  Cour: ['Courier', 'Courier', '"Courier New", Courier, monospace', 400], CoBo: ['Courier Bold', 'CourierBold', '"Courier New", Courier, monospace', 700],
};
// how a new field looks when there is nothing to match: Helvetica in black, a thin grey border, no fill
const FIELD_STYLE = { font: 'Helv', color: '#000000', bc: '#737373', bw: 1, bg: '' };
const unitHex = (a) => '#' + a.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('');
function pdfColorHex(c) {                                  // PDF colour numbers (grey, RGB or CMYK) as #rrggbb; '' for none
  if (!c?.length) return '';
  if (c.length === 1) return unitHex([c[0], c[0], c[0]]);
  if (c.length === 3) return unitHex(c);
  if (c.length === 4) return unitHex([0, 1, 2].map((i) => (1 - c[i]) * (1 - c[3])));
  return '';
}
function stdFontFor(base) {                                // the built-in font nearest a font's name (Arial → Helvetica, Garamond → Times…)
  const b = base.replace(/^[A-Z]{6}\+/, ''), bold = /bold|black|heavy|semibold|demi|,bd\b|-bd\b/i.test(b);
  const fam = /courier|mono|consol/i.test(b) ? 'Co' : /times|roman|serif|georgia|garamond|cambria|antiqua|palatino|minion/i.test(b) && !/sans/i.test(b) ? 'Ti' : 'He';
  return { He: bold ? 'HeBo' : 'Helv', Ti: bold ? 'TiBo' : 'TiRo', Co: bold ? 'CoBo' : 'Cour' }[fam];
}
function fieldFontCss(font) {                              // [family, weight] for drawing a field's font on screen
  const dr = font?.startsWith('dr:') ? FORM.drFonts.find((d) => d.key === font.slice(3)) : null;
  const std = STD_FONTS[dr ? dr.std : font] || STD_FONTS.Helv;
  return [dr ? `"${dr.label}", ${std[2]}` : std[2], std[3]];
}
const FORM = { on: false, type: 'text', bytes: null, orig: [], drFonts: [], undoLen: 0, redoBefore: null, itemsBefore: null, before: null, panelKey: null,
               tabView: false, tabSig: '', tabNext: null, tabNums: null };
const isField = (it) => it.kind === 'field';
const defaultDateFmt = () => (/^en-US/i.test(navigator.language || '') ? 'mm/dd/yyyy' : 'dd/mm/yyyy');
function fieldSig(its) {
  return JSON.stringify(its.map((it) => [it.page, +it.x.toFixed(2), +it.y.toFixed(2), +it.w.toFixed(2), +it.h.toFixed(2), ...FIELD_PROPS.map((k) => it[k] ?? null)]));
}
function fieldSvg(it, z) {
  const sel = S.selected.has(it.id), c = '#2f6fdf', sw = `stroke-width="${sel ? 1.6 : 1}" vector-effect="non-scaling-stroke"`;
  const fs = Math.max(4, Math.min(it.h * 0.62, it.fontSize || 11));
  const [ff, fw] = fieldFontCss(it.font), ink = it.color || '#222';
  let out = it.bg ? `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="${esc(it.bg)}"${it.ftype === 'radio' ? ` rx="${Math.min(it.w, it.h) / 2}"` : ''}/>` : '';
  out += `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="rgb(66 133 244 / 0.16)" stroke="${c}" ${sw}${it.ftype === 'radio' ? ` rx="${Math.min(it.w, it.h) / 2}"` : ''}/>`;
  const cx = it.x + it.w / 2, cy = it.y + it.h / 2, m = Math.min(it.w, it.h);
  if (it.ftype === 'check' && it.value) out += `<path d="M${it.x + m * 0.2} ${cy} L${it.x + m * 0.42} ${it.y + m * 0.75} L${it.x + m * 0.82} ${it.y + m * 0.25}" fill="none" stroke="#111" stroke-width="${m * 0.12}"/>`;
  if (it.ftype === 'radio' && it.value) out += `<circle cx="${cx}" cy="${cy}" r="${m * 0.22}" fill="#111"/>`;
  const txt = (s, x, anchor = 'start', fill = '#555', own = true) => `<text x="${x}" y="${cy}" dy="0.35em" font-size="${fs}" font-family="${esc(own ? ff : FONT_CSS)}" font-weight="${own ? fw : 400}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`;
  const ax = it.align === 1 ? cx : it.align === 2 ? it.x + it.w - 2 : it.x + 2, an = it.align === 1 ? 'middle' : it.align === 2 ? 'end' : 'start';
  if (it.ftype === 'dropdown') {
    const t = Math.min(it.h * 0.3, 5);
    out += `<path d="M${it.x + it.w - 4 - 2 * t} ${cy - t / 2} l${t} ${t} l${t} ${-t}" fill="none" stroke="${c}" ${sw}/>`;
    if (it.value) out += txt(it.value, it.x + 2, 'start', ink);
  } else if (it.ftype === 'date') out += txt(it.value || it.dateFmt || 'dd/mm/yyyy', ax, an, it.value ? ink : '#8a96a8');
  else if (it.ftype === 'signature') out += txt('Sign here', it.x + 4, 'start', '#8a96a8', false);
  else if ((it.ftype === 'text' || it.ftype === 'multiline') && it.value) out += txt(it.value, ax, an, ink);
  else if (it.calc) out += txt(calcSummary(it.calc), ax, an, '#8a96a8', false);
  if (FORM.pick && it.name === FORM.pickFor) out += `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="none" stroke="#e8710a" stroke-width="2" stroke-dasharray="4 2" vector-effect="non-scaling-stroke"/>`;
  else if (FORM.pick && FORM.pickDeps?.has(it.name)) out += `<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}" fill="rgb(30 158 87 / 0.28)" stroke="#1e9e57" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  // the name, in a small tag above the box
  const tag = (it.name || '?') + (it.ftype === 'radio' && it.opt ? ` = ${it.opt}` : '') + (it.required ? ' *' : '');
  const ts = Math.min(9.5 / z, 14);                     // about the same size on screen at any zoom
  out += `<text x="${it.x}" y="${it.y - 2}" font-size="${ts}" font-family="${FONT_CSS}" fill="${c}" stroke="#fff" stroke-width="${2.4 / z}" paint-order="stroke" font-weight="600">${esc(tag)}</text>`;
  const n = FORM.tabView && FORM.tabNums?.get(it.id);
  if (n) {                                              // the tab-order view: the field's number, in a badge on its left edge
    const r = Math.min(10 / z, 16), done = FORM.tabNext?.page === it.page && n <= FORM.tabNext.n;
    const bx = it.w < 4 * r ? it.x - r - 2 / z : it.x;     // a tick box: beside it, not over it
    out += `<circle cx="${bx}" cy="${cy}" r="${r}" fill="${done ? '#1e9e57' : '#e8710a'}" stroke="#fff" stroke-width="${1.5 / z}"/>`
         + `<text x="${bx}" y="${cy}" dy="0.36em" text-anchor="middle" font-size="${r * (n > 99 ? 0.95 : 1.15)}" font-family="${FONT_CSS}" font-weight="700" fill="#fff">${n}</text>`;
  }
  return out;
}
// the label next to a field, from the page's own words: to its left (or right, for tick boxes), else just above
async function labelFor(it, side = 'auto') {
  const pg = S.pages[it.page];
  if (!pg) return '';
  let runs = [];
  try { runs = await pageRuns(pg); } catch (e) { return ''; }
  // a short name: the label part nearest the field, without list numbers or fill-in lines, at most 4 words
  const clean = (s, nearEnd = false) => {
    const parts = s.replace(/_{2,}|\.{3,}|…+/g, '\t').split(/\t|\s{2,}|:\s*/).map((x) => x.trim()).filter((x) => /\p{L}/u.test(x));
    let t = (nearEnd ? parts[parts.length - 1] : parts[0]) || '';
    t = t.replace(/^(\(?[0-9a-z]{1,3}[.)]|[•\-–*])\s+/i, '').replace(/\./g, '').replace(/[\s.,;:!?*]+$/, '').replace(/\s+/g, ' ').trim();
    const w = t.split(' ');
    if (w.length > 4) t = w.slice(0, 4).join(' ').replace(/[\s,;:]+$/, '');
    return t.slice(0, 32).trim();
  };
  const cy = it.y + it.h / 2;
  const onLine = runs.filter((r) => r.top - 3 <= cy && r.bottom + 3 >= cy && clean(r.text));
  const left = onLine.filter((r) => r.x + r.w <= it.x + 4 && it.x - (r.x + r.w) < 220).sort((a, b) => b.x + b.w - (a.x + a.w))[0];
  const right = onLine.filter((r) => r.x >= it.x + it.w - 4 && r.x - (it.x + it.w) < 60).sort((a, b) => a.x - b.x)[0];
  const above = runs.filter((r) => r.bottom <= it.y + 3 && it.y - r.bottom < 24 && r.x < it.x + it.w && r.x + r.w > it.x - 20 && clean(r.text))
    .sort((a, b) => b.bottom - a.bottom)[0];
  const pick = side === 'right' ? (right || left || above) : side === 'left' ? (left || above) : (left || above || right);
  return pick ? clean(pick.text, pick === left) : '';
}
function uniqueName(base, except = null) {
  const used = new Set(S.items.filter((i) => isField(i) && i !== except).map((i) => i.name));
  if (!used.has(base)) return base;
  const m = base.match(/^(.*?)(\d+)$/);
  let stem = m ? m[1] : base + ' ', n = m ? +m[2] + 1 : 2;
  if (!m && /\s$/.test(stem) === false) stem += ' ';
  while (used.has(stem + n)) n++;
  return stem + n;
}
async function nameNewField(it) {
  const word = FIELD_WORD[it.ftype];
  if (it.ftype === 'radio') {
    // a radio button next to one just placed on this page joins its group; its own value comes from the words beside it
    const prev = FORM.lastRadio && S.items.includes(FORM.lastRadio) && FORM.lastRadio.page === it.page ? FORM.lastRadio : null;
    const own = await labelFor(it, 'right');
    if (prev) { it.name = prev.name; }
    else it.name = uniqueName((await labelFor(it, 'left')) || 'Choice group');
    const taken = new Set(S.items.filter((i) => isField(i) && i !== it && i.name === it.name).map((i) => i.opt));
    let opt = own || `Choice ${taken.size + 1}`, n = 2;
    while (taken.has(opt)) opt = `${own || 'Choice'} ${n++}`;
    it.opt = opt;
    FORM.lastRadio = it;
  } else {
    it.name = uniqueName((await labelFor(it, it.ftype === 'check' ? 'right' : 'auto')) || `${word} 1`);
  }
}
function newFieldItem(type, pg, x, y, w = 0, h = 0) {
  return { id: S.nextId++, page: pg.index, kind: 'field', ftype: type, x, y, w, h, name: '', value: type === 'check' || type === 'radio' ? false : '',
           fontSize: 0, align: 0, maxLen: 0, required: false, readOnly: false, border: type !== 'signature', ...FIELD_STYLE,
           ...(type === 'dropdown' ? { options: ['Choice 1', 'Choice 2', 'Choice 3'] } : {}), ...(type === 'date' ? { dateFmt: defaultDateFmt() } : {}) };
}
// a new field looks like the fields already there: font, size and colour from the nearest text field,
// border and fill from the nearest field of its sort; clicked (not drawn) it also takes their height
function matchStyle(it, clicked) {
  const sort = (t) => (t === 'check' || t === 'radio' ? 'box' : t === 'signature' ? 'sig' : 'text');
  const others = S.items.filter((o) => isField(o) && o !== it);
  const dist = (o) => (o.page === it.page ? 0 : 1e6 * Math.abs(o.page - it.page)) + Math.hypot(o.x + o.w / 2 - it.x - it.w / 2, o.y + o.h / 2 - it.y - it.h / 2);
  const near = (ok) => others.filter(ok).sort((a, b) => dist(a) - dist(b))[0];
  const mine = sort(it.ftype);
  const t = mine === 'text' && near((o) => sort(o.ftype) === 'text');
  if (t) Object.assign(it, { font: t.font || FIELD_STYLE.font, fontSize: t.fontSize || 0, color: t.color || FIELD_STYLE.color });
  const b = near((o) => sort(o.ftype) === mine) || (mine !== 'sig' && near((o) => sort(o.ftype) !== 'sig'));
  if (b) Object.assign(it, { border: !!b.border, bc: b.bc || FIELD_STYLE.bc, bw: b.bw || 1, bg: b.bg || '' });
  const same = clicked && it.ftype !== 'multiline' && it.ftype !== 'signature' && near((o) => o.ftype === it.ftype);
  if (same) {
    const cx = it.x + it.w / 2, cy = it.y + it.h / 2;
    if (mine === 'box') { it.w = same.w; it.x = cx - it.w / 2; }
    it.h = same.h; it.y = cy - it.h / 2;
  }
}
async function finishNewField(it) {
  const [dw, dh] = FIELD_DEFAULT[it.ftype];
  if (it.w < 4 / S.zoom || it.h < 4 / S.zoom) {              // a click: the usual size, placed at the click
    const cx = it.x, cy = it.y;
    it.w = dw; it.h = dh;
    it.x = it.ftype === 'check' || it.ftype === 'radio' ? cx - dw / 2 : cx; it.y = cy - dh / 2;
  }
  if (it.ftype === 'check' || it.ftype === 'radio') { const s = Math.min(it.w, it.h); it.w = it.h = s; }
  matchStyle(it, it.w === dw && it.h === dh);
  await nameNewField(it);
  S.selected = new Set([it.id]);
  changed(); renderFormPanel(true);
  status(`Added "${it.name}". Its settings are at the right. Keep clicking to add more, Esc to stop.`, 6000);
}

/* ---------- entering and leaving the mode ---------- */
async function importFormFields(bytes) {
  const P = PDFLib, doc = await P.PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPages(), where = new Map(), slot = new Map();
  pages.forEach((p, i) => { const a = p.node.Annots(); if (a) for (let k = 0; k < a.size(); k++) { const r = a.get(k); if (r instanceof P.PDFRef) { where.set(r.tag, i); slot.set(r.tag, k); } } });
  const tabsOf = (i) => { const t = pages[i].node.get(P.PDFName.of('Tabs'))?.decodeText?.(); return ['R', 'C', 'S'].includes(t) ? t : 'M'; };
  let fields = [];
  try { fields = doc.getForm().getFields(); } catch (e) { console.warn('form', e); }
  const items = [], orig = [], N = (n) => P.PDFName.of(n);
  // the fonts the form keeps for its fields; a fully included one can be used for new fields too
  const dr = new Map();
  let formDA = '';
  try {
    const af = doc.getForm().acroForm.dict, drd = af.lookup(N('DR')), fd = drd instanceof P.PDFDict ? drd.lookup(N('Font')) : null;
    const da = af.lookup(N('DA')); formDA = da?.decodeText?.() || '';
    if (fd instanceof P.PDFDict) for (const [k] of fd.entries()) {
      const font = fd.lookup(k);
      if (!(font instanceof P.PDFDict)) continue;
      const base = font.lookup(N('BaseFont'))?.decodeText?.() || k.decodeText();
      if (/zapf|dingbat|symbol/i.test(base)) continue;
      const kid = font.lookup(N('DescendantFonts')), desc = (kid instanceof P.PDFArray ? kid.lookup(0) : font).lookup?.(N('FontDescriptor'));
      const whole = desc instanceof P.PDFDict && ['FontFile', 'FontFile2', 'FontFile3'].some((n) => desc.has(N(n))) && !/^[A-Z]{6}\+/.test(base);
      dr.set(k.decodeText(), { key: k.decodeText(), base, std: stdFontFor(base), whole: whole && !STD_FONTS[stdFontFor(base)][0].startsWith(base) });
    }
  } catch (e) { console.warn('form fonts', e); }
  const drFonts = [], seen = new Set();
  for (const d of dr.values()) {
    const label = d.base.replace(/^[A-Z]{6}\+/, '').replace(/[-_]\d+$/, '').replace(/,?(PS)?MT$/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-,_]+/g, ' ').trim();
    if (d.whole && !seen.has(label)) { seen.add(label); drFonts.push({ key: d.key, label, std: d.std }); }
  }
  const styleOf = (da) => {                               // font, size and text colour from a field's /DA
    const m = [...da.matchAll(/\/([^\s/()<>[\]]+)\s+([\d.]+)\s+Tf/g)].pop(), key = m?.[1];
    const c = [...da.matchAll(/((?:-?[\d.]+\s+){1,4})(rg|g|k)\b/g)].pop();
    let color = '#000000';
    if (c) { const n = c[1].trim().split(/\s+/).map(Number); color = pdfColorHex(n.slice(-{ g: 1, rg: 3, k: 4 }[c[2]])) || color; }
    const d = key && dr.get(key);
    const font = d ? (d.whole && drFonts.some((x) => x.key === key) ? 'dr:' + key : d.std) : key && STD_FONTS[key] ? key : key ? stdFontFor(key) : 'Helv';
    return { font, fontSize: m ? +m[2] : 0, color };
  };
  for (const f of fields) {
    try {
      const name = f.getName();
      let type = null;
      if (f instanceof P.PDFTextField) {
        type = f.isMultiline() ? 'multiline' : 'text';
        const aa = f.acroField.dict.lookup(N('AA'));
        const jsAt = (k) => {                   // the field's script for one moment: F format, K keystroke, C calculate, V validate
          const a = aa instanceof P.PDFDict ? aa.lookup(N(k)) : null, c = a instanceof P.PDFDict ? a.lookup(N('JS')) : null;
          try { return !c ? '' : c.decodeText ? c.decodeText() : c instanceof P.PDFRawStream ? new TextDecoder().decode(P.decodePDFRawStream(c).decode()) : ''; }
          catch (e) { return ''; }
        };
        f.__aa = { F: jsAt('F'), K: jsAt('K'), C: jsAt('C'), V: jsAt('V') };
        const fm = f.__aa.F.match(/AFDate_FormatEx\(\s*"([^"]+)"/);
        if (fm) type = 'date';
        f.__date = fm ? fm[1] : null;
      } else if (f instanceof P.PDFCheckBox) type = 'check';
      else if (f instanceof P.PDFRadioGroup) type = 'radio';
      else if (f instanceof P.PDFDropdown || f instanceof P.PDFOptionList) type = 'dropdown';
      else if (f instanceof P.PDFSignature) { if (f.acroField.dict.get(N('V'))) continue; type = 'signature'; }   // signed ones stay as they are
      if (!type) continue;                                // push buttons and the like stay as they are
      const fieldDA = f.acroField.getDefaultAppearance?.() || formDA;
      const opts = type === 'radio' ? f.getOptions() : type === 'dropdown' ? f.getOptions() : null;
      const its = [];
      f.acroField.getWidgets().forEach((w, wi) => {
        const ref = doc.context.getObjectRef(w.dict), pi = ref ? where.get(ref.tag) : undefined, pg = S.pages[pi];
        if (!pg || (w.getFlags() & 2)) return;            // not on a page, or hidden
        const r = w.getRectangle();
        const pts = [[r.x, r.y], [r.x + r.width, r.y + r.height]].map(([px, py]) => apply6(pg.transform, px, py));
        const mk = w.getAppearanceCharacteristics(), bw = w.getBorderStyle?.()?.getWidth?.();
        const bc = pdfColorHex(mk?.getBorderColor()), st = styleOf(w.getDefaultAppearance?.() || fieldDA);
        const it = { id: S.nextId++, page: pi, kind: 'field', ftype: type, name, src: name, wref: ref.tag, tab: slot.get(ref.tag), tabs: tabsOf(pi),
                     x: Math.min(pts[0][0], pts[1][0]), y: Math.min(pts[0][1], pts[1][1]), w: Math.abs(pts[1][0] - pts[0][0]), h: Math.abs(pts[1][1] - pts[0][1]),
                     ...st, align: 0, maxLen: 0, required: f.isRequired(), readOnly: f.isReadOnly(),
                     border: !!bc && (bw ?? 1) > 0, bc: bc || FIELD_STYLE.bc, bw: Math.max(1, Math.min(3, bw || 1)), bg: pdfColorHex(mk?.getBackgroundColor()), value: '' };
        if (type === 'text' || type === 'multiline' || type === 'date') {
          Object.assign(it, { value: f.getText() || '', align: f.getAlignment?.() || 0, maxLen: f.getMaxLength?.() || 0 });
          if (type === 'date') it.dateFmt = f.__date;
          const a = f.__aa, keep = {};                // number format and sums; scripts we don't know stay as they are
          it.num = type === 'date' ? null : numFromJs(a.F);
          it.calc = calcFromJs(a.C);
          if (type !== 'date' && !it.num) { if (a.F) keep.F = a.F; if (a.K) keep.K = a.K; }
          if (a.V) keep.V = a.V;
          it.aaJs = Object.keys(keep).length ? keep : null;
        } else if (type === 'check') it.value = f.isChecked();
        else if (type === 'radio') { it.opt = opts[wi] ?? `Choice ${wi + 1}`; it.value = f.getSelected() === it.opt; }
        else if (type === 'dropdown') { it.options = opts.slice(); it.value = f.getSelected()[0] || ''; }
        its.push(it);
      });
      if (!its.length) continue;
      items.push(...its);
      orig.push({ name, sig: fieldSig(its) });
    } catch (e) { console.warn('field left as it is', e); }
  }
  return { items, orig, drFonts, allNames: new Set(fields.map((f) => { try { return f.getName(); } catch (e) { return ''; } })) };
}
function formRepaint() {
  for (const pg of S.pages) { pg.gen = (pg.gen || 0) + 1; pg.baseScale = 0; if (pg.detail) pg.detailScale = 0; }
  scheduleRender(0);
}
async function enterFormMode(restore = null) {
  if (!S.pdf || FORM.on || ORG.on) return;
  if (S.editor) commitEditor();
  if (NOTE) closeNote();
  $('#toast').classList.remove('on');           // "this is a form you can fill" no longer applies
  stopScripts();                                 // the form is being changed: its scripts start again after Done
  busy(true, 'Opening the form…');
  try {
    if (!restore && Object.keys(S.formVals).length) await loadBaseBytes(await currentBytes(), S.items);   // typed answers stay
    const scan = await importFormFields(S.baseBytes);
    const imp = restore ? { items: [], orig: restore.orig || [] } : scan;
    Object.assign(FORM, { on: true, bytes: S.baseBytes, orig: imp.orig, drFonts: scan.drFonts, allNames: scan.allNames, pick: false, undoLen: S.undo.length, redoBefore: S.redo, lastRadio: null,
                          itemsBefore: JSON.stringify(S.items.filter((i) => !isField(i))), panelKey: null });
    S.redo = [];
    S.items.push(...imp.items);
    FORM.tabSig = restore?.tabSig ?? tabSigOf(S.items.filter(isField));
    document.body.classList.add('form-mode');
    setTool('select');
    S.selected.clear();
    formRepaint();
    renderAllAnnots(); renderFormPanel(true);
    const n = S.items.filter(isField).length;
    status(n ? `${n} field${n === 1 ? '' : 's'} in this PDF. Pick a kind of field above and click or drag on the page to add one.`
             : 'Pick a kind of field above, then click on the page (or drag a box) to add one.', 8000);
    if (S.signed) toast('🔏 This PDF is digitally signed', 'changing its form makes the signature show as invalid', 6000, true);
  } catch (e) { console.error(e); alert('Could not open the form for changes:\n' + e.message); }
  finally { busy(false); }
}
function leaveFormMode() {
  FORM.on = false;
  setTabView(false); FORM.pick = false; document.body.classList.remove('form-pick');
  document.body.classList.remove('form-mode');
  setTool('select');
  formRepaint();
}
function cancelFormMode() {
  if (!FORM.on) return;
  const now = JSON.stringify(S.items);
  S.items = JSON.parse(FORM.itemsBefore);
  S.undo.length = Math.min(S.undo.length, FORM.undoLen); S.redo = FORM.redoBefore || [];
  S.selected.clear();
  leaveFormMode();
  renderAllAnnots();
  status(now === FORM.itemsBefore ? 'Form unchanged.' : 'Form changes thrown away.', 4000);
}
function formProblems() {
  const fields = S.items.filter(isField), byName = new Map();
  for (const it of fields) { if (!it.name.trim()) it.name = uniqueName(`${FIELD_WORD[it.ftype]} 1`, it); it.name = it.name.trim(); }
  for (const it of fields) { if (!byName.has(it.name)) byName.set(it.name, []); byName.get(it.name).push(it); }
  const probs = [];
  for (const [name, its] of byName) {
    const kinds = new Set(its.map((i) => (i.ftype === 'multiline' ? 'text' : i.ftype)));
    if (kinds.size > 1) probs.push([`Different kinds of field are all called "${name}". Fields with the same name share one answer, so they must be the same kind: rename one.`, its]);
    else if (its[0].ftype === 'signature' && its.length > 1) its.slice(1).forEach((i) => (i.name = uniqueName(i.name, i)));
    else if (its[0].ftype === 'radio') {
      const seen = new Set();
      for (const i of its) { if (!i.opt?.trim()) i.opt = 'Choice'; let o = i.opt.trim(), n = 2; while (seen.has(o)) o = `${i.opt.trim()} ${n++}`; i.opt = o; seen.add(o); }
      if (its.filter((i) => i.value).length > 1) its.forEach((i, k) => (i.value = i.value && k === its.findIndex((j) => j.value)));
    } else if (its[0].ftype === 'dropdown' && !(its[0].options || []).filter((o) => o.trim()).length) probs.push([`The drop-down list "${name}" has no choices yet.`, its]);
  }
  // sums and formulas: something to work from, names that exist, and no field that ends up using itself
  const calcd = new Map();
  for (const it of fields) if (it.calc && it.calc.op !== 'JS' && !calcd.has(it.name)) calcd.set(it.name, it);
  for (const [name, it] of calcd) {
    const c = it.calc;
    if (c.op === 'F') { try { calcParse(c.expr); } catch (e) { probs.push([`The formula in "${name}": ${e.message}`, [it]]); continue; } }
    else if (!c.fields.length) { probs.push([`"${name}" is set to work out a ${CALC_OPS[c.op].replace(/ \(.*/, '').toLowerCase()}, but has no fields to work from yet: pick them on the page.`, [it]]); continue; }
    const missing = [...new Set(calcDeps(c))].filter((n) => !fieldNameExists(n));
    if (missing.length) probs.push([`"${name}" uses ${missing.map((m) => `"${m}"`).join(', ')}, but there is no field called that.`, [it]]);
  }
  for (const [name, it] of calcd) {
    if (probs.some((x) => x[0].includes('its own value'))) break;   // one loop is enough to say
    const todo = [...calcDeps(it.calc)], seen = new Set();
    while (todo.length) {
      const n = todo.pop();
      if (n === name) { probs.push([`"${name}" ends up using its own value, so it can never be worked out. Take it out of the fields it works from.`, [it]]); break; }
      if (seen.has(n)) continue;
      seen.add(n);
      todo.push(...calcDeps(calcd.get(n)?.calc));
    }
  }
  return probs;
}
// write the fields into the PDF (pdf-lib) and reopen it
async function applyFormMode() {
  if (!FORM.on) return true;
  const probs = formProblems();
  if (probs.length) {
    S.selected = new Set(probs[0][1].map((i) => i.id)); renderAllAnnots(); renderFormPanel(true);
    scrollToSpot(probs[0][1][0].page, probs[0][1][0].x, probs[0][1][0].y);
    alert(probs.map((p) => p[0]).join('\n\n'));
    return false;
  }
  const fields = S.items.filter(isField);
  const others = S.items.filter((i) => !isField(i));
  if (fields.every((f) => f.src) && FORM.orig.every((o) => fieldSig(fields.filter((f) => f.src === o.name)) === o.sig) && tabSigOf(fields) === FORM.tabSig) {
    S.undo.length = Math.min(S.undo.length, FORM.undoLen); S.redo = FORM.redoBefore || [];
    leaveFormMode(); renderAllAnnots(); status('Form unchanged.', 3000); return true;
  }
  busy(true, 'Writing the form…');
  try {
    const bytes = await writeFormFields(FORM.bytes, fields);
    const entry = { doc: FORM.bytes, items: FORM.itemsBefore };
    const cur = currentPage(), n = fields.length;
    S.undo.length = Math.min(S.undo.length, FORM.undoLen);
    leaveFormMode();
    S.items = others;
    await loadBaseBytes(bytes, others);
    const sums = runCalcs();
    if (sums.size) refreshFieldPages(sums);
    S.undo.push(entry); S.redo = [];
    goToPage(cur);
    status(`Form ready: ${n} field${n === 1 ? '' : 's'}. Click a field to try it. Save to keep it. Ctrl+Z undoes the form changes.`, 9000);
    return true;
  } catch (e) {
    console.error(e);
    alert('Could not write the form:\n' + e.message);
    return false;
  } finally { busy(false); }
}
async function writeFormFields(srcBytes, fields) {
  const P = PDFLib, N = (n) => P.PDFName.of(n);
  const doc = await P.PDFDocument.load(srcBytes, { updateMetadata: false }), form = doc.getForm(), pages = doc.getPages(), ctx = doc.context;
  // which of the fields that were there have changed: those are written again, the rest stay untouched
  const touched = new Set();
  for (const o of FORM.orig) if (fieldSig(fields.filter((f) => f.src === o.name)) !== o.sig) touched.add(o.name);
  const fresh = (f) => !f.src || touched.has(f.src);
  for (;;) {                                // a new field with the name of an untouched one: write both again, as one
    const names = new Set(fields.filter(fresh).map((f) => f.name));
    const more = FORM.orig.filter((o) => !touched.has(o.name) && names.has(o.name));
    if (!more.length) break;
    more.forEach((o) => touched.add(o.name));
  }
  const gone = new Set();
  for (const name of touched) {
    try {
      const fld = form.getField(name);
      fld.acroField.getWidgets().forEach((w) => { const r = ctx.getObjectRef(w.dict); if (r) gone.add(r.tag); });
      form.removeField(fld);
    } catch (e) { console.warn('remove', name, e); }
  }
  if (gone.size) for (const page of pages) {         // pdf-lib can leave the old widget listed on its page: take it off
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) { const r = annots.get(i); if (r instanceof P.PDFRef && gone.has(r.tag)) annots.remove(i); }
  }
  const groups = new Map();
  for (const f of fields.filter(fresh)) { if (!groups.has(f.name)) groups.set(f.name, []); groups.get(f.name).push(f); }
  const used = new Set(), stdFonts = {}, N3 = (v) => +v.toFixed(3), refOf = new Map();
  const lastWidget = (fld, f) => { const ws = fld.acroField.getWidgets(); refOf.set(f.id, ctx.getObjectRef(ws[ws.length - 1].dict)); };
  const af = form.acroForm.dict;
  let drd = af.lookup(N('DR'));
  if (!(drd instanceof P.PDFDict)) { drd = ctx.obj({}); af.set(N('DR'), drd); }
  let drFont = drd.lookup(N('Font'));
  if (!(drFont instanceof P.PDFDict)) { drFont = ctx.obj({}); drd.set(N('Font'), drFont); }
  const stdFont = async (k) => {                          // a built-in font, listed in the form's fonts so readers find it
    if (!stdFonts[k]) { stdFonts[k] = await doc.embedFont(P.StandardFonts[STD_FONTS[k][1]]); drFont.set(N(stdFonts[k].name), stdFonts[k].ref); }
    return stdFonts[k];
  };
  // a text field's font, size and colour: the /DA readers type with, and the font pdf-lib draws its starting text in
  const textStyle = async (f) => {
    let key = null, font;
    const dk = f.font?.startsWith('dr:') ? f.font.slice(3) : null, drf = dk && FORM.drFonts.find((d) => d.key === dk);
    if (drf && drFont.has(N(dk))) { key = dk; font = await stdFont(drf.std); }       // the form's own font (Arial…): readers type in it
    else { font = await stdFont(STD_FONTS[f.font] ? f.font : 'Helv'); key = font.name; }
    const [r, g, b] = hexRgb(f.color || '#000000');
    return { font, da: `${N3(r)} ${N3(g)} ${N3(b)} rg\n/${key} ${f.fontSize > 0 ? f.fontSize : 0} Tf` };   // size 0 = Auto: readers fit the text
  };
  const place = (f) => {
    const pg = S.pages[f.page], page = pages[f.page], inv = invert(pg.transform);
    const a = apply6(inv, f.x, f.y), b = apply6(inv, f.x + f.w, f.y + f.h);
    used.add(f.page);
    const bw = f.border ? (f.bw || 1) : 0;   // pdf-lib grows the box by the border width: take it off so the field keeps its size
    return { page, opt: { x: Math.min(a[0], b[0]) + bw / 2, y: Math.min(a[1], b[1]) + bw / 2, width: Math.abs(b[0] - a[0]) - bw, height: Math.abs(b[1] - a[1]) - bw,
                          rotate: page.getRotation(), backgroundColor: f.bg ? P.rgb(...hexRgb(f.bg)) : undefined,
                          borderColor: f.border ? P.rgb(...hexRgb(f.bc || FIELD_STYLE.bc)) : undefined, borderWidth: bw } };
  };
  const common = (fld, f0) => { if (f0.required) fld.enableRequired(); if (f0.readOnly) fld.enableReadOnly(); };
  const jsAction = (code) => ctx.obj({ S: 'JavaScript', JS: P.PDFHexString.fromText(code) });   // any character, nothing to escape
  for (const [name, its] of groups) {
    const f0 = its[0], type = f0.ftype;
    if (type === 'text' || type === 'multiline' || type === 'date') {
      const fld = form.createTextField(name);
      if (its.some((i) => i.ftype === 'multiline')) fld.enableMultiline();
      if (f0.maxLen > 0) fld.setMaxLength(f0.maxLen);
      fld.setAlignment([P.TextAlignment.Left, P.TextAlignment.Center, P.TextAlignment.Right][f0.align || 0]);
      const val = its.find((i) => i.value)?.value || '';
      if (val) { try { fld.setText(f0.maxLen > 0 ? val.slice(0, f0.maxLen) : val); } catch (e) { console.warn(e); } }
      common(fld, f0);
      const ts = await textStyle(f0);
      for (const f of its) { const { page, opt } = place(f); fld.addToPage(page, { ...opt, font: ts.font }); lastWidget(fld, f); }
      fld.updateAppearances(ts.font);
      fld.acroField.setDefaultAppearance(ts.da);         // after: pdf-lib's drawing rewrites it (its own font name, Auto turned into a fixed size)
      const acts = {};
      if (type === 'date') {
        const fmt = f0.dateFmt || defaultDateFmt();
        Object.assign(acts, { F: `AFDate_FormatEx("${fmt}");`, K: `AFDate_KeystrokeEx("${fmt}");` });
        fld.acroField.dict.set(N('TU'), P.PDFHexString.fromText(`${name} (${fmt})`));
      } else if (f0.num) Object.assign(acts, { F: numJs(f0.num, 'Format'), K: numJs(f0.num, 'Keystroke') });
      else Object.assign(acts, f0.aaJs?.F ? { F: f0.aaJs.F } : {}, f0.aaJs?.K ? { K: f0.aaJs.K } : {});
      if (f0.aaJs?.V) acts.V = f0.aaJs.V;
      if (f0.calc) acts.C = calcJs(f0.calc);
      if (Object.keys(acts).length) fld.acroField.dict.set(N('AA'), ctx.obj(Object.fromEntries(Object.entries(acts).map(([k, v]) => [k, jsAction(v)]))));
    } else if (type === 'check') {
      const fld = form.createCheckBox(name);
      for (const f of its) { const { page, opt } = place(f); fld.addToPage(page, opt); lastWidget(fld, f); }
      if (its.some((i) => i.value)) fld.check();
      common(fld, f0);
    } else if (type === 'radio') {
      const fld = form.createRadioGroup(name);
      for (const f of its) { const { page, opt } = place(f); fld.addOptionToPage(f.opt, page, opt); lastWidget(fld, f); }
      fld.acroField.getWidgets().forEach((w, i) => { if (!its[i]?.bg) w.getAppearanceCharacteristics()?.dict.delete(N('BG')); });   // no white disc over the page
      const on = its.find((i) => i.value);
      if (on) fld.select(on.opt);
      common(fld, f0);
    } else if (type === 'dropdown') {
      const fld = form.createDropdown(name), opts = [...new Set((f0.options || []).map((o) => o.trim()).filter(Boolean))];
      fld.addOptions(opts);
      if (f0.value && opts.includes(f0.value)) fld.select(f0.value);
      common(fld, f0);
      const ts = await textStyle(f0);
      for (const f of its) { const { page, opt } = place(f); fld.addToPage(page, { ...opt, font: ts.font }); lastWidget(fld, f); }
      fld.updateAppearances(ts.font);
      fld.acroField.setDefaultAppearance(ts.da);         // after: pdf-lib's drawing rewrites it (its own font name, Auto turned into a fixed size)
    } else if (type === 'signature') {
      for (const f of its) {
        const { page, opt } = place(f), font = await doc.embedFont(P.StandardFonts.Helvetica);
        const rot = opt.rotate.angle % 360, turned = rot === 90 || rot === 270, W = turned ? opt.height : opt.width, H = turned ? opt.width : opt.height;
        const fsz = Math.min(10, H * 0.35);
        const mtx = { 0: [1, 0, 0, 1, 0, 0], 90: [0, 1, -1, 0, opt.width, 0], 180: [-1, 0, 0, -1, opt.width, opt.height], 270: [0, -1, 1, 0, 0, opt.height] }[rot] || [1, 0, 0, 1, 0, 0];
        const ap = ctx.formXObject([
          ...(f.bg ? [P.setFillingRgbColor(...hexRgb(f.bg)), P.rectangle(0, 0, W, H), P.fill()] : []),
          ...(f.border ? [P.setStrokingRgbColor(...hexRgb(f.bc || FIELD_STYLE.bc)), P.setLineWidth(f.bw || 1), P.rectangle((f.bw || 1) / 2, (f.bw || 1) / 2, W - (f.bw || 1), H - (f.bw || 1)), P.stroke()] : []),
          P.beginText(), P.setFontAndSize('F1', fsz), P.setFillingGrayscaleColor(0.55), P.moveText(4, Math.max(2, H / 2 - fsz / 3)), P.showText(font.encodeText('Sign here')), P.endText(),
        ], { BBox: [0, 0, W, H], Matrix: mtx, Resources: { Font: { F1: font.ref } } });
        const sig = ctx.obj({ Type: 'Annot', Subtype: 'Widget', FT: 'Sig', T: P.PDFHexString.fromText(f.name), F: 4, P: page.ref,
                              Rect: [opt.x, opt.y, opt.x + opt.width, opt.y + opt.height], MK: { R: rot }, AP: { N: ctx.register(ap) } });
        const ref = ctx.register(sig);
        refOf.set(f.id, ref);
        page.node.addAnnot(ref);
        form.acroForm.addField(ref);
      }
    }
  }
  // the order fields are worked out in (the form's /CO): a field after the ones it uses
  const calcd = [...new Set(fields.filter((f) => f.calc).map((f) => f.name))], ours = new Set(fields.map((f) => f.name));
  const nameOf = new Map();
  for (const fl of form.getFields()) { try { nameOf.set(fl.ref.tag, fl.getName()); } catch (e) { /* ignore */ } }
  const oldCo = af.lookup(N('CO')) instanceof P.PDFArray ? af.lookup(N('CO')).asArray() : [];
  const others = oldCo.filter((r) => r instanceof P.PDFRef && nameOf.has(r.tag) && !ours.has(nameOf.get(r.tag)));   // fields we don't show (buttons…)
  const seed = [...oldCo.map((r) => nameOf.get(r?.tag)).filter((n) => calcd.includes(n)), ...calcd];
  const co = [...others, ...calcOrder([...new Set(seed)], (n) => calcDeps(fields.find((f) => f.name === n)?.calc)).map((n) => { try { return form.getField(n).ref; } catch (e) { return null; } }).filter(Boolean)];
  if (co.length) af.set(N('CO'), ctx.obj(co)); else af.delete(N('CO'));
  form.updateFieldAppearances();
  // tab order: on the pages with new fields, or on every page with fields when the order was changed
  const mode = tabMode(fields), again = tabSigOf(fields) !== FORM.tabSig;
  for (const i of again ? new Set(fields.map((f) => f.page)) : used) {
    const node = pages[i].node, annots = node.Annots();
    if (mode === 'S') continue;                                  // the document's tags decide: left as it was
    if (mode === 'M') node.delete(N('Tabs')); else node.set(N('Tabs'), N(mode));   // own order: readers follow the list below
    if (!annots) continue;
    // the fields listed on the page in that order too, for readers that go by the list
    const at = new Map();
    for (let k = 0; k < annots.size(); k++) { const r = annots.get(k); if (r instanceof P.PDFRef) at.set(r.tag, k); }
    const want = tabOrderOf(i, fields).map((f) => refOf.get(f.id)?.tag ?? f.wref).filter((t) => t && at.has(t));
    const refs = want.map((t) => annots.get(at.get(t))), slots = want.map((t) => at.get(t)).sort((a, b) => a - b);
    slots.forEach((k, j) => annots.set(k, refs[j]));
  }
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}


/* ---------- tab order ---------- */
// The order the Tab key goes through the fields. PDF readers go page by page; on each page the order is Rows
// (left to right, then down), Columns (down, then across) or the file's own list of fields, which "My own order"
// sets by clicking the fields one after another. The setting rides on the field items, so Ctrl+Z covers it.
const TAB_MODES = { R: ['Rows', 'left to right, then down the page'], C: ['Columns', 'down the page, then across'],
                    M: ['My own order', 'click the fields in turn'], S: ["The document's tags", 'the order the file\'s hidden structure gives'] };
function tabMode(fields = S.items.filter(isField)) { return fields.find((f) => f.tabs)?.tabs || 'R'; }
function setTabMode(m) { for (const f of S.items) if (isField(f)) f.tabs = m; }
// rows (or columns): take the topmost field left, then every field whose middle is level with it, left to right
function bandOrder(fs, cols) {
  const lo = (f) => (cols ? f.x : f.y), sz = (f) => (cols ? f.w : f.h), along = (f) => (cols ? f.y : f.x);
  const left = fs.slice().sort((a, b) => lo(a) - lo(b) || along(a) - along(b)), out = [];
  while (left.length) {
    const a = left[0], band = left.filter((f) => f === a || (lo(f) + sz(f) / 2 >= lo(a) && lo(f) + sz(f) / 2 <= lo(a) + sz(a)));
    band.sort((p, q) => along(p) - along(q) || lo(p) - lo(q));
    out.push(...band);
    for (const f of band) left.splice(left.indexOf(f), 1);
  }
  return out;
}
function tabOrderOf(page, fields = S.items.filter(isField)) {
  const fs = fields.filter((f) => f.page === page), m = tabMode(fields);
  if (m === 'R' || m === 'C') return bandOrder(fs, m === 'C');
  return fs.sort((a, b) => (a.tab ?? 1e9) - (b.tab ?? 1e9) || a.id - b.id);     // new fields go last
}
function tabSigOf(fields) {
  const m = tabMode(fields);
  if (m === 'R' || m === 'C') return m;
  return m + JSON.stringify([...new Set(fields.map((f) => f.page))].sort((a, b) => a - b).map((p) => tabOrderOf(p, fields).map((f) => f.id)));
}
function freezeTabs() {                              // the order as it stands becomes "my own order"
  for (const p of new Set(S.items.filter(isField).map((f) => f.page))) tabOrderOf(p).forEach((f, i) => (f.tab = i));
  setTabMode('M');
}
function setTabView(on) {
  if (on && FORM.pick) { FORM.pick = false; document.body.classList.remove('form-pick'); }
  FORM.tabView = on; FORM.tabNext = null;
  document.body.classList.toggle('form-tabs', on);
  $('#fb-tabs')?.classList.toggle('on', on);
  if (!FORM.on) return;
  if (on) { setTool('select'); setFieldType(FORM.type); $('#fb-select').classList.remove('on'); S.selected.clear(); }
  renderAllAnnots(); renderFormPanel(true);
}
function tabClick(it) {
  const p = it.page;
  if (FORM.tabNext?.page !== p) FORM.tabNext = { page: p, n: 0 };
  snapshot();
  if (tabMode() !== 'M') freezeTabs();
  const order = tabOrderOf(p).filter((f) => f !== it);
  order.splice(Math.min(FORM.tabNext.n, order.length), 0, it);
  order.forEach((f, i) => (f.tab = i));
  const n = ++FORM.tabNext.n;
  changed(); renderFormPanel(true);
  status(n >= order.length ? `All ${order.length} fields on page ${p + 1} are in order. Done writes it into the form.`
                           : `"${it.name}" is number ${n} on page ${p + 1}. Click the field that comes next.`, 6000);
}
function renderTabPanel(el) {
  const m = tabMode(), fields = S.items.filter(isField);
  const modes = Object.keys(TAB_MODES).filter((k) => k !== 'S' || m === 'S');
  el.innerHTML = `<h3>Tab order</h3>
    <p>The order the Tab key moves through the fields when someone fills in the form. Each page has its own order.</p>
    <div class="fp-tabs">${modes.map((k) => `<label class="fp-chk"><input type="radio" name="fp-tabs" value="${k}"${k === m ? ' checked' : ''}>
      <span><b>${TAB_MODES[k][0]}</b><small>${TAB_MODES[k][1]}</small></span></label>`).join('')}</div>
    <p class="fp-hint">${!fields.length ? 'No fields yet.' : m === 'M'
      ? 'Click the fields one at a time in the order you want. The first click on a page makes that field number 1, the next number 2, and so on. Fields you don\'t click keep their order after them.'
      : 'The numbers show the order. To choose your own, just start clicking the fields in turn.'}</p>
    ${FORM.tabNext ? `<div class="fp-acts"><button data-act="tab-again" title="The next click makes a field number 1 again">Start again from 1</button></div>` : ''}
    <div class="fp-acts"><button data-act="tab-close" title="Esc">Back to the fields</button></div>`;
}
$('#form-panel').addEventListener('change', (e) => {
  if (e.target.name !== 'fp-tabs' || !FORM.on) return;
  const v = e.target.value;
  if (v === tabMode()) return;
  snapshot();
  if (v === 'M') freezeTabs(); else setTabMode(v);
  FORM.tabNext = null;
  changed(); renderFormPanel(true);
});

/* ---------- the settings panel at the right ---------- */
function fieldOptions(sel, cur) { return sel.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`).join(''); }
function renderFormPanel(force = false) {
  const el = $('#form-panel');
  if (!FORM.on) { el.innerHTML = ''; return; }
  if (FORM.tabView) {
    const key = `tabs:${tabMode()}:${FORM.tabNext?.n ?? '-'}:${S.items.filter(isField).length}`;
    if (force || key !== FORM.panelKey) { FORM.panelKey = key; renderTabPanel(el); }
    return;
  }
  const sel = S.items.filter((i) => isField(i) && S.selected.has(i.id));
  const key = sel.map((i) => i.id).join(',');
  if (!force && key === FORM.panelKey) return;
  if (!force && el.contains(document.activeElement)) return;
  FORM.panelKey = key;
  const all = S.items.filter(isField);
  if (!sel.length) {
    el.innerHTML = `<h3>Prepare form</h3>
      <p>1. Pick a kind of field in the bar above.<br>2. Click on the page where it goes, or drag a box.<br>3. Set it up here: click a field to see its settings.</p>
      <p class="fp-hint">Names come from the words next to each field. Fields with the same name share one answer (handy for a job number on every page).
      Radio buttons placed one after another form a group: only one of them can be chosen.</p>
      <p class="fp-hint">Del removes, Ctrl+D duplicates (for table rows), arrows nudge. <b>Done</b> writes the form, then you can try it out.</p>
      <p class="fp-count">${!all.length ? 'No fields yet' : `${all.length} field${all.length === 1 ? '' : 's'} on ${new Set(all.map((i) => i.page)).size} page${new Set(all.map((i) => i.page)).size === 1 ? '' : 's'}`}</p>`;
    return;
  }
  const f = sel[0], one = sel.length === 1, t = f.ftype, texty = ['text', 'multiline', 'date', 'dropdown'].includes(t);
  const sameT = sel.every((i) => i.ftype === t);
  const chk = (p, label, tip = '') => `<label class="fp-chk" title="${esc(tip)}"><input type="checkbox" data-p="${p}"${sel.every((i) => i[p]) ? ' checked' : ''}> ${label}</label>`;
  let h = `<h3>${one ? 'Field settings' : `${sel.length} fields selected`}</h3>`;
  if (one) {
    h += `<label>Kind<select data-p="ftype">${fieldOptions(FIELD_TYPES_UI.map(([v, l]) => [v, l]), t)}</select></label>`;
    h += `<label>${t === 'radio' ? 'Group name' : 'Name'}<input data-p="name" value="${esc(f.name)}" spellcheck="false"></label>`;
    h += `<div class="fp-hint">${t === 'radio' ? 'Buttons with the same group name: only one can be chosen.' : 'Fields with the same name share one answer.'}</div>`;
    if (t === 'radio') h += `<label>This button's value<input data-p="opt" value="${esc(f.opt || '')}" spellcheck="false"></label>`;
    if (t === 'dropdown') h += `<label>Choices (one per line)<textarea data-p="options" rows="5" spellcheck="false">${esc((f.options || []).join('\n'))}</textarea></label>`;
    if (t === 'text' || t === 'multiline' || t === 'date') h += `<label>Starting text<input data-p="value" value="${esc(f.value || '')}" placeholder="(empty)"></label>`;
    if (t === 'dropdown') h += `<label>Chosen to start with<select data-p="value">${fieldOptions([['', '(nothing)'], ...(f.options || []).filter(Boolean).map((o) => [o, o])], f.value || '')}</select></label>`;
    if (t === 'check') h += chk('value', 'Ticked to start with');
    if (t === 'radio') h += chk('value', 'Chosen to start with');
    if (t === 'date') h += `<label>Date format<select data-p="dateFmt">${fieldOptions(DATE_FORMATS.map((d) => [d, d]), f.dateFmt)}</select></label>`;
    if (t === 'text' || t === 'multiline') h += `<label>Most characters<input data-p="maxLen" type="number" min="0" max="9999" value="${f.maxLen || ''}" placeholder="no limit"></label>`;
    if (t === 'text') h += calcPanel(f);
  }
  if (sel.every((i) => ['text', 'multiline', 'date', 'dropdown'].includes(i.ftype))) {
    const std = fieldOptions(Object.entries(STD_FONTS).map(([k, v]) => [k, v[0]]), f.font || 'Helv');
    const own = fieldOptions(FORM.drFonts.map((d) => ['dr:' + d.key, d.label]), f.font);
    h += `<div class="fp-row"><label>Font<select data-p="font" title="Built-in fonts work in every PDF reader. Fonts from this form are the ones it already includes">${
      own ? `<optgroup label="Built in">${std}</optgroup><optgroup label="From this form">${own}</optgroup>` : std}</select></label>
          <label class="fp-col">Colour<input type="color" data-p="color" value="${esc(f.color || '#000000')}"></label></div>`;
    h += `<div class="fp-sample" title="How typed answers will look">Aa Bb Cc 0123</div>`;
  }
  if (sameT && texty) {
    h += `<div class="fp-row"><label>Text size<select data-p="fontSize">${fieldOptions([[0, 'Auto'], ...[7, 8, 9, 10, 11, 12, 14, 16, 18].map((n) => [n, n + ' pt'])], f.fontSize || 0)}</select></label>`;
    h += t !== 'dropdown' ? `<label>Align<select data-p="align">${fieldOptions([[0, 'Left'], [1, 'Centre'], [2, 'Right']], f.align || 0)}</select></label></div>` : '</div>';
  }
  if (sel.some((i) => i.ftype !== 'signature')) {
    h += chk('required', 'Required', 'Adobe asks for it before the form can be sent');
    h += chk('readOnly', 'Locked (can\'t be changed)', 'Shows its starting value, but nobody can change it');
  }
  const bOn = sel.every((i) => i.border), fOn = sel.every((i) => i.bg);
  h += `<div class="fp-row fp-bf">
    <label class="fp-chk" title="An outline round the field. Leave it off when the page already has a line or box there"><input type="checkbox" data-p="border"${bOn ? ' checked' : ''}> Border</label>
    <span class="fp-gap"></span>
    <input type="color" data-p="bc" value="${esc(f.bc || FIELD_STYLE.bc)}" title="Border colour"${bOn ? '' : ' disabled'}>
    <select data-p="bw" title="Border thickness"${bOn ? '' : ' disabled'}>${fieldOptions([[1, 'Thin'], [2, 'Medium'], [3, 'Thick']], f.bw || 1)}</select></div>
    <div class="fp-row fp-bf">
    <label class="fp-chk" title="A coloured background behind the field"><input type="checkbox" data-p="bgOn"${fOn ? ' checked' : ''}> Fill</label>
    <span class="fp-gap"></span>
    <input type="color" data-p="bg" value="${esc(f.bg || '#ffffff')}" title="Fill colour"${fOn ? '' : ' disabled'}></div>`;
  h += `<p class="fp-hint">New fields copy the look of the nearest field already there.</p>`;
  h += `<div class="fp-acts"><button data-act="dup" title="Ctrl+D">Duplicate</button><button data-act="del" class="danger" title="Del">Delete</button></div>`;
  el.innerHTML = h;
  showSample();
}
function fieldNameExists(n) { return S.items.some((i) => isField(i) && i.name === n) || !!FORM.allNames?.has(n); }
function calcMsg(expr) {
  if (!expr?.trim()) return 'Use + - * / and brackets with field names and numbers, e.g. Qty1 * Price1. Click fields on the page to put their names in.';
  try {
    const names = [...new Set(calcNames(calcParse(expr)))], missing = names.filter((n) => !fieldNameExists(n));
    return missing.length ? `There is no field called ${missing.map((m) => `"${m}"`).join(', ')}.` : `✓ Uses ${names.length} field${names.length === 1 ? '' : 's'}.`;
  } catch (e) { return e.message; }
}
function calcPanel(f) {
  const n = f.num, c = f.calc;
  let h = `<div class="fp-sec">Numbers and sums</div>
    <div class="fp-row"><label>Format<select data-p="numOn" title="Number: only numbers can be typed, and they show with the decimals and currency you choose">${fieldOptions([['', 'Text'], ['1', 'Number']], n ? '1' : '')}</select></label>`;
  if (n) h += `<label>Decimals<select data-p="numDec">${fieldOptions([0, 1, 2, 3].map((d) => [d, String(d)]), n.dec)}</select></label>`;
  h += '</div>';
  if (n) {
    const curs = [['', 'None'], ['£', '£'], ['$', '$'], ['€', '€']];
    if (n.cur && !curs.some((x) => x[0] === n.cur)) curs.push([n.cur, n.cur]);
    h += `<div class="fp-row"><label>Currency<select data-p="numCur">${fieldOptions(curs, n.cur || '')}</select></label>
      <label class="fp-chk fp-sep" title="Commas between thousands"><input type="checkbox" data-p="numSep"${n.sep === 0 || n.sep === 2 ? ' checked' : ''}> 1,000s</label></div>
      <div class="fp-hint">Shows as ${esc(fmtNumber(1234.5, n))}</div>`;
  }
  h += `<label>Value<select data-p="calcOp" title="Typed in by whoever fills in the form, or worked out from other fields">${
    fieldOptions([['', 'Typed in'], ...Object.entries(CALC_OPS), ...(c?.op === 'JS' ? [['JS', 'Its own script']] : [])], c?.op || '')}</select></label>`;
  if (c && c.op !== 'F' && c.op !== 'JS') {
    h += `<div class="fp-calc">${c.fields.length ? c.fields.map((nm) => `<span class="fp-chip${fieldNameExists(nm) ? '' : ' bad'}" title="${fieldNameExists(nm) ? '' : 'There is no field called this'}">${esc(nm)}<button data-act="calc-rm" data-n="${esc(nm)}" title="Take it out">×</button></span>`).join('')
      : '<span class="fp-hint">No fields yet: pick them on the page.</span>'}</div>`;
  }
  if (c?.op === 'F') h += `<textarea data-p="calcExpr" rows="2" spellcheck="false" placeholder="Qty1 * Price1 + Qty2 * Price2">${esc(c.expr || '')}</textarea><div class="fp-hint fp-calcmsg">${esc(calcMsg(c.expr))}</div>`;
  if (c?.op === 'JS') h += '<div class="fp-hint">This field works out its value with a script of its own. It is kept as it is.</div>';
  if (c && c.op !== 'JS') h += `<div class="fp-acts"><button data-act="calc-pick" class="${FORM.pick ? 'on' : ''}" title="${FORM.pick ? 'Esc' : 'Then click fields on the page'}">${
    FORM.pick ? 'Done picking' : c.op === 'F' ? 'Click fields to put them in' : 'Pick the fields on the page'}</button></div>`;
  return h;
}
function setPick(on, name = null) {
  FORM.pick = on; FORM.pickFor = on ? name : null;
  document.body.classList.toggle('form-pick', on);
  renderAllAnnots(); renderFormPanel(true);
}
function calcPick(it) {
  const targets = S.items.filter((i) => isField(i) && i.name === FORM.pickFor && i.calc);
  if (!targets.length) { setPick(false); return; }
  if (it.name === FORM.pickFor) { status('A field can\'t use its own value. Click the fields it works from.', 4000); return; }
  snapshot();
  const c0 = targets[0].calc;
  let msg;
  if (c0.op === 'F') {
    const e = (c0.expr || '').trimEnd(), expr = e + (!e ? '' : /[+\-*/(]$/.test(e) ? ' ' : ' + ') + sfnName(it.name);
    targets.forEach((t) => (t.calc = { ...t.calc, expr }));
    msg = `Put ${it.name} in the formula. Change the + to * - or / in the box if you need to.`;
  } else {
    const has = c0.fields.includes(it.name), fields = has ? c0.fields.filter((n) => n !== it.name) : [...c0.fields, it.name];
    targets.forEach((t) => (t.calc = { ...t.calc, fields }));
    msg = has ? `Took ${it.name} out.` : `Added ${it.name} (${fields.length} field${fields.length === 1 ? '' : 's'}).`;
  }
  changed(); renderFormPanel(true);
  status(msg + ' Esc when you\'re done.', 6000);
}
function showSample() {
  const smp = $('#form-panel .fp-sample'), f = S.items.find((i) => isField(i) && S.selected.has(i.id));
  if (!smp || !f) return;
  const [fam, wt] = fieldFontCss(f.font);
  Object.assign(smp.style, { fontFamily: fam, fontWeight: wt, color: f.color || '#000', background: f.bg || '#fff',
                             borderColor: f.border ? f.bc || FIELD_STYLE.bc : '#c4cbd6', borderStyle: f.border ? 'solid' : 'dashed',
                             fontSize: (f.fontSize > 0 ? Math.min(f.fontSize * 1.33, 22) : 15) + 'px' });
}
function formPanelInput(e, commit) {
  const inp = e.target.closest('[data-p]');
  if (!inp || !FORM.on) return;
  const p = inp.dataset.p, sel = S.items.filter((i) => isField(i) && S.selected.has(i.id));
  if (!sel.length) return;
  FORM.before ??= JSON.stringify(S.items);
  let v = inp.type === 'checkbox' ? inp.checked : inp.value;
  if (p === 'fontSize' || p === 'align' || p === 'maxLen' || p === 'bw' || p === 'numDec') v = Math.max(0, parseInt(v, 10) || 0);
  if (p === 'name' && sel.length === 1) FORM.renameFrom ??= sel[0].name;
  if (p === 'options') v = inp.value.split('\n').map((s) => s.trim()).filter(Boolean);
  for (const it of sel) {
    if (p === 'ftype') {
      const was = it.ftype; it.ftype = v;
      if (v === 'check' || v === 'radio') { const s = Math.min(it.w, it.h, 14); it.w = it.h = s; it.value = false; if (v === 'radio' && !it.opt) it.opt = 'Choice 1'; }
      else if (was === 'check' || was === 'radio') { [it.w, it.h] = FIELD_DEFAULT[v]; it.value = ''; }
      if (v === 'dropdown' && !it.options) it.options = ['Choice 1', 'Choice 2', 'Choice 3'];
      if (v === 'date' && !it.dateFmt) it.dateFmt = defaultDateFmt();
      if (v === 'signature') it.border = false;
    } else if (p === 'numOn') it.num = v ? { ...NUM_DEFAULT, ...(it.num || {}) } : null;
    else if (p === 'numDec' || p === 'numCur') { if (it.num) it.num = { ...it.num, [p === 'numDec' ? 'dec' : 'cur']: v }; }
    else if (p === 'numSep') { if (it.num) it.num = { ...it.num, sep: v ? 0 : 1 }; }
    else if (p === 'calcOp') {
      const was = it.calc;
      if (!v) it.calc = null;
      else if (v === 'F') it.calc = { op: 'F', expr: was?.op === 'F' ? was.expr : (was?.fields || []).map(sfnName).join(' + ') };
      else if (v !== 'JS') it.calc = { op: v, fields: was?.fields || (was?.op === 'F' ? [...new Set(calcDeps(was))] : []) };
      if (v && !was) { it.readOnly = true; it.num ||= { ...NUM_DEFAULT }; }   // worked out: nobody types in it
    } else if (p === 'calcExpr') { if (it.calc) it.calc = { ...it.calc, expr: v.replace(/\s*\n\s*/g, ' ') }; }
    else if (p === 'value' && it.ftype === 'radio' && v) {
      for (const o of S.items) if (isField(o) && o.ftype === 'radio' && o.name === it.name) o.value = o === it;
    } else if (p === 'value' && it.ftype === 'dropdown') it.value = v;
    else if (p === 'bgOn') it.bg = v ? $('#form-panel [data-p=bg]')?.value || '#ffffff' : '';
    else if (p === 'bc' || p === 'bg' || p === 'color') it[p] = v;
    else it[p] = v;
    if (p === 'options' && it.value && !v.includes(it.value)) it.value = '';
  }
  S.dirty = true; updateTitle();
  if (p === 'calcExpr') { const m = $('#form-panel .fp-calcmsg'); if (m) m.textContent = calcMsg(v); }
  if (p === 'name' && commit && FORM.renameFrom != null) {        // formulas and sums that used the old name follow
    const from = FORM.renameFrom, to = sel[0].name.trim();
    FORM.renameFrom = null;
    if (to && from !== to && !S.items.some((i) => isField(i) && i.name === from)) {
      for (const o of S.items) if (isField(o) && o.calc) renameInCalc(o.calc, new Map([[from, to]]));
    }
  }
  new Set(sel.map((i) => i.page)).forEach(renderAnnots);
  if (p === 'calcOp' || p === 'numOn') { if (!sel[0].calc && FORM.pick) setPick(false); renderAllAnnots(); }
  if (commit || inp.tagName === 'SELECT' || inp.type === 'checkbox') {
    if (FORM.before !== JSON.stringify(S.items)) pushBefore(FORM.before);
    FORM.before = null;
    if (['ftype', 'options', 'border', 'bgOn', 'numOn', 'numDec', 'numCur', 'numSep', 'calcOp'].includes(p)) renderFormPanel(true);
  }
  showSample();
}
$('#form-panel').addEventListener('input', (e) => formPanelInput(e, false));
$('#form-panel').addEventListener('change', (e) => formPanelInput(e, true));
$('#form-panel').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.blur(); }
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.target.blur(); viewer.focus({ preventScroll: true }); }
});
$('#form-panel').addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]');
  if (!a) return;
  if (a.dataset.act === 'tab-close') { setTabView(false); return; }
  if (a.dataset.act === 'calc-pick') {
    const f = S.items.find((i) => isField(i) && S.selected.has(i.id));
    if (FORM.pick || !f) setPick(false);
    else { setPick(true, f.name); status(f.calc?.op === 'F' ? 'Click the fields to put in the formula, in order. Esc when you\'re done.' : 'Click the fields to add up (click again to take one out). Esc when you\'re done.', 7000); }
    return;
  }
  if (a.dataset.act === 'calc-rm') {
    snapshot();
    for (const i of S.items) if (isField(i) && S.selected.has(i.id) && i.calc?.fields) i.calc = { ...i.calc, fields: i.calc.fields.filter((n) => n !== a.dataset.n) };
    changed(); renderFormPanel(true); return;
  }
  if (a.dataset.act === 'tab-again') { FORM.tabNext = null; renderAllAnnots(); renderFormPanel(true); status('Click the field that should be number 1.', 5000); return; }
  if (a.dataset.act === 'del') deleteSelected();
  if (a.dataset.act === 'dup') duplicateFields();
  renderFormPanel(true);
});
function duplicateFields() {
  const sel = S.items.filter((i) => isField(i) && S.selected.has(i.id));
  if (!sel.length) return;
  snapshot();
  const b = sel.reduce((m, i) => Math.max(m, i.y + i.h), -Infinity) - sel.reduce((m, i) => Math.min(m, i.y), Infinity);
  // a whole radio group copied becomes a new group; a single button copied joins its group
  const fieldsOf = (n) => S.items.filter((i) => isField(i) && i.ftype === 'radio' && i.name === n);
  const newGroup = new Map();
  for (const i of sel) if (i.ftype === 'radio' && !newGroup.has(i.name) && fieldsOf(i.name).every((o) => S.selected.has(o.id))) newGroup.set(i.name, null);
  const copies = [];
  for (const i of sel) {                   // the copy goes just below (the next row of a table), with the next number in its name
    const c = JSON.parse(JSON.stringify(i));
    c.id = S.nextId++; delete c.src; delete c.wref; c.y += b + 6;
    if (c.ftype !== 'radio') c.name = uniqueName(c.name);
    else if (newGroup.has(i.name)) c.name = newGroup.get(i.name) ?? newGroup.set(i.name, uniqueName(i.name)).get(i.name);
    else { const taken = new Set(fieldsOf(c.name).map((o) => o.opt)); let n = 2; while (taken.has(`${i.opt} ${n}`)) n++; c.opt = `${i.opt} ${n}`; c.value = false; }
    S.items.push(c); copies.push(c);
  }
  // a copied row works from the copied row (Amount2 = Qty2 * Price2), and a total of the row above takes in the new one
  const map = new Map();
  sel.forEach((i, k) => { if (i.name !== copies[k].name && i.ftype !== 'radio') map.set(i.name, copies[k].name); });
  let grew = 0;
  if (map.size) {
    for (const c of copies) if (c.calc) renameInCalc(c.calc, map);
    const copied = new Set(sel.map((i) => i.name));
    for (const o of S.items) {
      if (!isField(o) || !o.calc?.fields || copied.has(o.name) || copies.includes(o)) continue;
      const add = o.calc.fields.filter((n) => map.has(n) && !o.calc.fields.includes(map.get(n))).map((n) => map.get(n));
      if (add.length) { o.calc = { ...o.calc, fields: [...o.calc.fields, ...add] }; grew++; }
    }
  }
  S.selected = new Set(copies.map((c) => c.id));
  changed(); renderFormPanel(true);
  if (grew) status(`Copied. ${grew === 1 ? 'The total' : grew + ' totals'} that added up the row above now add${grew === 1 ? 's' : ''} up the new row too.`, 6000);
}
function setFieldType(t) {
  FORM.type = t;
  document.querySelectorAll('#form-bar [data-ft]').forEach((b) => b.classList.toggle('on', b.dataset.ft === t && S.tool === 'field'));
  $('#fb-select').classList.toggle('on', S.tool !== 'field');
}
$('#form-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ft]');
  if (b) { if (FORM.pick) setPick(false); if (FORM.tabView) setTabView(false); if (b.dataset.ft !== FORM.type) FORM.lastRadio = null; setTool('field'); setFieldType(b.dataset.ft); status(`${FIELD_TYPES_UI.find((x) => x[0] === b.dataset.ft)[2]}: click on the page, or drag a box. Esc stops.`, 6000); return; }
  if (e.target.closest('#fb-select')) { if (FORM.pick) setPick(false); if (FORM.tabView) setTabView(false); setTool('select'); setFieldType(FORM.type); }
  if (e.target.closest('#fb-tabs')) {
    setTabView(!FORM.tabView);
    if (FORM.tabView) status(S.items.some(isField) ? 'The numbers show the order Tab goes through the fields. Click the fields in turn to change it.' : 'No fields yet: add some first.', 7000);
  }
  if (e.target.closest('#fb-cancel')) cancelFormMode();
  if (e.target.closest('#fb-done')) applyFormMode();
});
$('#b-form').onclick = () => (FORM.on ? applyFormMode() : enterFormMode());
// keys while preparing a form (true = handled)
function formKey(e, typing) {
  const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && (k === 's' || k === 'p')) { e.preventDefault(); const shift = e.shiftKey; applyFormMode().then((ok) => ok && (k === 'p' ? printDoc() : shift ? saveAs() : save())); return true; }
  if (mod && k === 'o') { e.preventDefault(); toast('Finish the form first', 'Done or Cancel at the top right'); return true; }
  if (typing) return false;
  if (mod && k === 'd') { e.preventDefault(); duplicateFields(); return true; }
  if (mod && k === 'a') { e.preventDefault(); setTool('select'); setFieldType(FORM.type); S.selected = new Set(S.items.filter(isField).map((i) => i.id)); renderAllAnnots(); renderFormPanel(true); return true; }
  if (mod) return false;
  if (e.key === 'Escape' && FORM.pick) { e.preventDefault(); setPick(false); return true; }
  if (e.key === 'Escape' && FORM.tabView) { e.preventDefault(); setTabView(false); return true; }
  if (e.key === 'Escape') { e.preventDefault(); if (S.tool === 'field') { setTool('select'); setFieldType(FORM.type); } else { S.selected.clear(); renderAllAnnots(); renderFormPanel(true); } return true; }
  if (e.key === 'Delete' || e.key === 'Backspace' || e.key.startsWith('Arrow') || e.key === 'PageUp' || e.key === 'PageDown' || e.key === '?') return false;
  if (e.key.length === 1) { e.preventDefault(); return true; }        // no markup tool letters while preparing a form
  return false;
}

/* ============================== Comments (sticky notes) ============================== */
// Real PDF comments (/Text annotations, "sticky notes"), so Adobe, Bluebeam and Edge list them; comments made there
// come in as notes that can be opened, edited, moved and deleted. On opening they are taken off the pages and
// shown as notes (it.kind 'note'); on saving they are written back. The author of someone else's note is kept.
const NOTE_SIZE = 20, AUTHOR_KEY = 'quickpdf.author.v1', AUTHOR_ASKED_KEY = 'quickpdf.authorAsked.v1', PRINT_NOTES_KEY = 'quickpdf.printNotes.v1';
const SIDE_KEY = 'quickpdf.sideTab.v1';
const noteAuthor = () => loadJson(AUTHOR_KEY, '') || '';
const noteCount = () => S.items.filter((it) => it.kind === 'note').length + (S.others || []).length;
const newNM = () => 'qp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
const apply6 = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const rgbHex = (c) => '#' + [...c].slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
function pdfDateStr(iso) {                  // D:YYYYMMDDHHmmSS+hh'mm' in this computer's time zone
  const d = iso && !isNaN(new Date(iso)) ? new Date(iso) : new Date(), p = (n) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset(), a = Math.abs(off);
  return `D:${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}` +
         (off ? `${off > 0 ? '+' : '-'}${p(Math.floor(a / 60))}'${p(a % 60)}'` : 'Z');
}
function parsePdfDate(s) {
  const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?/.exec(s || '');
  if (!m) return null;
  const [, Y, Mo = '01', D = '01', h = '00', mi = '00', se = '00', tz, th = '00', tm = '00'] = m;
  let t;
  if (!tz) t = new Date(+Y, +Mo - 1, +D, +h, +mi, +se).getTime();              // no time zone: this computer's
  else { t = Date.UTC(+Y, +Mo - 1, +D, +h, +mi, +se); if (tz === '+' || tz === '-') t -= (tz === '+' ? 1 : -1) * (+th * 60 + +tm) * 60000; }
  return isNaN(t) ? null : new Date(t).toISOString();
}
const noteWhen = (iso) => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; };
// the note symbol, in a NOTE_SIZE square: a speech balloon with lines of "writing"
const NOTE_BALLOON = [[2, 2], [18, 2], [18, 14], [9.5, 14], [5, 18.5], [5.5, 14], [2, 14]];
const NOTE_LINES = [[5, 5.6, 15], [5, 8.4, 15], [5, 11.2, 12]];
function noteSvg(it) {
  const k = it.w / NOTE_SIZE, X = (v) => it.x + v * k, Y = (v) => it.y + v * k;
  return `<g class="note"><path d="M${NOTE_BALLOON.map(([a, b]) => `${X(a)} ${Y(b)}`).join('L')}Z" fill="${esc(it.color || '#ffd200')}" stroke="#3d3300" stroke-width="${1.1 * k}" stroke-linejoin="round"/>` +
    `<path d="${NOTE_LINES.map(([a, b, c]) => `M${X(a)} ${Y(b)}H${X(c)}`).join('')}" stroke="#3d3300" stroke-width="${0.9 * k}" stroke-linecap="round"/>` +
    (it.replies?.length ? `<circle cx="${X(18)}" cy="${Y(2.5)}" r="${4 * k}" fill="#1e88e5" stroke="#fff" stroke-width="${0.8 * k}"/><text x="${X(18)}" y="${Y(4.3)}" font-size="${5.2 * k}" font-family="Arial" font-weight="bold" fill="#fff" text-anchor="middle">${it.replies.length}</text>` : '') + '</g>';
}
// the same symbol as the annotation's appearance, so every viewer (and printing) draws it alike
function noteAppearance(doc, color, w, h) {
  const P = PDFLib, [r, g, b] = hexRgb(color || '#ffd200'), kx = w / NOTE_SIZE, ky = h / NOTE_SIZE, X = (v) => v * kx, Y = (v) => h - v * ky;
  const ops = [P.pushGraphicsState(), P.setFillingRgbColor(r, g, b), P.setStrokingRgbColor(0.24, 0.2, 0), P.setLineWidth(1.1 * kx),
    P.setLineJoin(P.LineJoinStyle.Round), P.setLineCap(P.LineCapStyle.Round), P.moveTo(X(2), Y(2))];
  for (const [a, c] of NOTE_BALLOON.slice(1)) ops.push(P.lineTo(X(a), Y(c)));
  ops.push(P.closePath(), P.fillAndStroke(), P.setLineWidth(0.9 * kx));
  for (const [a, c, e] of NOTE_LINES) ops.push(P.moveTo(X(a), Y(c)), P.lineTo(X(e), Y(c)));
  ops.push(P.stroke(), P.popGraphicsState());
  return doc.context.register(doc.context.formXObject(ops, { BBox: [0, 0, w, h] }));
}
const refId = (ref) => (ref.generationNumber ? `${ref.objectNumber}R${ref.generationNumber}` : `${ref.objectNumber}R`);
// Read the comments of a document. Sticky notes (and their replies) become notes and are taken out of the file
// bytes; other people's markups that carry a comment (a highlight with a note…) are listed, read-only.
async function importComments(pdf, bytes) {
  const notes = [], others = [], byId = new Map(), replies = [];
  for (let i = 0; i < pdf.numPages; i++) {
    const page = await pdf.getPage(i + 1);
    let annots = [];
    try { annots = await page.getAnnotations(); } catch (e) { /* ignore */ }
    const vt = page.getViewport({ scale: 1 }).transform;
    for (const a of annots) {
      const text = a.contentsObj?.str || '', author = a.titleObj?.str || '';
      const made = parsePdfDate(a.creationDate), when = parsePdfDate(a.modificationDate) || made;
      if (a.subtype === 'Text' && a.id) {
        if (a.inReplyTo) { replies.push({ id: a.id, to: a.inReplyTo, author, text, date: when, state: a.state || undefined, stateModel: a.stateModel || undefined }); continue; }
        const [x, y] = apply6(vt, a.rect[0], a.rect[3]);        // the icon's pinned corner (see addNoteAnnots)
        const it = { id: 0, page: i, kind: 'note', x, y, w: NOTE_SIZE, h: NOTE_SIZE,
                     color: a.color ? rgbHex(a.color) : '#ffd200', text, author, created: made || when, modified: when };
        if (a.name && a.name !== 'NoIcon') it.icon = a.name;
        if (Number.isInteger(a.annotationFlags)) it.flags = a.annotationFlags;
        byId.set(a.id, it); notes.push(it); it._ref = a.id;
      } else if (text.trim() && !['Popup', 'Link', 'Widget'].includes(a.subtype)) {
        const [x1, y1] = apply6(vt, a.rect[0], a.rect[3]);
        others.push({ page: i, x: x1, y: y1, kind: a.subtype, text, author, date: when });
      }
    }
    page.cleanup();
  }
  if (!notes.length && !replies.length) return { notes, others };
  // replies (and replies to replies) go with the note they answer; any other reply stays in the file as it is
  const replyOf = new Map(replies.map((r) => [r.id, r])), strip = new Set(byId.keys());
  for (const r of replies) {
    let to = r.to, guard = 0;
    while (replyOf.has(to) && guard++ < 50) to = replyOf.get(to).to;
    const parent = byId.get(to);
    if (!parent) continue;
    (parent.replies ||= []).push({ author: r.author, text: r.text, date: r.date, ...(r.state ? { state: r.state, stateModel: r.stateModel } : {}) });
    strip.add(r.id);
  }
  for (const n of notes) n.replies?.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  // take them out of the file (with their pop-up windows), keeping each note's name so other programs recognise it
  const P = PDFLib, doc = await P.PDFDocument.load(bytes, { updateMetadata: false });
  for (const page of doc.getPages()) {
    const arr = page.node.lookup(P.PDFName.of('Annots'));
    if (!(arr instanceof P.PDFArray)) continue;
    const keep = [];
    for (let k = 0; k < arr.size(); k++) {
      const ref = arr.get(k), dict = doc.context.lookup(ref);
      let drop = ref instanceof P.PDFRef && strip.has(refId(ref));
      if (dict instanceof P.PDFDict) {
        if (drop) {
          const nm = dict.lookup(P.PDFName.of('NM')), n = ref instanceof P.PDFRef && byId.get(refId(ref));
          if (n && nm && nm.decodeText) n.nm = nm.decodeText();
        } else if (dict.get(P.PDFName.of('Subtype'))?.toString() === '/Popup') {
          const par = dict.get(P.PDFName.of('Parent'));
          drop = par instanceof P.PDFRef && strip.has(refId(par));
        }
      }
      if (drop) { if (ref instanceof P.PDFRef) doc.context.delete(ref); } else keep.push(ref);
    }
    page.node.set(P.PDFName.of('Annots'), doc.context.obj(keep));
  }
  for (const n of notes) delete n._ref;
  pruneUnreferenced(doc);
  return { notes, others, bytes: await doc.save({ useObjectStreams: false }) };
}
// write the notes into the saved file as PDF comments (with replies as replies)
function addNoteAnnots(doc, pages) {
  const P = PDFLib, seen = new Set(), txt = (t) => P.PDFHexString.fromText(t || '');
  for (const it of S.items) {
    if (it.kind !== 'note' || !pages[it.page] || !S.pages[it.page]) continue;
    // Viewers keep a comment icon upright and pin it by the top-left corner of its box in the file's own
    // (unturned) coordinates, so that corner goes where the icon's top-left is shown, even on a turned page.
    const page = pages[it.page], [px, py] = apply6(invert(S.pages[it.page].transform), it.x, it.y);
    const rect = [px, py - it.h, px + it.w, py];
    let nm = it.nm || newNM();
    if (seen.has(nm)) nm = newNM();
    seen.add(nm);
    const ref = doc.context.register(doc.context.obj({
      Type: 'Annot', Subtype: 'Text', Rect: rect, Contents: txt(it.text), T: txt(it.author), NM: txt(nm),
      ...(it.modified ? { M: P.PDFString.of(pdfDateStr(it.modified)) } : {}),          // a comment without dates stays without
      ...(it.created || it.modified ? { CreationDate: P.PDFString.of(pdfDateStr(it.created || it.modified)) } : {}),
      Name: it.icon || 'Comment', C: hexRgb(it.color || '#ffd200'), F: it.flags ?? 28, Open: false, P: page.ref,
      AP: { N: noteAppearance(doc, it.color, rect[2] - rect[0], rect[3] - rect[1]) },
    }));
    const pop = doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Popup', Rect: [rect[2], rect[3] - 110, rect[2] + 200, rect[3]], Parent: ref, Open: false, F: 28 }));
    doc.context.lookup(ref).set(P.PDFName.of('Popup'), pop);
    page.node.addAnnot(ref); page.node.addAnnot(pop);
    for (const r of it.replies || []) {
      const rd = { Type: 'Annot', Subtype: 'Text', Rect: rect, Contents: txt(r.text), T: txt(r.author), NM: txt(newNM()), IRT: ref,
                   ...(r.date ? { M: P.PDFString.of(pdfDateStr(r.date)) } : {}), Name: 'Comment', F: 28, Open: false, P: page.ref };
      if (r.state) Object.assign(rd, { State: txt(r.state), StateModel: txt(r.stateModel || 'Review') });
      page.node.addAnnot(doc.context.register(doc.context.obj(rd)));
    }
  }
}

// ---- placing and the note window ----
let NOTE = null;                // { it, isNew, before }
function placeNote(pg, x, y) {
  let author = noteAuthor();
  if (!author && !loadJson(AUTHOR_ASKED_KEY, false)) {
    author = (prompt('Your name, shown as the author of your comments (you can change it in ⚙ Settings):', '') || '').trim();
    saveJson(AUTHOR_KEY, author); saveJson(AUTHOR_ASKED_KEY, true);
  }
  const before = JSON.stringify(S.items), now = new Date().toISOString();
  const it = { id: S.nextId++, page: pg.index, kind: 'note', x: clamp(x - 4, 0, pg.w - NOTE_SIZE), y: clamp(y - NOTE_SIZE + 4, 0, pg.h - NOTE_SIZE),
               w: NOTE_SIZE, h: NOTE_SIZE, color: S.colors.note || '#ffd200', text: '', author, created: now, modified: now, nm: newNM() };
  S.items.push(it);
  S.selected = new Set([it.id]);
  renderAllAnnots();
  openNote(it, true, before);
}
function openNote(it, isNew = false, before = null) {
  if (NOTE) closeNote();
  if (!S.items.includes(it)) return;
  NOTE = { it, isNew, before: before || JSON.stringify(S.items) };
  const pop = $('#note-pop');
  $('#np-who').textContent = it.author || 'No name';
  $('#np-when').textContent = noteWhen(it.modified || it.created);
  $('#np-when').title = it.created && it.created !== it.modified ? `Made ${noteWhen(it.created)}, last changed ${noteWhen(it.modified)}` : '';
  $('#np-replies').innerHTML = (it.replies || []).map((r) => `<div class="np-reply"><div class="np-rh"><b>${esc(r.author || 'No name')}</b> <span>${esc(noteWhen(r.date))}</span></div>` +
    `<div>${r.state ? `<i>Set status: ${esc(r.state)}</i>` : esc(r.text).replace(/\n/g, '<br>')}</div></div>`).join('');
  $('#np-replies').style.display = it.replies?.length ? '' : 'none';
  $('#np-text').value = it.text || '';
  pop.classList.add('open');
  placeNotePop();
  const ta = $('#np-text');
  ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  S.selected = new Set([it.id]);
  renderAllAnnots();
}
function placeNotePop() {
  if (!NOTE) return;
  const it = NOTE.it, pg = S.pages[it.page], pop = $('#note-pop');
  if (!pg) return;
  const r = pg.el.getBoundingClientRect(), sc = r.width / pg.w, pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = r.left + (it.x + it.w) * sc + 10, top = r.top + it.y * sc - 6;
  if (left + pw > window.innerWidth - 8) left = r.left + it.x * sc - pw - 10;          // no room on the right: open to the left
  pop.style.left = clamp(left, 8, window.innerWidth - pw - 8) + 'px';
  pop.style.top = clamp(top, 8, window.innerHeight - ph - 8) + 'px';
}
// put what's typed into the note (saving while the window is open)
function commitNoteText() {
  if (!NOTE) return;
  const it = NOTE.it, t = $('#np-text').value;
  if (t === (it.text || '') || !t.trim()) return;
  if (!NOTE.isNew) pushBefore(NOTE.before);
  else { pushBefore(NOTE.before); NOTE.isNew = false; }
  it.text = t; it.modified = new Date().toISOString();
  NOTE.before = JSON.stringify(S.items);
  S.dirty = true; updateTitle();
}
function closeNote(discard = false) {
  if (!NOTE) return;
  const { it, isNew } = NOTE;
  $('#note-pop').classList.remove('open');
  if (discard) { NOTE = null; return; }
  const t = $('#np-text').value;
  if (isNew && !t.trim()) {                        // a new note left empty: it goes
    NOTE = null;
    S.items = S.items.filter((i) => i !== it); S.selected.delete(it.id);
    renderAllAnnots(); return;
  }
  commitNoteText();
  NOTE = null;
  changed();
}
function deleteNote() {
  if (!NOTE) return;
  const { it, isNew, before } = NOTE;
  NOTE = null;
  $('#note-pop').classList.remove('open');
  if (!isNew) pushBefore(before);
  S.items = S.items.filter((i) => i !== it); S.selected.delete(it.id);
  if (isNew) renderAllAnnots(); else { changed(); status('Comment deleted. Ctrl+Z brings it back.', 4000); }
}
$('#np-text').addEventListener('keydown', (e) => {
  if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); e.stopPropagation(); closeNote(); viewer.focus({ preventScroll: true }); }
});
$('#np-close').onclick = () => closeNote();
$('#np-del').onclick = deleteNote;
// a click anywhere else closes the note (with the Comment tool, that click doesn't also add a new one)
document.addEventListener('pointerdown', (e) => {
  if (!NOTE || $('#note-pop').contains(e.target)) return;
  closeNote();
  if (S.tool === 'note' && viewer.contains(e.target)) { e.stopPropagation(); e.preventDefault(); }
}, true);
viewer.addEventListener('scroll', () => placeNotePop(), { passive: true });
window.addEventListener('resize', () => placeNotePop());

// ---- the Comments panel (beside the page previews) ----
function sideTab() { return document.body.classList.contains('side-notes') ? 'notes' : document.body.classList.contains('side-bm') ? 'bm' : 'pages'; }
function setSideTab(t) {
  document.body.classList.toggle('side-notes', t === 'notes');
  document.body.classList.toggle('side-bm', t === 'bm');
  document.querySelectorAll('#side-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.side === t));
  saveJson(SIDE_KEY, t);
  if (t === 'notes') renderNotesList(); else if (t === 'bm') { bmCur = null; renderBookmarks(); bmMarkCurrent(); } else { navCur = -1; updatePageLabel(); pumpThumbs(); }
  scheduleRender(30);
  placeNotePop();
}
const OTHER_NAMES = { Highlight: 'Highlight', Underline: 'Underline', StrikeOut: 'Strikethrough', Squiggly: 'Squiggly underline', FreeText: 'Text box',
  Square: 'Box', Circle: 'Circle', Line: 'Line', Polygon: 'Shape', PolyLine: 'Lines', Ink: 'Pen', Stamp: 'Stamp', Caret: 'Insert mark', FileAttachment: 'Attachment', Sound: 'Sound' };
function renderNotesList() {
  const n = noteCount();
  $('#notes-count').textContent = n ? n : '';
  if (sideTab() !== 'notes' || !S.pdf) return;
  const notes = S.items.filter((it) => it.kind === 'note'), others = S.others || [];
  const all = [...notes.map((it) => ({ it, page: it.page, y: it.y, x: it.x })), ...others.map((o, i) => ({ o, i, page: o.page, y: o.y, x: o.x }))]
    .sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  let html = '', last = -1;
  for (const e of all) {
    if (e.page !== last) { html += `<div class="nl-page">Page ${e.page + 1}</div>`; last = e.page; }
    if (e.it) {
      const it = e.it, sel = S.selected.has(it.id) ? ' on' : '';
      html += `<button class="nl-item${sel}" data-id="${it.id}"><span class="nl-dot" style="background:${esc(it.color || '#ffd200')}"></span>` +
        `<span class="nl-head"><b>${esc(it.author || 'No name')}</b><span>${esc(noteWhen(it.modified || it.created))}</span></span>` +
        `<span class="nl-text">${esc(it.text || '(empty)')}</span>${it.replies?.length ? `<span class="nl-rep">${it.replies.length} repl${it.replies.length === 1 ? 'y' : 'ies'}</span>` : ''}</button>`;
    } else {
      const o = e.o;
      html += `<button class="nl-item nl-other" data-other="${e.i}" title="A comment on a markup made in another program: shown here to read, not changed by pdFU">` +
        `<span class="nl-dot nl-odot"></span><span class="nl-head"><b>${esc(o.author || 'No name')}</b><span>${esc([OTHER_NAMES[o.kind] || o.kind, noteWhen(o.date)].filter(Boolean).join(' · '))}</span></span>` +
        `<span class="nl-text">${esc(o.text)}</span></button>`;
    }
  }
  $('#notes-list').innerHTML = html || `<div class="nl-empty">No comments yet.<br><br>Press <b>O</b> (or Comment in the toolbar) and click the page to add one.</div>`;
}
function scrollToSpot(pi, x, y) {
  const pg = S.pages[pi];
  if (!pg) return;
  const r = pg.el.getBoundingClientRect(), v = viewer.getBoundingClientRect(), sc = r.width / pg.w;
  viewer.scrollTop += r.top + y * sc - v.top - v.height / 3;
  const dx = r.left + x * sc - v.left;
  if (dx < 40 || dx > v.width - 300) viewer.scrollLeft += dx - v.width / 3;
}
$('#notes-list').addEventListener('click', (e) => {
  const b = e.target.closest('.nl-item');
  if (!b) return;
  if (b.dataset.id) {
    const it = S.items.find((i) => i.id === +b.dataset.id);
    if (!it) return;
    if (S.tool !== 'select' && S.tool !== 'note') setTool('select');
    scrollToSpot(it.page, it.x, it.y);
    requestAnimationFrame(() => openNote(it));
  } else {
    const o = (S.others || [])[+b.dataset.other];
    if (o) scrollToSpot(o.page, o.x, o.y);
  }
});
$('#side-tabs').onclick = (e) => { const b = e.target.closest('[data-side]'); if (b) setSideTab(b.dataset.side); };

/* ============================== Bookmarks (the PDF's outline) ============================== */
// S.bm: [{ id, title, page, x, y, open, bold, italic, url, kids }], page 0-based, x/y in PDF units (y: the top
// of what shows; null: the page's top). Read when a file opens; written back only once changed (S.bmTouched).
let bmUid = 0, bmSel = null, bmCur = null, bmDrag = null;
function* bmWalk(list = S.bm, depth = 0, parent = null) {
  for (const b of list) { yield [b, depth, parent, list]; yield* bmWalk(b.kids, depth + 1, b); }
}
function bmFind(id) {
  for (const [b, depth, parent, list] of bmWalk()) if (b.id === id) return { b, depth, parent, list, i: list.indexOf(b) };
  return null;
}
const bmCount = () => { let n = 0; for (const _ of bmWalk()) n++; return n; };
async function readOutline(pdf) {
  let raw = null;
  try { raw = await pdf.getOutline(); } catch (e) { return []; }
  if (!raw?.length) return [];
  const refIdx = new Map(), named = new Map(), jobs = [];
  let n = 0;
  const pageOf = (ref) => {
    if (Number.isInteger(ref)) return Promise.resolve(ref);
    if (!ref || typeof ref !== 'object') return Promise.resolve(null);
    const k = `${ref.num}R${ref.gen}`;
    if (!refIdx.has(k)) refIdx.set(k, pdf.getPageIndex(ref).catch(() => null));
    return refIdx.get(k);
  };
  const destOf = async (dest) => {
    if (typeof dest === 'string') { if (!named.has(dest)) named.set(dest, pdf.getDestination(dest).catch(() => null)); dest = await named.get(dest); }
    if (!Array.isArray(dest) || !dest.length) return null;
    const [ref, kind, ...a] = dest, page = await pageOf(ref), k = kind?.name;
    if (page == null || page < 0 || page >= pdf.numPages) return null;
    const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
    const [x, y] = k === 'XYZ' ? [a[0], a[1]] : k === 'FitH' || k === 'FitBH' ? [null, a[0]] : k === 'FitR' ? [a[0], a[3]] : k === 'FitV' || k === 'FitBV' ? [a[0], null] : [null, null];
    return { page, x: num(x), y: num(y) };
  };
  const conv = (items, depth) => items.slice(0, 20000).filter(() => ++n <= 20000).map((o) => {
    const b = { id: ++bmUid, title: String(o.title || '').replace(/\s+/g, ' ').trim() || '(no title)', page: null, x: null, y: null,
                open: o.count > 0, bold: !!o.bold, italic: !!o.italic, url: o.url || o.unsafeUrl || null, kids: [] };
    if (o.dest) jobs.push(destOf(o.dest).then((d) => d && Object.assign(b, d)).catch(() => {}));
    if (o.items?.length && depth < 40) b.kids = conv(o.items, depth + 1);
    return b;
  });
  const out = conv(raw, 0);
  await Promise.all(jobs);
  return out;
}
// written into the file being saved: a fresh /Outlines in place of the old one
function writeOutline(doc, bm) {
  const P = PDFLib, ctx = doc.context, N = (n) => P.PDFName.of(n), pages = doc.getPages();
  doc.catalog.delete(N('Outlines'));
  if (!bm.length) return;
  const shown = (list) => list.reduce((s, b) => s + 1 + (b.open ? shown(b.kids) : 0), 0);
  const all = (list) => list.reduce((s, b) => s + 1 + all(b.kids), 0);
  const build = (list, parent) => {
    const refs = list.map(() => ctx.nextRef());
    list.forEach((b, i) => {
      const d = ctx.obj({ Title: P.PDFHexString.fromText(b.title), Parent: parent });
      if (i > 0) d.set(N('Prev'), refs[i - 1]);
      if (i < list.length - 1) d.set(N('Next'), refs[i + 1]);
      if (b.url) d.set(N('A'), ctx.obj({ S: 'URI', URI: P.PDFString.of(b.url) }));
      else if (b.page != null && pages[b.page]) d.set(N('Dest'), ctx.obj([pages[b.page].ref, N('XYZ'), b.x ?? null, b.y ?? null, null]));
      if (b.bold || b.italic) d.set(N('F'), ctx.obj((b.italic ? 1 : 0) + (b.bold ? 2 : 0)));
      if (b.kids.length) {
        const [first, last] = build(b.kids, refs[i]);
        d.set(N('First'), first); d.set(N('Last'), last);
        d.set(N('Count'), ctx.obj(b.open ? shown(b.kids) : -all(b.kids)));
      }
      ctx.assign(refs[i], d);
    });
    return [refs[0], refs[refs.length - 1]];
  };
  const rootRef = ctx.nextRef();
  const [first, last] = build(bm, rootRef);
  ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: first, Last: last, Count: shown(bm) }));
  doc.catalog.set(N('Outlines'), rootRef);
}
// page changes (Pages view, turning a page): bookmarks follow their page; one on a removed page goes to the next page left
function remapBookmarks(list) {
  if (!S.bm.length) return;
  const map = new Map();
  list.forEach((e, n) => { if (e.src === 'doc' && !map.has(e.i)) map.set(e.i, n); });
  const olds = [...map.keys()].sort((a, b) => a - b);
  for (const [b] of bmWalk()) {
    if (b.page == null) continue;
    if (map.has(b.page)) { b.page = map.get(b.page); continue; }
    const next = olds.find((o) => o > b.page) ?? olds.filter((o) => o < b.page).pop();
    b.page = next == null ? null : map.get(next); b.y = null; b.x = null;
  }
  S.bmTouched = true;
}
function bmSnap() {
  S.undo.push({ bm: JSON.stringify(S.bm), bmT: S.bmTouched });
  if (S.undo.length > 200) S.undo.shift();
  S.redo = [];
}
function bmRestore(entry, pushTo) {
  pushTo.push({ bm: JSON.stringify(S.bm), bmT: S.bmTouched });
  S.bm = JSON.parse(entry.bm); S.bmTouched = entry.bmT ?? true;
  S.dirty = true; updateTitle(); updateButtons(); renderBookmarks();
}
function bmChanged() { S.bmTouched = true; S.dirty = true; updateTitle(); updateButtons(); renderBookmarks(); }
function bmGo(b) {
  if (b.url) { if (confirm(`This bookmark is a link to a web page:\n${b.url}\n\nOpen it?`)) window.open(b.url, '_blank', 'noopener'); return; }
  const pg = S.pages[b.page];
  if (!pg) { status('This bookmark doesn\'t go to a page in this file.', 4000); return; }
  const r = pg.el.getBoundingClientRect(), v = viewer.getBoundingClientRect(), sc = r.width / pg.w;
  let vy = 0, vx = null;
  if (b.y != null || b.x != null) {
    const p = apply6(pg.transform, b.x ?? 0, b.y ?? pg.h);
    vy = b.y != null ? Math.max(0, Math.min(pg.h, p[1])) : 0; vx = b.x != null ? p[0] : null;
  }
  viewer.scrollTop += r.top + vy * sc - v.top - 6;
  if (vx != null) { const dx = r.left + vx * sc - v.left; if (dx < 0 || dx > v.width - 60) viewer.scrollLeft += dx - 30; }
  bmCur = b.id; bmMarkCurrent(true);
}
function bmMarkCurrent(force = false) {
  if (sideTab() !== 'bm' || !S.pdf || !S.bm?.length) return;
  if (!force) {                              // the section the page in view belongs to: the last bookmark at or before it
    const cur = currentPage();
    let best = null;
    for (const [b] of bmWalk()) if (b.page != null && b.page <= cur && (!best || b.page >= best.page)) best = b;
    if (!best || best.id === bmCur) return;
    bmCur = best.id;
  }
  let id = bmCur, f = bmFind(id);                 // inside a closed bookmark: mark the one that shows
  const chain = [];
  for (let p = f?.parent; p; p = bmFind(p.id)?.parent) chain.unshift(p);
  const hidden = chain.find((p) => !p.open);
  if (hidden) id = hidden.id;
  document.querySelectorAll('#bm-tree .bm-row.cur').forEach((r) => r.classList.remove('cur'));
  const row = document.querySelector(`#bm-tree .bm-row[data-id="${id}"]`);
  if (row) { row.classList.add('cur'); if (!force) row.scrollIntoView({ block: 'nearest' }); }
}
function renderBookmarks() {
  $('#bm-count').textContent = S.pdf && S.bm.length ? bmCount() : '';
  if (sideTab() !== 'bm' || !S.pdf) return;
  const tree = $('#bm-tree'), top = tree.scrollTop;
  const rows = (list, depth) => list.map((b) => {
    const t = b.page != null ? b.page + 1 : b.url ? '↗' : '';
    return `<div class="bm-row${b.id === bmSel ? ' sel' : ''}${b.id === bmCur ? ' cur' : ''}" data-id="${b.id}" draggable="true" style="--d:${depth}"` +
      ` title="${esc(b.title)}${b.page != null ? ` (page ${b.page + 1})` : b.url ? ` (${esc(b.url)})` : ''}">` +
      `<span class="bm-tw" data-tw="1">${b.kids.length ? (b.open ? '▾' : '▸') : ''}</span>` +
      `<span class="bm-t" style="${b.bold ? 'font-weight:700;' : ''}${b.italic ? 'font-style:italic;' : ''}">${esc(b.title)}</span><span class="bm-p">${t}</span></div>` +
      (b.open && b.kids.length ? rows(b.kids, depth + 1) : '');
  }).join('');
  const has = !!S.bm.length, sel = !!(bmSel && bmFind(bmSel));
  $('#bm-rename').disabled = $('#bm-del').disabled = !sel;
  $('#bm-fold').disabled = !has;
  $('#bm-panel').classList.toggle('empty', !has);
  tree.innerHTML = has ? rows(S.bm, 0)
    : `<div class="nl-empty">No bookmarks in this PDF.<br><br>Bookmarks are a clickable table of contents that Adobe, Edge and phones show too.<br><br>` +
      `To add one, go to the spot and click <b>+ Add</b> (Ctrl+B). Select a heading on the page first to use its words as the name.</div>`;
  tree.scrollTop = top;
}
function bmSelect(id) { bmSel = id; renderBookmarks(); }
function addBookmark() {
  if (!S.pdf || FORM.on || ORG.on) return;
  const pi = currentPage(), pg = S.pages[pi];
  const r = pg.el.getBoundingClientRect(), v = viewer.getBoundingClientRect(), sc = r.width / pg.w;
  const vy = Math.max(0, (v.top - r.top) / sc);
  const y = vy < 2 ? null : apply6(invert(pg.transform), 0, vy)[1];
  const sel = window.getSelection(), words = (sel && !sel.isCollapsed && viewer.contains(sel.anchorNode) ? sel.toString() : '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const b = { id: ++bmUid, title: words || `Page ${pi + 1}`, page: pi, x: null, y, open: true, bold: false, italic: false, url: null, kids: [] };
  bmSnap();
  const s = bmSel && bmFind(bmSel);
  if (s) s.list.splice(s.i + 1, 0, b);           // after the chosen one, beside it
  else {                                          // in page order
    const at = S.bm.findIndex((o) => o.page != null && (o.page > pi || (o.page === pi && y != null && o.y != null && o.y < y)));
    S.bm.splice(at < 0 ? S.bm.length : at, 0, b);
  }
  if (words) sel.removeAllRanges();
  bmSel = b.id; bmCur = b.id;
  if (sideTab() !== 'bm') setSideTab('bm');
  if (!thumbsShown()) setThumbsShown(true);
  bmChanged();
  if (!words) bmRename(b.id);
  else status(`Added the bookmark "${words}". Double-click it to rename, drag to move it.`, 5000);
}
function bmRename(id) {
  const row = document.querySelector(`#bm-tree .bm-row[data-id="${id}"]`), f = bmFind(id);
  if (!row || !f) return;
  row.draggable = false;
  const t = row.querySelector('.bm-t'), inp = document.createElement('input');
  inp.className = 'bm-in'; inp.value = f.b.title; inp.spellcheck = true;
  t.replaceWith(inp); inp.focus(); inp.select();
  let done = false;
  const finish = (keep) => {
    if (done) return; done = true;
    const v = inp.value.replace(/\s+/g, ' ').trim();
    if (keep && v && v !== f.b.title) { bmSnap(); f.b.title = v; bmChanged(); } else renderBookmarks();
    $('#bm-tree').focus({ preventScroll: true });
  };
  inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); finish(true); } if (e.key === 'Escape') { e.preventDefault(); finish(false); } };
  inp.onblur = () => finish(true);
  inp.onclick = (e) => e.stopPropagation();
}
function bmDelete(id) {
  const f = bmFind(id);
  if (!f) return;
  const n = (() => { let c = 0; for (const _ of bmWalk(f.b.kids)) c++; return c; })();
  if (n && !confirm(`Delete "${f.b.title}" and the ${n} bookmark${n === 1 ? '' : 's'} inside it?`)) return;
  bmSnap();
  f.list.splice(f.i, 1);
  const next = f.list[f.i] || f.list[f.i - 1] || f.parent;
  bmSel = next ? next.id : null;
  bmChanged();
}
function bmMove(id, targetId, where) {          // where: 'before', 'after' or 'inside'
  const f = bmFind(id), t = bmFind(targetId);
  if (!f || !t || id === targetId) return;
  for (const [b] of bmWalk(f.b.kids)) if (b.id === targetId) return;      // not into itself
  bmSnap();
  f.list.splice(f.i, 1);
  const t2 = bmFind(targetId);
  if (where === 'inside') { t2.b.kids.push(f.b); t2.b.open = true; }
  else t2.list.splice(t2.i + (where === 'after' ? 1 : 0), 0, f.b);
  bmSel = id; bmChanged();
}
function bmVisible() { const out = []; const go = (l) => l.forEach((b) => { out.push(b); if (b.open) go(b.kids); }); go(S.bm); return out; }
$('#bm-add').onclick = addBookmark;
$('#bm-rename').onclick = () => bmSel && bmRename(bmSel);
$('#bm-del').onclick = () => bmSel && bmDelete(bmSel);
$('#bm-fold').onclick = () => {                  // open all, or close all if all are open
  const withKids = [...bmWalk()].map(([b]) => b).filter((b) => b.kids.length);
  const open = !withKids.every((b) => b.open);
  withKids.forEach((b) => (b.open = open));
  renderBookmarks();
};
$('#bm-tree').addEventListener('click', (e) => {
  const row = e.target.closest('.bm-row');
  if (!row || e.target.closest('.bm-in')) return;
  const f = bmFind(+row.dataset.id);
  if (!f) return;
  if (e.target.closest('[data-tw]') && f.b.kids.length) { f.b.open = !f.b.open; bmSel = f.b.id; renderBookmarks(); return; }
  bmSel = f.b.id; renderBookmarks(); bmGo(f.b);
});
$('#bm-tree').addEventListener('dblclick', (e) => { const row = e.target.closest('.bm-row'); if (row && !e.target.closest('[data-tw]')) bmRename(+row.dataset.id); });
$('#bm-tree').addEventListener('keydown', (e) => {
  if (e.target.closest('.bm-in')) return;
  const vis = bmVisible(), i = vis.findIndex((b) => b.id === bmSel), f = bmSel && bmFind(bmSel);
  const go = (b) => { if (b) { bmSel = b.id; renderBookmarks(); document.querySelector(`#bm-tree .bm-row[data-id="${b.id}"]`)?.scrollIntoView({ block: 'nearest' }); } };
  let used = true;
  if (e.altKey && f && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    const j = f.i + (e.key === 'ArrowUp' ? -1 : 1);
    if (j >= 0 && j < f.list.length) { bmSnap(); f.list.splice(f.i, 1); f.list.splice(j, 0, f.b); bmChanged(); }
  } else if (e.altKey && f && e.key === 'ArrowRight') {            // into the one above it
    const prev = f.list[f.i - 1];
    if (prev) { bmSnap(); f.list.splice(f.i, 1); prev.kids.push(f.b); prev.open = true; bmChanged(); }
  } else if (e.altKey && f && e.key === 'ArrowLeft') {             // out to the level above, just after its parent
    if (f.parent) { const p = bmFind(f.parent.id); bmSnap(); f.list.splice(f.i, 1); p.list.splice(p.i + 1, 0, f.b); bmChanged(); }
  } else if (e.key === 'ArrowDown') go(vis[Math.min(vis.length - 1, i + 1)] || vis[0]);
  else if (e.key === 'ArrowUp') go(vis[Math.max(0, i - 1)] || vis[0]);
  else if (e.key === 'ArrowRight' && f?.b.kids.length) { if (!f.b.open) { f.b.open = true; renderBookmarks(); } else go(f.b.kids[0]); }
  else if (e.key === 'ArrowLeft' && f) { if (f.b.open && f.b.kids.length) { f.b.open = false; renderBookmarks(); } else go(f.parent); }
  else if (e.key === 'Enter' && f) bmGo(f.b);
  else if (e.key === 'F2' && f) bmRename(f.b.id);
  else if ((e.key === 'Delete' || e.key === 'Backspace') && f) bmDelete(f.b.id);
  else used = false;
  if (used) { e.preventDefault(); e.stopPropagation(); }
});
// drag a bookmark: onto the top or bottom of another to go before or after it, onto its middle to go inside it
$('#bm-tree').addEventListener('dragstart', (e) => {
  const row = e.target.closest?.('.bm-row');
  if (!row) return;
  bmDrag = +row.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', row.textContent);
});
const bmZone = (row, e) => { const r = row.getBoundingClientRect(), f = (e.clientY - r.top) / r.height; return f < 0.28 ? 'before' : f > 0.72 ? 'after' : 'inside'; };
const bmClearDrop = () => document.querySelectorAll('#bm-tree .drop-before, #bm-tree .drop-after, #bm-tree .drop-inside').forEach((r) => r.classList.remove('drop-before', 'drop-after', 'drop-inside'));
$('#bm-tree').addEventListener('dragover', (e) => {
  const row = e.target.closest('.bm-row');
  if (bmDrag == null || !row) return;
  e.preventDefault();
  bmClearDrop();
  if (+row.dataset.id !== bmDrag) row.classList.add('drop-' + bmZone(row, e));
});
$('#bm-tree').addEventListener('dragleave', (e) => { if (!e.relatedTarget || !$('#bm-tree').contains(e.relatedTarget)) bmClearDrop(); });
$('#bm-tree').addEventListener('drop', (e) => {
  const row = e.target.closest('.bm-row');
  bmClearDrop();
  if (bmDrag == null || !row) return;
  e.preventDefault();
  bmMove(bmDrag, +row.dataset.id, bmZone(row, e));
  bmDrag = null;
});
$('#bm-tree').addEventListener('dragend', () => { bmDrag = null; bmClearDrop(); });

if (['notes', 'bm'].includes(loadJson(SIDE_KEY, 'pages'))) setSideTab(loadJson(SIDE_KEY, 'pages'));

/* ============================== toolbar wiring ============================== */
// Full labels when the toolbar fits on one row on this computer (its fonts, zoom and window), otherwise icons only.
function fitToolbar() {
  const bar = $('.bar1');
  if (!bar || !$('#b-settings')) return;
  bar.classList.remove('snug', 'words', 'compact', 'tiny');
  const wrapped = () => $('#b-settings').getBoundingClientRect().top > $('#b-open').getBoundingClientRect().top + 8;
  // step down only as far as needed: tighter, then names without icons, then icons without names
  if (wrapped()) bar.classList.add('snug');
  if (wrapped()) bar.classList.add('words');
  if (wrapped()) { bar.classList.remove('words'); bar.classList.add('compact'); }
  if (wrapped()) bar.classList.add('tiny');
}
let fitQueued = false;
window.addEventListener('resize', () => { if (!fitQueued) { fitQueued = true; requestAnimationFrame(() => { fitQueued = false; fitToolbar(); }); } });
document.fonts?.ready.then(fitToolbar);
function buildToolbar() {
  $('#tools').innerHTML = TOOLS.map(([id, label, key]) => id === 'shapes'
    ? `<button class="btn shapes-btn" id="b-shapes" title="Box, circle, line, arrow, check mark, cross, speech bubble, revision cloud, numbered marker">` +
      `<span class="ico"></span><span class="lbl">Shapes</span><span class="caret">▾</span></button>`
    : id === 'stamp'
    ? `<button class="btn shapes-btn" data-tool="stamp" id="b-stamp" title="Stamps: choose COPY, RECEIVED, PAID or your own wording (C = last used)">` +
      `<span class="ico">${TOOL_ICONS.stamp}</span><span class="lbl">${label}</span><span class="caret">▾</span><span class="k">${key}</span></button>`
    : id === 'signature'
    ? `<button class="btn shapes-btn" data-tool="signature" id="b-sign" title="Signatures: pick one to place, or add a new one (Space = your ★ favourite, S = last used)">` +
      `<span class="ico">${TOOL_ICONS.signature}</span><span class="lbl">${label}</span><span class="caret">▾</span><span class="k">${key}</span></button>`
    : id === 'highlight'
    ? `<button class="btn shapes-btn" id="b-hl" title="Highlight: a see-through box (G), select the words (F), or draw freehand (I)">` +
      `<span class="ico"></span><span class="lbl">Highlight</span><span class="caret">▾</span></button>`
    : id === 'hide'
    ? `<button class="btn shapes-btn" id="b-hide" title="Hide things on the page: Whiteout covers in white, Redact in black. Draw a box, or select the words. Save redacted copy… removes them for good">` +
      `<span class="ico"></span><span class="lbl">Hide</span><span class="caret">▾</span></button>`
    : `<button class="btn" data-tool="${id}" title="${esc(TOOL_TIPS[id])} (${key})"><span class="ico">${TOOL_ICONS[id] || SHAPE_ICONS[id].replace('width="20" height="20"', 'width="16" height="16"')}</span><span class="lbl">${label}</span><span class="k">${key}</span></button>`).join('');
  $('#tools').onclick = (e) => {
    if (e.target.closest('#b-shapes')) { closeSigMenu(); toggleShapesMenu(); return; }
    for (const k in DROPS) if (e.target.closest('#b-' + k)) { closeSigMenu(); closeShapesMenu(); closeStampMenu(); closeHideMenu(); toggleDropMenu(k); return; }
    if (e.target.closest('#b-hide')) { closeSigMenu(); closeShapesMenu(); closeStampMenu(); toggleHideMenu(); return; }
    if (e.target.closest('#b-sign')) {
      closeStampMenu();
      // one click gets your ★ favourite ready to place; the list still opens to pick another instead
      const opening = !$('#sig-menu').classList.contains('open'), fav = sigById(S.sigs.fav) || S.sigs.items[0];
      if (opening && S.pdf && fav) {
        S.activeSig = fav.id; setTool('signature');
        status(`${fav.name}: click the page to place it, or drag to set the size. Or pick another signature from the list. Esc to cancel.`);
      }
      toggleSigMenu(); return;
    }
    if (e.target.closest('#b-stamp')) { closeSigMenu(); closeShapesMenu(); toggleStampMenu(); return; }
    const b = e.target.closest('[data-tool]'); if (b && S.pdf) setTool(b.dataset.tool);
  };
  $('#shapes-menu').innerHTML = SHAPES.map(([id, label, key], i) => (i === SHAPE_COL1 ? '<div></div>'.repeat(SHAPE_ROWS - SHAPE_COL1) : '') +
    `<button data-shape="${id}" title="${esc(TOOL_TIPS[id])}"><span class="ico">${SHAPE_ICONS[id]}</span><span class="name">${label}</span><span class="key">${key}</span></button>`).join('');
  $('#shapes-menu').onclick = (e) => {
    const b = e.target.closest('[data-shape]');
    if (!b) return;
    closeShapesMenu();
    if (S.pdf) setTool(b.dataset.shape); else status('Open a PDF first.', 3000);
  };
  updateShapesButton(false);
  requestAnimationFrame(fitToolbar);
  wireOrganizer();
  wireHeaderFooter();
  wireWatermark();
  $('#hide-menu').innerHTML = HIDES.map(([id, label, key]) =>
    `<button data-hide="${id}" title="${esc(TOOL_TIPS[id])}"><span class="ico">${TOOL_ICONS[id]}</span><span class="name">${label}</span><span class="key">${key}</span></button>`).join('') +
    '<div class="sep"></div><button data-act="redacted"><span class="ico"></span><span class="name">Save redacted copy…</span></button>';
  $('#hide-menu').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    closeHideMenu();
    if (b.dataset.act === 'redacted') { $('#b-redacted').click(); return; }
    if (S.pdf) setTool(b.dataset.hide); else status('Open a PDF first.', 3000);
  };
  updateHideButton();
  for (const k in DROPS) {
    $(`#${k}-menu`).innerHTML = DROPS[k].list.map(([id, label, key]) =>
      `<button data-t="${id}" title="${esc(TOOL_TIPS[id])}"><span class="ico">${TOOL_ICONS[id] || SHAPE_ICONS[id].replace('width="20" height="20"', 'width="16" height="16"')}</span><span class="name">${label}</span><span class="key">${key}</span></button>`).join('');
    $(`#${k}-menu`).onclick = (e) => {
      const b = e.target.closest('[data-t]');
      if (!b) return;
      closeHlMenu();
      if (S.pdf) setTool(b.dataset.t); else status('Open a PDF first.', 3000);
    };
  }
  updateHlButton();
  $('#swatches').innerHTML = SWATCHES.map((c) => `<button class="swatch" data-c="${c}" style="background:${c}" title="${c}"></button>`).join(' ');
  $('#swatches').onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) setColor(b.dataset.c); };
  $('#swatches').addEventListener('pointerdown', (e) => e.preventDefault());     // keep typing in the text box
  $('#cur-color').oninput = (e) => { const ck = HIDE_SEL[S.tool] || S.tool; if (S.colors[ck]) { S.colors[ck] = e.target.value; markSwatch(e.target.value); } if (S.editor) setColor(e.target.value, true); };
  $('#cur-color').onchange = (e) => setColor(e.target.value);
  $('#cur-color').addEventListener('blur', () => setTimeout(() => { const ed = S.editor; if (ed && document.activeElement !== ed.ta) ed.ta.focus({ preventScroll: true }); }, 0));
  $('#i-width').onchange = (e) => {
    const v = clamp(+e.target.value || 2, 1, 40), sel = styleTargets();
    if (S.tool === 'hlpen' || (sel.length && sel.every((i) => i.hl))) { S.hlWidth = v; saveJson(HLW_KEY, v); } else S.width = v;
    e.target.value = v; applyStyleToSelection();
  };
  $('#i-size').onchange = (e) => { S.fontSize = clamp(+e.target.value || 12, 5, 96); e.target.value = S.fontSize; applyStyleToSelection(); };
  $('#b-open').onclick = $('#b-open2').onclick = openDialog;
  $('#b-save').onclick = save;
  $('#b-saveas').onclick = () => saveAs();
  $('#b-print').onclick = printDoc;
  $('#b-redacted').onclick = () => {
    if (!S.items.some((i) => i.kind === 'whiteout' || i.kind === 'redact' || i.cover)) { alert('There are no Whiteout, Redact or Edit text changes in this document.'); return; }
    saveAs(true);
  };
  $('#b-undo').onclick = undo; $('#b-redo').onclick = redo;
  $('#b-zin').onclick = () => zoomStep(1); $('#b-zout').onclick = () => zoomStep(-1);
  buildZoomMenu();
  $('#b-loupe').onclick = () => setLoupe(!LOUPE.on);
  $('#b-help').onclick = () => $('#help').showModal(); $('#help-close').onclick = () => $('#help').close();
}


/* ============================== installed app (web address only) ============================== */
// Only runs when pdFU is served from its web address; the single-file version skips all of this.
const IS_WEB = location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const APP_VERSION = document.querySelector('meta[name="app-version"]')?.content || '';

async function setupInstalledApp() {
  if (!IS_WEB || !('serviceWorker' in navigator)) return;
  let reg;
  try { reg = await navigator.serviceWorker.register('sw.js'); }
  catch (e) { console.warn('Offline support is not available:', e); return; }

  const offer = (worker) => {
    const bar = $('#update');
    bar.classList.add('on');
    $('#update-later').onclick = () => bar.classList.remove('on');
    $('#update-go').onclick = () => {
      if (S.dirty && !confirm('You have unsaved changes. Restart anyway and lose them?')) return;
      S.restarting = true;
      worker.postMessage('skip-waiting');
    };
  };
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (S.restarting) location.reload(); });
  if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w);
    });
  });
  // Look for a new version now and then while the app stays open.
  // (only a tiny file is fetched; the app itself downloads only when there really is a new version)
  let lastCheck = Date.now();
  const check = () => { if (Date.now() - lastCheck < 60 * 1000) return; lastCheck = Date.now(); reg.update().catch(() => {}); };
  setInterval(check, 15 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
  window.addEventListener('focus', check);          // clicking back into pdFU
}

/* ============================== start ============================== */
// Files opened from Explorer ("Open with pdFU", or as the default PDF app). Listen straight away,
// so the file is read while the PDF engine starts and the start card is never shown for it.
let libsReady = null;
function listenForLaunchFiles() {
  if (!('launchQueue' in window)) return;
  window.launchQueue.setConsumer(async (params) => {
    const files = (params.files || []).filter((h) => h.kind === 'file');
    if (!files.length) return;
    // shows how Edge handed over the files (helps sort out multi-file opening)
    S.launching = true;
    hideSplash();
    try {
      await libsReady;
      await addLaunchedFiles(files);
    } catch (e) { console.error(e); alert('Could not open that file:\n' + e.message); }
    finally { S.launching = false; if (!S.pdf) showSplash(); }
  });
}
/* ============================== several files in one window ============================== */
// Opening several PDFs at once (Explorer, Open dialog, drag and drop) puts them in one list; the bottom
// bar switches between them. Each switch re-reads the file, so a file saved earlier shows its signature.
S.list = []; S.listIdx = -1;
async function openEntry(i) {
  const e = S.list[i];
  if (!e) return false;
  let file;
  try { file = e.handle ? await e.handle.getFile() : e.file; }
  catch (err) { alert(`Could not open ${e.name}:\n${err.message}`); return false; }
  S.fromPictures = e.pictures || 0;
  const ok = await openFile(file, e.handle || null);
  if (ok) S.listIdx = i;
  updateFileSwitcher();
  return ok;
}
async function openFiles(entries, made = false) {          // a new list replaces the old one
  if (!made) entries = await picturesToPdfs(entries);
  if (!entries.length) return;
  if (S.dirty && !confirm('You have unsaved changes. Open other files anyway?')) return;
  S.dirty = false;
  S.list = entries.map((e) => ({ ...e, saved: false })); S.listIdx = -1;
  await openEntry(0);
}
async function addLaunchedFiles(handles) {    // files opened from Explorer
  return addEntries(handles.map((h) => ({ handle: h, name: h.name })));
}
async function addEntries(entries) {          // add to this window's files (Explorer, the + tab)
  entries = await picturesToPdfs(entries);
  if (!entries.length) return;
  if (!S.pdf) return openFiles(entries, true);
  // a file is already open: add the new files to this window's list (skipping ones already there)
  const fresh = [];
  for (const e of entries) {
    let dup = false;
    if (e.handle) for (const o of S.list) if (o.handle && (await o.handle.isSameEntry(e.handle).catch(() => false))) { dup = true; break; }
    if (!dup) fresh.push({ ...e, saved: false });
  }
  if (!S.list.length && S.pdf) S.list = [{ handle: S.fileHandle, name: S.fileName, saved: false }], S.listIdx = 0;
  const firstNew = S.list.length;
  S.list.push(...fresh);
  updateFileSwitcher();
  if (!fresh.length) return;
  if (!S.dirty) { await openEntry(firstNew); return; }       // nothing unsaved: go straight to the new file
  toast(`Added ${fresh.length} file${fresh.length === 1 ? '' : 's'}`, 'see the tabs above the page', 3500);
}
function nextFile(dir = 1) {
  if (S.list.length < 2) return;
  const i = S.listIdx + dir;
  if (i >= 0 && i < S.list.length) openEntry(i);
}
function updateFileSwitcher() {             // the file tabs
  const n = S.list.length, el = $('#tabs');
  $('#tabbar').classList.toggle('on', !!S.pdf);      // always there with a PDF open: Style lives at its right end
  if (!S.pdf || !n) { el.innerHTML = ''; return; }
  el.innerHTML = '<div id="tablist">' + S.list.map((e, i) => {
    const cur = i === S.listIdx, mark = cur && S.dirty ? '<span class="dot" title="Unsaved changes">●</span>' : e.saved ? '<span class="tk" title="Saved">✓</span>' : '';
    const base = e.name.replace(/\.pdf$/i, ''), cut = Math.max(0, base.length - 7);   // shorten in the middle: the end of a name tells files apart
    return `<div class="tab${cur ? ' cur' : ''}" data-i="${i}" role="tab" title="${esc(e.name)}">${mark}` +
           `<span class="nm"><span class="h">${esc(base.slice(0, cut))}</span><span class="t">${esc(base.slice(cut))}</span></span>` +
           `<button class="x" data-close="${i}" title="Close this file (middle-click a tab also closes it)">×</button></div>`;
  }).join('') + '</div>' + `<button class="add" id="tab-add" title="Open more PDFs here, next to these (you can select several)">+</button>` +
    (n > 1 ? `<span class="count">${S.listIdx + 1} of ${n} · Ctrl+PgUp/PgDn</span>` : '');
  const cur = el.querySelector('.tab.cur'), list = $('#tablist');
  if (cur) {                                   // keep the current tab in view (without scrolling the page)
    const l = cur.offsetLeft - list.offsetLeft;
    if (l < list.scrollLeft) list.scrollLeft = l - 20;
    else if (l + cur.offsetWidth > list.scrollLeft + list.clientWidth) list.scrollLeft = l + cur.offsetWidth - list.clientWidth + 20;
  }
}
async function closeListFile(i) {
  const e = S.list[i];
  if (!e) return;
  if (i === S.listIdx) {
    if (S.dirty && !confirm(`Close ${e.name} without saving your changes?`)) return;
    S.dirty = false;
    S.list.splice(i, 1);
    if (!S.list.length) { closeDocument(); return; }
    S.listIdx = -1;
    await openEntry(Math.min(i, S.list.length - 1));
  } else {
    S.list.splice(i, 1);
    if (i < S.listIdx) S.listIdx--;
    updateFileSwitcher();
  }
}
function closeDocument() {                    // the last tab was closed: back to the start screen
  stopScripts();
  ++S.docToken;
  if (S.editor) commitEditor();
  thumbObserver?.disconnect(); thumbQueue.clear(); thumbsEl.innerHTML = ''; textQueue.clear();
  if (S.pdf) closeDoc(S.pdf);
  if (NOTE) closeNote(true);
  closeFind();
  if (FORM.on) { FORM.on = false; document.body.classList.remove('form-mode'); }
  bmSel = bmCur = null;
  Object.assign(S, { bm: [], bmTouched: false, lock: null, signed: null, fields: new Map(), fieldById: new Map(), formVals: {}, pdf: null, pages: [], baseBytes: null, fileName: null, fileHandle: null, items: [], others: [], undo: [], redo: [],
                     dirty: false, selected: new Set(), list: [], listIdx: -1 });
  pagesEl.innerHTML = '';
  document.body.classList.remove('thumbs-on');
  $('#pagenav').classList.remove('on');
  $('#empty').style.display = '';
  showSplash();
  updateTitle(); updateButtons(); updateFileSwitcher(); showSigned(); showLock();
  status('Ready.');
}
$('#tabs').addEventListener('click', (e) => {
  if (e.target.closest('#tab-add')) { addDialog(); return; }
  const x = e.target.closest('[data-close]');
  if (x) { closeListFile(+x.dataset.close); return; }
  const t = e.target.closest('.tab');
  if (t && +t.dataset.i !== S.listIdx) openEntry(+t.dataset.i);
});
$('#tabs').addEventListener('wheel', (e) => {     // the mouse wheel scrolls the tabs sideways
  const list = e.target.closest('#tablist');
  if (!list || list.scrollWidth <= list.clientWidth || e.ctrlKey) return;
  e.preventDefault();
  list.scrollLeft += e.deltaY || e.deltaX;
}, { passive: false });
$('#tabs').addEventListener('auxclick', (e) => { const t = e.target.closest('.tab'); if (t && e.button === 1) { e.preventDefault(); closeListFile(+t.dataset.i); } });
$('#tabs').addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); });   // no autoscroll on middle-click
function markListSaved() {                  // called after a save: tick it off, follow a Save as
  const e = S.list[S.listIdx];
  if (!e) return;
  e.saved = true;
  if (S.fileHandle && e.handle !== S.fileHandle) { e.handle = S.fileHandle; e.file = null; }
  e.name = S.fileName || e.name;
  updateFileSwitcher();
}

function showSplash() { if (!S.pdf && !S.launching) $('#empty').classList.add('show'); }
function hideSplash() { $('#empty').classList.remove('show'); }

(async function start() {
  buildToolbar();
  updateStampButton();
  setTool('select');
  updateButtons();
  S.stamps = loadStamps();
  loadSigs();
  updateStampButton();
  status('Loading…');
  libsReady = Promise.all([loadLibraries(), loadStampFonts()]);
  libsReady.catch(() => {});
  listenForLaunchFiles();
  // The start card shows straight away, while the PDF engine loads. In the installed app a file may be on its
  // way from Windows: give it a moment, so the card doesn't flash before that file.
  const app = window.matchMedia?.('(display-mode: standalone)').matches;
  if (app) setTimeout(showSplash, 150); else showSplash();
  try {
    await libsReady;
    status('Ready. Open a PDF (Ctrl+O) or drag one onto the window.');
    setupInstalledApp();
    setTimeout(offerRecovery, 400);
  } catch (e) {
    console.error(e);
    status('Could not start: ' + e.message);
    alert('pdFU could not start in this browser:\n' + e.message + '\n\nPlease use a current version of Edge or Chrome.');
  }
})();
// exposed for automated tests
window.QuickPDF = { SCRIPT, tabOrderOf, tabMode, rebuildPages, addBookmark, readOutline, writeOutline, bmFind, bmMove, bmDelete, protect, unlockPdf, FORM, enterFormMode, applyFormMode, cancelFormMode, FIND, offerRecovery, writeDraft, leftDrafts, currentBytes, stampParts, stampLayout, S, APP_VERSION, openFile, buildPdf, changed, bbox, goToPage, setTool, setZoom, useFavourite, openFiles, nextFile, addLaunchedFiles, closeListFile, addFolder, loadFolders, save };
