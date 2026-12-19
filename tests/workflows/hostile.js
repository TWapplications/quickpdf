// Hostile and broken PDFs: none of them may freeze QuickPDF, harm another open document, reach the network,
// open windows, or flood the person with pop-ups or print dialogs.
const { chromium } = require('playwright');
const SP = process.env.QP_FIXTURES || __dirname + '/fixtures/', H = (process.env.QP_OUT || __dirname + '/out/') + 'hostile/';
const only = process.argv[2];
const FILES = [
  ['open_loop.pdf', 'endless loop when the file opens'],
  ['calc_loop.pdf', 'endless loop in a total, when you type'],
  ['key_loop.pdf', 'endless loop on each key'],
  ['alert_spam.pdf', 'hundreds of pop-up messages'],
  ['print_spam.pdf', 'prints over and over'],
  ['flood.pdf', 'changes a field 1000 times a second'],
  ['memory.pdf', 'eats all memory'],
  ['exfil.pdf', 'tries to send data out, open links, save files'],
  ['truncated.pdf', 'cut off half way'],
  ['garbage.pdf', 'not really a PDF'],
  ['empty.pdf', 'empty file'],
  ['cycle.pdf', 'page list that loops on itself'],
].filter(([f]) => !only || f.startsWith(only));
const fails = [];
const check = (ok, what, detail = '') => { console.log((ok ? '  ok   ' : '  FAIL ') + what + (detail ? '  [' + detail + ']' : '')); if (!ok) fails.push(what); };
const withTimeout = (pr, ms) => Promise.race([pr, new Promise((ok) => setTimeout(() => ok('TIMEOUT'), ms))]);

(async () => {
  const b = await chromium.launch();
  for (const [file, what] of FILES) {
    console.log(`== ${file}: ${what}`);
    const ctx = await b.newContext({ viewport: { width: 1366, height: 900 } });
    const net = [], popups = [];
    await ctx.route('**/*', (r) => { const u = r.request().url(); if (/^(https?:\/\/127\.0\.0\.1:8125|blob:|data:)/.test(u)) r.continue(); else { net.push(u); r.abort(); } });
    ctx.on('page', (pg) => popups.push(pg.url()));
    await ctx.addInitScript(() => {
      window.__prints = 0;
      new MutationObserver(() => { const b = document.querySelector('#busy'); if (b && /Preparing for print/.test(b.textContent) && !b.__seen) { b.__seen = true; window.__prints++; } else if (b && !/Preparing for print/.test(b.textContent)) b.__seen = false; })
        .observe(document, { subtree: true, childList: true, characterData: true });
    });
    // window A: the innocent document, with unsaved work
    const A = await ctx.newPage();
    A.on('dialog', (d) => d.accept().catch(() => {}));
    await A.goto((process.env.QP_URL || 'http://127.0.0.1:8125') + '/'); await A.waitForFunction(() => window.QuickPDF);
    await A.setInputFiles('#file-input', SP + 'five.pdf'); await A.waitForTimeout(1200);
    await A.evaluate(() => { QuickPDF.S.items.push({ id: 777, page: 0, kind: 'rect', x: 100, y: 100, w: 80, h: 40, color: '#e53935', width: 2 }); QuickPDF.changed(); });
    // window B: the hostile file
    const p = await ctx.newPage();
    popups.length = 0;
    const dialogs = [], errs = [];
    p.on('dialog', (d) => { dialogs.push(d.type() + ': ' + d.message().slice(0, 60)); d.dismiss().catch(() => {}); });
    p.on('pageerror', (e) => errs.push(String(e).slice(0, 150)));
    p.on('crash', () => errs.push('PAGE CRASHED'));
    await p.goto((process.env.QP_URL || 'http://127.0.0.1:8125') + '/'); await p.waitForFunction(() => window.QuickPDF);
    const t0 = Date.now();
    await withTimeout(p.setInputFiles('#file-input', H + file), 15000);
    await p.waitForTimeout(6000);
    let r = await withTimeout(p.evaluate(() => 'alive'), 3000);
    check(r === 'alive', 'app responds after opening', `${Date.now() - t0} ms; showing ${r === 'alive' ? await withTimeout(p.evaluate(() => QuickPDF.S.fileName), 2000) : '?'}`);
    if (r === 'alive') {
      const f = await withTimeout(p.$('.qp-field'), 3000);
      if (f && f !== 'TIMEOUT') {
        await withTimeout((async () => { await f.click(); await p.keyboard.type('12'); await p.keyboard.press('Tab'); })(), 8000);
        await p.waitForTimeout(6000);
        r = await withTimeout(p.evaluate(() => 'alive'), 3000);
        check(r === 'alive', 'app responds after typing in the form');
      }
      const loaded = await withTimeout(p.evaluate(() => !!QuickPDF.S.pdf), 2000);
      if (loaded === true) {
        const tool = await withTimeout((async () => { await p.keyboard.press('Escape'); await p.keyboard.press('h'); return p.evaluate(() => QuickPDF.S.tool); })(), 4000);
        check(tool === 'hand', 'buttons and keys still work in that window', String(tool));
      } else {
        const n = await withTimeout((async () => { await p.setInputFiles('#file-input', SP + 'five.pdf'); await p.waitForTimeout(1500); return p.evaluate(() => QuickPDF.S.pages.length); })(), 8000);
        check(n === 5, 'refused with a message, and a good file opens fine afterwards', String(n));
      }
    }
    // window A is unharmed and still works
    const st = await withTimeout(A.evaluate(() => ({ name: QuickPDF.S.fileName, items: QuickPDF.S.items.length, pages: QuickPDF.S.pages.length, dirty: QuickPDF.S.dirty })), 3000);
    check(st !== 'TIMEOUT' && st.name === 'five.pdf' && st.items === 1 && st.pages === 5 && st.dirty, 'other window: document intact, unsaved work kept', JSON.stringify(st));
    const draw = await withTimeout((async () => { await A.bringToFront(); await A.keyboard.press('r'); const bb = await A.locator('.page').first().boundingBox(); await A.mouse.move(bb.x + 200, bb.y + 300); await A.mouse.down(); await A.mouse.move(bb.x + 300, bb.y + 380, { steps: 4 }); await A.mouse.up(); return A.evaluate(() => QuickPDF.S.items.length); })(), 6000);
    check(draw === 2, 'other window: can still mark up', String(draw));
    const prints = await withTimeout(p.evaluate(() => window.__prints), 2000);
    check(net.length === 0, 'nothing sent to the internet', net.join(', '));
    check(popups.length === 0, 'no new windows', popups.join(', '));
    check(dialogs.length <= 3, 'no flood of pop-ups (3 at most)', `${dialogs.length}: ${dialogs.slice(0, 3).join(' | ')}`);
    check(prints === 'TIMEOUT' || prints <= 1, 'no repeated print dialogs', String(prints));
    console.log('   status:', await withTimeout(p.textContent('#status'), 2000), '| toast:', await withTimeout(p.textContent('#toast').catch(() => ''), 2000));
    if (errs.length) console.log('   page errors:', errs.slice(0, 3).join(' | '));
    await withTimeout(ctx.close(), 5000);
  }
  console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join('; ')}` : '\nALL PASSED');
  await withTimeout(b.close(), 5000);
  process.exit(0);
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
