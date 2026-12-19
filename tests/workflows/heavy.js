// A heavy drawing (6 A1 sheets, 40,000 lines and 1,500 labels each): open, draw, move around, mark up, find, save.
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const SP = process.env.QP_FIXTURES || __dirname + '/fixtures/', C = process.env.QP_OUT || __dirname + '/out/';
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1920, height: 1080 }, acceptDownloads: true });
  await ctx.addInitScript(() => { delete window.showSaveFilePicker; delete window.showOpenFilePicker; });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(String(e)));
  await p.goto((process.env.QP_URL || 'http://127.0.0.1:8125') + '/'); await p.waitForFunction(() => window.QuickPDF);
  const lag = () => p.evaluate(() => new Promise((ok) => { const t = performance.now(); setTimeout(() => ok(performance.now() - t), 0); }));
  let t = Date.now();
  await p.setInputFiles('#file-input', SP + 'heavy_drawing.pdf');
  await p.waitForFunction(() => QuickPDF.S.pages.length === 6 && QuickPDF.S.pages[0].baseScale > 0, null, { timeout: 60000 });
  console.log('open to first sheet drawn:', Date.now() - t, 'ms');
  // key presses stay quick while it draws
  const lags = []; for (let i = 0; i < 10; i++) { await p.keyboard.press('PageDown'); lags.push(await lag()); await p.waitForTimeout(150); }
  console.log('page-down response (ms):', lags.map((x) => Math.round(x)).join(' '));
  t = Date.now(); await p.evaluate(() => QuickPDF.setZoom(2)); await p.waitForTimeout(300);
  await p.waitForFunction(() => { const pg = QuickPDF.S.pages.find((x) => x.el.getBoundingClientRect().top < innerHeight && x.el.getBoundingClientRect().bottom > 0); return pg && (pg.detailScale > 0 || pg.baseScale >= 1.5); }, null, { timeout: 30000 }).catch(() => {});
  console.log('zoom to 200% and sharp:', Date.now() - t, 'ms');
  await p.evaluate(() => QuickPDF.setZoom(0.5));
  t = Date.now();
  await p.evaluate(() => { const S = QuickPDF.S; for (let i = 0; i < 300; i++) S.items.push({ id: 9000 + i, page: i % 6, kind: 'rect', x: 50 + (i % 30) * 60, y: 50 + Math.floor(i / 30) * 60, w: 40, h: 30, color: '#e53935', width: 2 }); QuickPDF.changed(); });
  console.log('300 markups added:', Date.now() - t, 'ms; lag after', Math.round(await lag()), 'ms');
  t = Date.now(); await p.keyboard.press('Control+f'); await p.fill('#find-input', 'REV C'); await p.waitForFunction(() => /of 6/.test(document.querySelector('#find-count').textContent), null, { timeout: 30000 }).catch(() => {});
  console.log('find "REV C" on all sheets:', Date.now() - t, 'ms', await p.textContent('#find-count')); await p.keyboard.press('Escape');
  t = Date.now(); const d = p.waitForEvent('download', { timeout: 120000 }); await p.click('#b-saveas'); await (await d).saveAs(C + 'heavy_out.pdf');
  console.log('save:', Date.now() - t, 'ms');
  console.log(execFileSync('python3', [__dirname + '/verify.py', C + 'heavy_out.pdf', '']).toString().slice(0, 60));
  console.log('errors:', errs);
  await b.close();
})();
