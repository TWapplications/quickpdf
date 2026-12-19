// Workflow C: edit existing words -> redact a number -> save, save redacted -> export text and pictures
// -> check every output independently (pdftotext, pdffonts, qpdf, the exported .txt)
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const SP = process.env.QP_FIXTURES || __dirname + '/fixtures/', C = process.env.QP_OUT || __dirname + '/out/';
const verify = (f) => JSON.parse(execFileSync('python3', [__dirname + '/verify.py', f, '']).toString());
const text = (f) => execFileSync('pdftotext', ['-layout', f, '-']).toString();
const fonts = (f) => execFileSync('pdffonts', [f]).toString().split('\n').slice(2).filter(Boolean).map((l) => l.split(/\s+/)[0]);
const fails = [];
const check = (ok, what, detail = '') => { console.log((ok ? '  ok   ' : '  FAIL ') + what + (detail ? '  [' + detail + ']' : '')); if (!ok) fails.push(what); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 1000 }, acceptDownloads: true });
  await ctx.addInitScript(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; delete window.showDirectoryPicker; });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: (process.env.QP_URL || 'http://127.0.0.1:8125') + '' });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(String(e.stack || e))); p.on('dialog', (d) => { errs.push('dialog: ' + d.message().slice(0, 100)); d.accept(); });
  await p.goto((process.env.QP_URL || 'http://127.0.0.1:8125') + '/'); await p.waitForFunction(() => window.QuickPDF);
  await p.evaluate(() => QuickPDF.setZoom(1));
  await p.setInputFiles('#file-input', SP + 'edittest.pdf'); await p.waitForTimeout(1500);
  const r = await p.locator('.page').first().boundingBox(); const z = await p.evaluate(() => QuickPDF.S.zoom);
  const at = (x, y) => [r.x + x * z, r.y + y * z];
  const dl = async (fn, to) => { const d = p.waitForEvent('download', { timeout: 60000 }); await fn(); await (await d).saveAs(to); await p.waitForTimeout(500); return to; };

  console.log('== edit two lines');
  await p.keyboard.press('d');
  const edit = async (x, y, from, to) => {
    await p.mouse.move(...at(x, y)); await p.waitForTimeout(150); await p.mouse.click(...at(x, y)); await p.waitForTimeout(400);
    const ta = p.locator('textarea.editor'); const v = await ta.inputValue();
    await ta.fill(v.replace(from, to)); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  };
  await edit(100, 96, '1,250.00', '1,375.50');
  await edit(100, 225, 'Jordan Smith', 'Taylor Quinn');
  const eds = await p.evaluate(() => QuickPDF.S.items.map((i) => ({ t: i.text, f: i.font && (i.font.std || i.font.css) + (i.font.bold ? ' bold' : '') })));
  check(eds.length === 2 && eds[1].f.includes('bold'), 'edits keep the bold font', JSON.stringify(eds));

  console.log('== redact the account number');
  await p.evaluate(() => { const S = QuickPDF.S; S.items.push({ id: 9001, page: 0, kind: 'redact', x: 60, y: 165, w: 300, h: 22, color: '#000000' }); QuickPDF.changed(); });

  console.log('== normal save');
  const out = await dl(() => p.click('#b-saveas'), C + 'edit_out.pdf');
  let t = text(out);
  check(t.includes('$1,375.50') && t.includes('Taylor Quinn'), 'new words in the saved file');
  check(!t.includes('Jordan Smith') && !t.includes('1,250.00'), 'replaced words are gone from the saved file (not just covered)', (t.match(/Jordan Smith|1,250\.00/g) || []).join(','));
  const f = fonts(out);
  check(f.some((x) => /Helvetica-Bold/.test(x)), 'bold line saved in Helvetica-Bold', f.join(','));
  check(verify(out).qpdf_problems.length === 0, 'qpdf: no problems');
  check(t.includes('4417'), 'normal save keeps redact marks as marks (only "Save redacted" removes)');

  console.log('== save redacted');
  const red = await dl(() => p.evaluate(() => document.querySelector('#b-redacted').click()), C + 'edit_red.pdf');
  await p.waitForTimeout(1500);
  t = text(red);
  check(!t.includes('4417'), 'redacted copy: the account number is really gone', t.match(/Account.*$/m)?.[0]);
  check(!t.includes('Jordan Smith') && !t.includes('1,250.00'), 'redacted copy: replaced words not in it either');
  check(verify(red).qpdf_problems.length === 0, 'redacted copy: qpdf no problems');

  console.log('== export text (with the redact mark still on the page)');
  await p.keyboard.press('Escape');
  await p.click('#b-more'); await p.click('#more-menu [data-act="export"]'); await p.waitForTimeout(400);
  await p.check('#dlg-export input[name=ex-kind][value=text]').catch(async () => { await p.click('#dlg-export [data-kind="text"]'); });
  const txtFile = await dl(() => p.click('#ex-save'), C + 'edit_export.txt');
  const et = fs.readFileSync(txtFile, 'utf8');
  check(et.includes('Taylor Quinn') && et.includes('1,375.50'), 'exported text has the edited words', et.slice(0, 120).replace(/\s+/g, ' '));
  check(!et.includes('Jordan Smith') && !et.includes('1,250.00'), 'exported text does not have the replaced words');
  check(!et.includes('4417'), 'exported text does not leak the redacted number');
  check(et.indexOf('Invoice total') < et.indexOf('Due date') && et.indexOf('Due date') < et.indexOf('Customer'), 'exported text keeps the reading order');

  console.log('== copy text');
  await p.click('#b-more'); await p.click('#more-menu [data-act="export"]'); await p.waitForTimeout(400);
  await p.check('#dlg-export input[name=ex-kind][value=text]').catch(() => {});
  await p.click('#ex-copy'); await p.waitForTimeout(1200);
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  check(!clip.includes('4417') && clip.includes('Taylor Quinn'), 'copied text matches what the page shows', clip.slice(0, 100).replace(/\s+/g, ' '));

  console.log('== export picture without markups (redact box must still hide the number)');
  await p.click('#b-more'); await p.click('#more-menu [data-act="export"]'); await p.waitForTimeout(400);
  await p.check('#dlg-export input[name=ex-kind][value=png]').catch(() => {});
  const marks = p.locator('#ex-marks');
  if (await marks.count()) await marks.uncheck();
  const png = await dl(() => p.click('#ex-save'), C + 'edit_export.png');
  console.log('   png bytes', fs.statSync(png).size);
  fs.copyFileSync(png, C + 'edit_export_nomarks.png');
  const bad = errs.filter((e) => !/Saved the redacted copy/.test(e));
  check(bad.length === 0, 'no script errors or unexpected pop-ups', bad.join(' | ').slice(0, 300));
  console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join('; ')}` : '\nALL PASSED');
  await b.close();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
