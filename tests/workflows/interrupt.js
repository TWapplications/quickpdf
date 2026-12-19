// Interrupted and failed operations: disk full, file locked, export failing, the window closing mid-save or
// mid-shrink. Nothing may be lost or half-written, and the messages must say what happened.
const { chromium } = require('playwright');
const SP = process.env.QP_FIXTURES || __dirname + '/fixtures/';
const fails = [];
const check = (ok, what, detail = '') => { console.log((ok ? '  ok   ' : '  FAIL ') + what + (detail ? '  [' + detail + ']' : '')); if (!ok) fails.push(what); };

// a fake Save dialog: hands back a file that fails the way we ask
const fakePicker = () => {
  window.__fs = { mode: 'ok', aborted: 0, written: null, closed: 0 };
  const fail = (name) => { const e = new Error(name); Object.defineProperty(e, 'name', { value: name }); return e; };
  const handle = (n) => ({
    kind: 'file', name: n,
    async createWritable() {
      if (window.__fs.mode === 'locked') throw fail('NoModificationAllowedError');
      return {
        async write(d) {
          if (window.__fs.mode === 'full') throw fail('QuotaExceededError');
          if (window.__fs.mode === 'hang') return new Promise(() => {});
          window.__fs.written = d;
        },
        async close() { window.__fs.closed++; },
        async abort() { window.__fs.aborted++; },
      };
    },
    async queryPermission() { return 'granted'; }, async requestPermission() { return 'granted'; },
    async isSameEntry() { return false; }, async getFile() { return new File([window.__fs.written || ''], n); },
  });
  window.showSaveFilePicker = async (o) => handle(o?.suggestedName || 'out.pdf');
  delete window.showDirectoryPicker;
};

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  await ctx.addInitScript(fakePicker);
  let p = await ctx.newPage();
  let dialogs = [];
  const hook = (pg) => { pg.on('dialog', (d) => { dialogs.push(d.message()); d.accept().catch(() => {}); }); };
  hook(p);
  await p.goto((process.env.QP_URL || 'http://127.0.0.1:8125') + '/'); await p.waitForFunction(() => window.QuickPDF);
  await p.setInputFiles('#file-input', SP + 'five.pdf'); await p.waitForTimeout(1200);
  await p.evaluate(() => { QuickPDF.S.items.push({ id: 501, page: 0, kind: 'rect', x: 100, y: 100, w: 80, h: 40, color: '#e53935', width: 2 }); QuickPDF.changed(); });
  await p.waitForTimeout(2500);                                // the recovery copy gets written

  console.log('== disk full while saving');
  await p.evaluate(() => { window.__fs.mode = 'full'; }); dialogs = [];
  await p.evaluate(() => document.querySelector('#b-saveas').click()); await p.waitForTimeout(2500);
  let st = await p.evaluate(() => ({ dirty: QuickPDF.S.dirty, aborted: window.__fs.aborted, busy: document.querySelector('#busy').classList.contains('on') }));
  check(dialogs.some((d) => /not enough free space/.test(d) && /not changed/.test(d)), 'plain message: disk full, file not changed', dialogs[0]?.split('\n')[0]);
  check(st.dirty, 'still marked unsaved (changes kept)');
  check(st.aborted === 1, 'half-written temporary copy thrown away', String(st.aborted));
  check(!st.busy, 'app not stuck on "Saving…"');

  console.log('== file open in another program');
  await p.evaluate(() => { window.__fs.mode = 'locked'; }); dialogs = [];
  await p.evaluate(() => document.querySelector('#b-saveas').click()); await p.waitForTimeout(2500);
  check(dialogs.some((d) => /open in another program/.test(d)), 'plain message: file locked', dialogs[0]?.split('\n')[0]);
  check(await p.evaluate(() => QuickPDF.S.dirty), 'still marked unsaved');

  console.log('== export with the disk full');
  await p.evaluate(() => { window.__fs.mode = 'full'; }); dialogs = [];
  await p.click('#b-more'); await p.click('#more-menu [data-act="export"]'); await p.waitForTimeout(400);
  await p.check('#dlg-export input[name=ex-kind][value=png]'); await p.click('#ex-save'); await p.waitForTimeout(4000);
  check(dialogs.some((d) => /not enough free space/.test(d)), 'export: plain message, nothing half-done', dialogs[0]?.split('\n')[0]);
  check(!(await p.evaluate(() => document.querySelector('#busy').classList.contains('on'))), 'export: app not stuck');

  console.log('== then saving works');
  await p.evaluate(() => { window.__fs.mode = 'ok'; window.__fs.written = null; }); dialogs = [];
  await p.evaluate(() => document.querySelector('#b-saveas').click()); await p.waitForTimeout(2500);
  st = await p.evaluate(() => ({ dirty: QuickPDF.S.dirty, bytes: window.__fs.written ? window.__fs.written.length || window.__fs.written.size : 0 }));
  check(!st.dirty && st.bytes > 1000, 'saves fine once the problem is gone', JSON.stringify(st));

  console.log('== window closes in the middle of saving');
  await p.evaluate(() => { QuickPDF.S.items.push({ id: 502, page: 1, kind: 'rect', x: 50, y: 50, w: 60, h: 30, color: '#1e88e5', width: 2 }); QuickPDF.changed(); });
  await p.waitForTimeout(2500);
  await p.evaluate(() => { window.__fs.mode = 'hang'; });
  await p.keyboard.press('Control+s'); await p.waitForTimeout(800);
  await p.close({ runBeforeUnload: false });                   // like the power going, or Edge being ended
  p = await ctx.newPage(); hook(p); dialogs = [];
  await p.goto((process.env.QP_URL || 'http://127.0.0.1:8125') + '/'); await p.waitForFunction(() => window.QuickPDF); await p.waitForTimeout(2000);
  const offered = await p.evaluate(() => document.querySelector('#dlg-recover')?.open);
  check(offered, 'next start offers the unsaved work back');
  if (offered) {
    await p.click('#dlg-recover [data-rec]'); await p.waitForTimeout(2500);
    const items = await p.evaluate(() => QuickPDF.S.items.map((i) => i.id));
    check(items.includes(501) && items.includes(502), 'both changes come back', JSON.stringify(items));
  }

  console.log('== window closes in the middle of shrinking a big file');
  await p.evaluate(() => { QuickPDF.S.dirty = false; });
  await p.setInputFiles('#file-input', SP + 'big.pdf'); await p.waitForTimeout(3000);
  await p.evaluate(() => { QuickPDF.S.items.push({ id: 601, page: 0, kind: 'rect', x: 80, y: 80, w: 60, h: 30, color: '#43a047', width: 2 }); QuickPDF.changed(); });
  await p.waitForTimeout(3000);
  await p.click('#b-more'); await p.click('#more-menu [data-act="shrink"]'); await p.waitForTimeout(400); await p.click('#sh-ok');
  await p.waitForTimeout(700);
  await p.close({ runBeforeUnload: false });
  p = await ctx.newPage(); hook(p);
  await p.goto((process.env.QP_URL || 'http://127.0.0.1:8125') + '/'); await p.waitForFunction(() => window.QuickPDF); await p.waitForTimeout(2500);
  const rows = await p.$$eval('#dlg-recover [data-rec]', (r) => r.length).catch(() => 0);
  check(rows >= 1, 'unsaved work from the big file is offered back', `${rows} offered`);
  if (rows) {
    const names = await p.$$eval('#dlg-recover .rec-name, #dlg-recover b', (r) => r.map((x) => x.textContent)).catch(() => []);
    console.log('   offered:', JSON.stringify(names));
  }
  console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join('; ')}` : '\nALL PASSED');
  await b.close();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
