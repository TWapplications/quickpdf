// Workflow A: a real day's job on one file, then save, reopen, check with independent tools, and do a second round.
// password-protected file with a scan -> OCR -> text markup -> comment -> form fields -> insert + reorder pages
// -> bookmark -> header & footer -> save -> independent check -> reopen -> fill the field, shrink -> save -> check again
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs');
const SP = process.env.QP_FIXTURES || __dirname + '/fixtures/', C = process.env.QP_OUT || __dirname + '/out/';
const PW = 'chain1';
const verify = (f) => JSON.parse(execFileSync('python3', [__dirname + '/verify.py', f, PW]).toString());
const fails = [];
const check = (ok, what, detail = '') => { console.log((ok ? '  ok   ' : '  FAIL ') + what + (detail ? '  [' + detail + ']' : '')); if (!ok) fails.push(what); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  await ctx.addInitScript(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; delete window.showDirectoryPicker; });
  const newPage = async () => {
    const p = await ctx.newPage();
    p.errs = []; p.dialogs = [];
    p.on('pageerror', (e) => p.errs.push(String(e.stack || e)));
    p.on('console', (m) => { if (m.type() === 'error') p.errs.push('console: ' + m.text()); });
    p.on('dialog', (d) => { p.dialogs.push(d.message().slice(0, 100)); d.accept(); });
    await p.goto((process.env.QP_URL || 'http://127.0.0.1:8125') + '/'); await p.waitForFunction(() => window.QuickPDF);
    return p;
  };
  const openLocked = async (p, f) => {
    await p.setInputFiles('#file-input', f); await p.waitForSelector('#dlg-pass[open]', { timeout: 15000 });
    await p.fill('#pass-input', PW); await p.click('#pass-ok');
    await p.waitForFunction(() => QuickPDF.S.pages.length > 0 && QuickPDF.S.lock, null, { timeout: 20000 }); await p.waitForTimeout(1200);
  };
  const saveDownload = async (p, to) => {
    const dl = p.waitForEvent('download', { timeout: 60000 });
    await p.click('#b-saveas');
    const d = await dl; await d.saveAs(to); await p.waitForTimeout(800);
  };
  const pageBox = (p, i) => p.locator(`.page[data-index="${i}"]`).boundingBox();
  const findCount = async (p, words) => {
    await p.keyboard.press('Control+f'); await p.fill('#find-input', words); await p.waitForTimeout(1500);
    const c = await p.textContent('#find-count'); await p.keyboard.press('Escape'); return c;
  };
  const items = (p) => p.evaluate(() => QuickPDF.S.items.map((i) => ({ kind: i.kind, page: i.page, text: i.text, name: i.name, ftype: i.ftype })));

  console.log('== Round 1: open the protected file');
  let p = await newPage();
  await openLocked(p, SP + 'chain_src.pdf');
  check(await p.evaluate(() => QuickPDF.S.pages.length) === 3, 'opened with the password, 3 pages');

  console.log('== OCR');
  await p.click('#b-ocr'); await p.waitForTimeout(800);
  await p.click('#ocr-ok');
  await p.waitForFunction(() => !document.querySelector('#dlg-ocr').open, null, { timeout: 180000 }); await p.waitForTimeout(800);
  const ocrFind = await findCount(p, 'Invoice');
  check(/\d+ of \d+|^\d+/.test(ocrFind) && !/^0|No/.test(ocrFind), 'Find sees OCR words on the scan', ocrFind);

  console.log('== markups');
  await p.evaluate(() => QuickPDF.goToPage(0)); await p.waitForTimeout(400);
  let bx = await pageBox(p, 0);
  await p.keyboard.press('t'); await p.mouse.click(bx.x + bx.width * 0.6, bx.y + bx.height * 0.08); await p.waitForTimeout(300);
  await p.keyboard.type('QC CHECKED'); await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  await p.keyboard.press('o'); await p.mouse.click(bx.x + bx.width * 0.85, bx.y + bx.height * 0.2); await p.waitForTimeout(400);
  await p.fill('#np-text', 'Rate looks wrong, confirm with carrier'); await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  await p.keyboard.press('v');
  const it1 = await items(p);
  check(it1.some((i) => i.kind === 'text' && i.text === 'QC CHECKED'), 'text box added');
  check(it1.some((i) => i.kind === 'note'), 'comment added');

  console.log('== form fields');
  await p.click('#b-form'); await p.waitForTimeout(800);
  bx = await pageBox(p, 0);
  await p.click('#form-bar [data-ft=text]'); await p.mouse.click(bx.x + bx.width * 0.5, bx.y + bx.height * 0.6); await p.waitForTimeout(300);
  await p.click('#form-bar [data-ft=check]'); await p.mouse.click(bx.x + bx.width * 0.15, bx.y + bx.height * 0.6); await p.waitForTimeout(300);
  const fieldsMade = (await items(p)).filter((i) => i.kind === 'field');
  check(fieldsMade.length === 2, 'two fields placed', fieldsMade.map((f) => f.ftype + ':' + f.name).join(', '));
  await p.click('#fb-done'); await p.waitForTimeout(2000);

  console.log('== insert two pages and reorder');
  await p.click('#b-pages'); await p.waitForTimeout(1000);
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#org-insert')]);
  await fc.setFiles(SP + 'extra.pdf'); await p.waitForTimeout(1500);
  const cards = () => p.locator('#org-grid .org-card');
  const nCards = await cards().count();
  const order = () => p.$$eval('#org-grid .org-card', (c) => c.map((x) => x.title).join(' | '));
  console.log('   after insert:', await order());
  // drag the scanned page (last card) to the front
  await cards().nth(4).click(); await p.waitForTimeout(200);
  const s = await cards().nth(4).boundingBox(), t = await cards().nth(0).boundingBox();
  await p.mouse.move(s.x + s.width / 2, s.y + s.height / 2); await p.mouse.down();
  await p.mouse.move(s.x + s.width / 2 - 30, s.y + 40, { steps: 5 }); await p.mouse.move(t.x + 10, t.y + t.height / 2, { steps: 10 }); await p.mouse.up();
  await p.waitForTimeout(400);
  console.log('   after drag:', await order());
  await p.click('#org-done'); await p.waitForTimeout(2500);
  const nPages = await p.evaluate(() => QuickPDF.S.pages.length);
  check(nPages === nCards && nPages >= 5, 'pages inserted', `${nPages} pages`);
  const firstText = await p.evaluate(async () => (await QuickPDF.S.pages[0].proxy.getTextContent()).items.map((i) => i.str).join(' ').slice(0, 60));
  check(/LADING/.test(firstText), 'scan moved to the front (its OCR text came along)', firstText);
  const it2 = await items(p);
  check(it2.some((i) => i.kind === 'text' && i.text === 'QC CHECKED' && i.page === 1), 'text box followed its page to page 2');
  check(it2.some((i) => i.kind === 'note' && i.page === 1), 'comment followed its page to page 2');

  console.log('== bookmark + header & footer');
  await p.evaluate(() => QuickPDF.goToPage(0)); await p.waitForTimeout(500);
  console.log('   focus before b:', await p.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.tagName)));
  await p.keyboard.press('Control+b'); await p.waitForTimeout(400);
  console.log('   focus after b:', await p.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.className || document.activeElement.tagName)), JSON.stringify(await p.evaluate(() => QuickPDF.S.bm.map((x) => x.title))));
  await p.keyboard.press('Control+a'); await p.keyboard.type('Scanned invoice'); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
  await p.click('#b-more'); await p.click('#more-menu [data-act="hf"]'); await p.waitForTimeout(500);
  await p.fill('#hf-fc', 'QC copy'); await p.click('#hf-ok'); await p.waitForTimeout(800);

  console.log('== save 1');
  const out1 = C + 'chain_out1.pdf';
  await saveDownload(p, out1);
  check(!(await p.evaluate(() => QuickPDF.S.dirty)), 'not marked unsaved after saving');
  let v = verify(out1);
  check(v.encrypted, 'saved file still password-protected');
  check(v.qpdf_problems.length === 0, 'qpdf finds no structural problems', v.qpdf_problems.join('; '));
  check(v.pages === nPages, 'page count', String(v.pages));
  check(/LADING/.test(v.text[0]), 'OCR text is in the saved file (page 1, pypdf)', v.text[0].slice(0, 60));
  check(/QC CHECKED/.test(v.text[1]), 'text box saved on page 2');
  check(v.text.every((t, i) => (t.match(/Page \d+ of \d+/g) || []).join() === `Page ${i + 1} of ${v.pages}` && t.includes('QC copy')), 'footer: one right page number + text on every page', v.text.map((t) => (t.match(/Page \d+ of \d+/) || ['-'])[0]).join(','));
  check(v.annots.some((a) => a.sub === '/Text' && a.page === 1 && /Rate looks wrong/.test(a.contents)), 'comment is a real PDF comment on page 2');
  const fnames = Object.keys(v.fields);
  check(fnames.length === 2, 'two form fields in the saved file', fnames.join(', '));
  check(v.annots.filter((a) => a.sub === '/Widget' && a.page === 1).length === 2, 'fields sit on page 2 (where the agreement went)');
  check(v.outline.some((o) => o.title === 'Scanned invoice' && o.page === 0), 'bookmark points at page 1', JSON.stringify(v.outline));
  const errs1 = p.errs.slice(); await p.close();

  console.log('== Round 2: reopen, fill, shrink, save again');
  p = await newPage();
  await openLocked(p, out1);
  check(await p.evaluate(() => QuickPDF.S.pages.length) === nPages, 'reopened with the password');
  check(!/^0|No/.test(await findCount(p, 'Invoice')), 'OCR text still searchable after reopening');
  const bmRows = await p.$$eval('#bm-tree .bm-row', (r) => r.map((x) => x.textContent));
  check(bmRows.some((t) => t.includes('Scanned invoice')), 'bookmark shows in the panel');
  // fill the text field and tick the box
  await p.evaluate(() => QuickPDF.goToPage(1)); await p.waitForTimeout(700);
  console.log('   fields in page:', JSON.stringify(await p.$$eval('.qp-field', (e) => e.map((x) => x.tagName + '.' + x.className + '@' + x.closest('.page')?.dataset.index + ' ' + (x.type || '')))));
  const fieldEls = p.locator('.page[data-index="1"] .qp-field');
  check(await fieldEls.count() >= 2, 'fields are fillable on page 2', String(await fieldEls.count()));
  const txt = p.locator('.page[data-index="1"] input.qp-field[type=text], .page[data-index="1"] .qp-field input[type=text]').first();
  await txt.click(); await p.keyboard.type('Approved by QC'); await p.keyboard.press('Tab');
  const box = p.locator('.page[data-index="1"] .qp-field.f-checkbox').first();
  if (await box.count()) await box.click();
  await p.mouse.click(5, 450); await p.waitForTimeout(300);
  await p.click('#b-more'); await p.click('#more-menu [data-act="shrink"]'); await p.waitForTimeout(400);
  await p.click('#sh-ok'); await p.waitForFunction(() => !document.querySelector('#dlg-shrink').open, null, { timeout: 90000 }); await p.waitForTimeout(800);
  const out2 = C + 'chain_out2.pdf';
  await saveDownload(p, out2);
  v = verify(out2);
  check(v.encrypted && v.qpdf_problems.length === 0, 'second save: protected, no problems', v.qpdf_problems.join('; '));
  check(v.pages === nPages, 'second save: page count');
  check(Object.values(v.fields).includes('Approved by QC'), 'typed field value saved', JSON.stringify(v.fields));
  check(Object.values(v.fields).some((x) => /\/(Yes|On|1)/.test(x)), 'tick saved', JSON.stringify(v.fields));
  check(/LADING/.test(v.text[0]) && /QC CHECKED/.test(v.text[1]), 'OCR text and markup survived the second save and shrink');
  check(v.text.every((t, i) => (t.match(/Page \d+ of \d+/g) || []).join() === `Page ${i + 1} of ${v.pages}` && (t.match(/QC copy/g) || []).length === 1), 'footer not doubled or lost', v.text.map((t) => (t.match(/Page \d+ of \d+/g) || []).length).join(','));
  check(v.annots.filter((a) => a.sub === '/Text').length === 1, 'exactly one comment (not duplicated)');
  check(v.outline.filter((o) => o.title === 'Scanned invoice').length === 1, 'exactly one bookmark (not duplicated)');
  console.log('sizes:', fs.statSync(SP + 'chain_src.pdf').size, fs.statSync(out1).size, fs.statSync(out2).size);
  const errs = [...errs1, ...p.errs].filter((e) => !/willReadFrequently/.test(e));
  check(errs.length === 0, 'no script errors', errs.join(' | ').slice(0, 300));
  console.log('dialogs:', JSON.stringify(p.dialogs));
  console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join('; ')}` : '\nALL PASSED');
  await b.close();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
