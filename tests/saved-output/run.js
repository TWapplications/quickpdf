// Saved-output check, browser half. Opens the awkward test PDF in QuickPDF, puts one of every kind of markup
// on every page with the real tools and the mouse (plus a header & footer with a logo, and a comment), then:
//  - screenshots each page as shown, with and without the markups (so the markups alone can be measured)
//  - saves (gen1), reopens and saves again twice (gen2, gen3), recording the markups after each reopening
// compare.py then checks the saved file against the screen, drawn by a different PDF engine.
// Usage: node run.js SITE_URL OUT_DIR   (OUT_DIR holds awkward.pdf and pages.json from make_pdfs.py)
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const [URL_, OUT] = [process.argv[2] || 'http://localhost:8125/', process.argv[3] || 'out'];
const DPR = 2, ZOOM = 0.8;
const PAGES = JSON.parse(fs.readFileSync(path.join(OUT, 'pages.json'))).pages;
const META = JSON.parse(fs.readFileSync(path.join(OUT, 'pages.json')));
// one of each, in a 4 x 5 grid of cells on every page
const KINDS = ['rect', 'ellipse', 'line', 'arrow', 'cloud', 'pen', 'hlpen', 'highlight', 'whiteout', 'redact',
  'text', 'bubble', 'check', 'cross', 'marker', 'stamp', 'signature', 'note'];
const KEY = { rect: 'r', ellipse: 'e', line: 'l', arrow: 'a', cloud: 'k', pen: 'p', hlpen: 'i', highlight: 'g', whiteout: 'w', redact: 'x',
  text: 't', bubble: 'b', check: 'y', cross: 'n', marker: 'm', stamp: 'c', signature: 's', note: 'o' };
const COLS = 4, ROWS = 5, AREA = { x0: 0.06, x1: 0.94, y0: 0.17, y1: 0.86 };
// a small drawn signature, kept in the browser like a real one
const SIG = { fav: 'sig1', items: [{ id: 'sig1', name: 'Test signature', aspect: 3,
  strokes: [[[0.04, 0.6], [0.12, 0.2], [0.2, 0.8], [0.3, 0.25], [0.4, 0.75], [0.5, 0.3], [0.62, 0.7]], [[0.66, 0.5], [0.96, 0.45]]] }] };
const LOGO = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'logo.png')).toString('base64');

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 1750 }, deviceScaleFactor: DPR, acceptDownloads: true });
  await ctx.addInitScript((sig) => {
    if (!localStorage.getItem('quickpdf.signatures.v1')) localStorage.setItem('quickpdf.signatures.v1', sig);
    localStorage.setItem('quickpdf.stampScope.v1', JSON.stringify({ scope: 'this', list: '' }));
    localStorage.setItem('quickpdf.author.v1', JSON.stringify('Test Author'));
    localStorage.setItem('quickpdf.authorAsked.v1', 'true');
    localStorage.setItem('quickpdf.thumbs.v1', 'false');
  }, JSON.stringify(SIG));
  const p = await ctx.newPage();
  const problems = [];
  p.on('pageerror', (e) => problems.push('page error: ' + e));
  p.on('console', (m) => { if (m.type() === 'error') problems.push('console: ' + m.text()); });
  p.on('dialog', (d) => d.accept());
  await p.goto(URL_); await p.waitForFunction(() => window.QuickPDF);
  const ev = (f, a) => p.evaluate(f, a);
  const open = async (file) => {
    await p.setInputFiles('#file-input', file);
    await p.waitForFunction((n) => window.QuickPDF.S.pages.length === n && !document.body.classList.contains('busy'), PAGES.length, { timeout: 30000 });
    await p.waitForTimeout(800);
    await ev((z) => window.QuickPDF.setZoom(z), ZOOM); await p.waitForTimeout(600);
  };
  const showPage = async (i) => {
    await ev((i) => window.QuickPDF.S.pages[i].el.scrollIntoView({ block: 'start' }), i);
    await p.waitForTimeout(700);
    return p.locator('.page').nth(i).boundingBox();
  };
  await open(path.join(OUT, 'awkward.pdf'));

  // ---- put the markups on, with the tools ----
  for (let i = 0; i < PAGES.length; i++) {
    const r = await showPage(i), pg = PAGES[i];
    const sx = r.width / pg.w, sy = r.height / pg.h;              // screen px per point
    const at = (fx, fy) => [r.x + fx * r.width, r.y + fy * r.height];
    const cell = (k) => { const c = k % COLS, rw = Math.floor(k / COLS), cw = (AREA.x1 - AREA.x0) / COLS, ch = (AREA.y1 - AREA.y0) / ROWS;
      return (fx, fy) => at(AREA.x0 + (c + fx) * cw, AREA.y0 + (rw + fy) * ch); };
    // Edit text: the PDF's own line near the top
    await p.keyboard.press('Escape'); await p.mouse.click(r.x + r.width + 30, r.y + 10).catch(() => {});
    await p.keyboard.press('d');
    await p.mouse.click(r.x + (META.edit_at[0] * pg.w - 40 + 30) * sx, r.y + (META.edit_at[1] * pg.h - 4) * sy);
    await p.waitForTimeout(500);
    if (await p.locator('textarea.editor').count()) { await p.locator('textarea.editor').fill('EDITED 4471'); await p.keyboard.press('Escape'); }
    else problems.push(`page ${i + 1}: Edit text did not open on the PDF's text`);
    await p.waitForTimeout(150);
    for (let k = 0; k < KINDS.length; k++) {
      const kind = KINDS[k], C = cell(k);
      await p.keyboard.press(KEY[kind]); await p.waitForTimeout(60);
      if (kind === 'text') { await p.mouse.click(...C(0.12, 0.45)); await p.keyboard.type('Typed 12'); await p.keyboard.press('Escape'); }
      else if (kind === 'note') { await p.mouse.click(...C(0.3, 0.5)); await p.waitForTimeout(150); await p.keyboard.type('Check this'); await p.keyboard.press('Escape'); }
      else if (kind === 'pen' || kind === 'hlpen') {
        await p.mouse.move(...C(0.15, 0.6)); await p.mouse.down();
        for (const [fx, fy] of [[0.3, 0.25], [0.45, 0.7], [0.6, 0.3], [0.75, 0.65], [0.85, 0.4]]) await p.mouse.move(...C(fx, fy), { steps: 6 });
        await p.mouse.up();
      } else {
        await p.mouse.move(...C(0.15, 0.22)); await p.mouse.down(); await p.mouse.move(...C(0.85, 0.78), { steps: 8 }); await p.mouse.up();
        if (kind === 'bubble') { await p.waitForTimeout(150); await p.keyboard.type('Bubble'); await p.keyboard.press('Escape'); }
        if (kind === 'stamp') { await p.waitForTimeout(250); if (await p.locator('#dlg-stamp[open]').count()) await p.click('#st-ok'); }
      }
      await p.waitForTimeout(120);
      await p.keyboard.press('Escape');
    }
  }
  // header & footer with a logo, on every page
  await ev((logo) => {
    const Q = window.QuickPDF, S = Q.S;
    S.images.testlogo = logo;
    S.hf = { hl: 'DWG-1045', hc: 'Saved-output test', hr: '', fl: 'REV. 02', fc: '', fr: 'Page {page} of {pages}', apply: 'all', range: '', start: 1,
      skipCount: false, dateMode: 'fixed', date: '2026-12-18', dateFmt: 'MMM D, YYYY', font: 'sans', bold: false, size: 9, color: '#000000', margin: 36,
      pics: { hr: { img: 'testlogo', ar: 3, h: 22 } } };
    Q.setTool('select'); S.selected.clear(); Q.changed();
  }, LOGO);
  const placed = await ev(() => window.QuickPDF.S.items.map((it) => ({ kind: it.kind, page: it.page, ...window.QuickPDF.bbox(it), cover: !!it.cover })));
  const want = PAGES.length * (KINDS.length + 1);
  if (placed.length !== want) problems.push(`placed ${placed.length} markups, expected ${want}: ` +
    JSON.stringify(PAGES.map((_, i) => KINDS.filter((k) => !placed.some((it) => it.page === i && (it.kind === k || (k === 'hlpen' && it.kind === 'pen')))))));

  // ---- the screen, page by page, with and without the markups ----
  const shots = [];
  await p.addStyleTag({ content: '#pagenav, .num-badge { visibility: hidden !important; }' });
  for (let i = 0; i < PAGES.length; i++) {
    const r = await showPage(i);
    await p.waitForTimeout(500);
    const el = p.locator('.page').nth(i);
    await el.screenshot({ path: path.join(OUT, `screen_${i + 1}.png`) });
    const tag = await p.addStyleTag({ content: '.page svg.hl, .page svg.ann { visibility: hidden !important; }' });
    await el.screenshot({ path: path.join(OUT, `screen_${i + 1}_bare.png`) });
    await tag.evaluate((t) => t.remove());
    shots.push({ page: i, cssW: r.width, cssH: r.height });
  }

  // ---- save, reopen, save again (three generations) ----
  const snapshot = () => ev(() => window.QuickPDF.S.items.map((it) => {
    const b = window.QuickPDF.bbox(it);
    return { kind: it.kind, page: it.page, x: +b.x.toFixed(2), y: +b.y.toFixed(2), w: +b.w.toFixed(2), h: +b.h.toFixed(2), text: it.text || '' };
  }).sort((a, b) => a.page - b.page || a.kind.localeCompare(b.kind) || a.y - b.y || a.x - b.x));
  const gens = [{ items: await snapshot(), hf: await ev(() => JSON.stringify(window.QuickPDF.S.hf)) }];
  for (let g = 1; g <= 3; g++) {
    const bytes = await ev(async () => Array.from(await window.QuickPDF.buildPdf()));
    const f = path.join(OUT, `gen${g}.pdf`);
    fs.writeFileSync(f, Buffer.from(bytes));
    await open(f);
    gens.push({ items: await snapshot(), hf: await ev(() => JSON.stringify(window.QuickPDF.S.hf)), size: bytes.length });
  }
  // the markups must come back where they were, every time
  for (let g = 1; g <= 3; g++) {
    const a = gens[0].items, b = gens[g].items;
    if (a.length !== b.length) { problems.push(`reopening gen${g}: ${b.length} markups came back, expected ${a.length}`); continue; }
    a.forEach((x, k) => {
      const y = b[k], d = Math.max(Math.abs(x.x - y.x), Math.abs(x.y - y.y), Math.abs(x.w - y.w), Math.abs(x.h - y.h));
      if (x.kind !== y.kind || x.page !== y.page || d > 0.05 || x.text !== y.text)
        problems.push(`reopening gen${g}: page ${x.page + 1} ${x.kind} moved or changed (${JSON.stringify(x)} -> ${JSON.stringify(y)})`);
    });
    if (gens[g].hf !== gens[0].hf) problems.push(`reopening gen${g}: header & footer settings changed`);
  }
  fs.writeFileSync(path.join(OUT, 'run.json'), JSON.stringify({ zoom: ZOOM, dpr: DPR, pages: PAGES, shots, placed, sizes: gens.slice(1).map((g) => g.size), problems }, null, 1));
  console.log(`placed ${placed.length} markups on ${PAGES.length} pages; saved and reopened 3 times; ${problems.length} problem(s) in the browser part`);
  problems.forEach((x) => console.log('  - ' + x));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(2); });
