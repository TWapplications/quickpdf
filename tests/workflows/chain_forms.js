// Workflow B: build a form with calculations -> fill -> save -> independent check -> reopen and change a value
// (totals recalculate) -> move the form page, add a bookmark and comment -> save -> check the maths still works
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const SP = process.env.QP_FIXTURES || __dirname + '/fixtures/', C = process.env.QP_OUT || __dirname + '/out/';
const verify = (f) => JSON.parse(execFileSync('python3', [__dirname + '/verify.py', f, '']).toString());
const fails = [];
const check = (ok, what, detail = '') => { console.log((ok ? '  ok   ' : '  FAIL ') + what + (detail ? '  [' + detail + ']' : '')); if (!ok) fails.push(what); };

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, acceptDownloads: true });
  await ctx.addInitScript(() => { delete window.showOpenFilePicker; delete window.showSaveFilePicker; delete window.showDirectoryPicker; });
  const allErrs = [];
  const newPage = async (f) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => allErrs.push(String(e.stack || e)));
    p.on('console', (m) => { if (m.type() === 'error') allErrs.push('console: ' + m.text()); });
    p.on('dialog', (d) => { allErrs.push('dialog: ' + d.message().slice(0, 100)); d.accept(); });
    await p.goto((process.env.QP_URL || 'http://127.0.0.1:8125') + '/'); await p.waitForFunction(() => window.QuickPDF);
    await p.setInputFiles('#file-input', f); await p.waitForTimeout(1800);
    await p.evaluate(() => QuickPDF.setZoom(1)); await p.waitForTimeout(300);
    return p;
  };
  const saveDownload = async (p, to) => { const dl = p.waitForEvent('download', { timeout: 60000 }); await p.click('#b-saveas'); await (await dl).saveAs(to); await p.waitForTimeout(800); };
  const fieldEl = (p, name) => p.locator(`.qp-field[title="${name}"], .qp-field[data-name="${name}"]`).first();
  const shown = (p, name) => p.evaluate((n) => { const S = QuickPDF.S, w = S.allFields?.get(n)?.[0]; if (!w) return null;
    const st = S.pdf.annotationStorage.getRawValue ? S.pdf.annotationStorage.getRawValue(w.id) : null;
    return String(w.id in S.formVals ? S.formVals[w.id] : st?.value ?? w.value ?? ''); }, name);
  const typeInto = async (p, name, v) => {
    const pi = await p.evaluate((n) => [...QuickPDF.S.fieldById.values()].find((x) => x.name === n)?.page, name);
    await p.evaluate((i) => QuickPDF.goToPage(i), pi); await p.waitForTimeout(600);
    const el = await p.evaluateHandle((n) => [...QuickPDF.S.fieldById.values()].find((x) => x.name === n).el, name);
    await el.asElement().click(); await p.keyboard.press('Control+a'); await p.keyboard.type(v); await p.keyboard.press('Tab'); await p.waitForTimeout(500);
  };

  console.log('== build the form');
  let p = await newPage(SP + 'forms_src.pdf');
  await p.click('#b-form'); await p.waitForTimeout(800);
  const geo = async () => ({ z: await p.evaluate(() => QuickPDF.S.zoom), box: await p.$eval('.page[data-index="0"]', (e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y }; }) });
  const add = async (x, y, name) => {
    const { z, box } = await geo();
    await p.click('#form-bar [data-ft=text]'); await p.mouse.click(box.x + x * z, box.y + y * z); await p.waitForTimeout(250);
    await p.keyboard.press('Escape');
    await p.fill('#form-panel [data-p=name]', name); await p.press('#form-panel [data-p=name]', 'Enter'); await p.waitForTimeout(100);
  };
  const formula = async (expr) => { await p.selectOption('#form-panel [data-p=calcOp]', 'F'); await p.fill('#form-panel [data-p=calcExpr]', expr); await p.click('#form-panel h3'); await p.waitForTimeout(100); };
  await add(72, 300, 'Qty'); await add(260, 300, 'Price');
  await p.selectOption('#form-panel [data-p=numOn]', '1'); await p.selectOption('#form-panel [data-p=numCur]', '$');
  await add(440, 300, 'Amount'); await formula('Qty * Price');
  await add(440, 340, 'Tax'); await formula('Amount * 0.05');
  await add(440, 380, 'Total'); await formula('Amount + Tax');
  await p.selectOption('#form-panel [data-p=numOn]', '1'); await p.selectOption('#form-panel [data-p=numCur]', '$');
  console.log('   fields:', JSON.stringify(await p.evaluate(() => QuickPDF.S.items.filter((i) => i.kind === 'field').map((i) => [i.name, i.calc, i.num]))));
  await p.click('#fb-done'); await p.waitForTimeout(2500);
  console.log('   status:', await p.textContent('#status'), '| open dialogs', await p.$$eval('dialog[open]', (d) => d.map((x) => x.id + ': ' + x.textContent.slice(0, 200))));
  await p.screenshot({ path: C + 'forms_done.png' });
  check(!(await p.evaluate(() => QuickPDF.FORM.on)), 'form written');

  console.log('== fill');
  await typeInto(p, 'Qty', '3'); await typeInto(p, 'Price', '12.50');
  const t1 = { a: await shown(p, 'Amount'), t: await shown(p, 'Tax'), tot: await shown(p, 'Total') };
  check(/37\.5/.test(t1.a) && /1\.875|1\.88/.test(t1.t) && /39\.38|39\.375/.test(t1.tot), 'totals calculate while typing', JSON.stringify(t1));
  const out1 = C + 'forms_out1.pdf';
  await saveDownload(p, out1);
  let v = verify(out1);
  check(v.qpdf_problems.length === 0, 'qpdf: no problems', v.qpdf_problems.join('; '));
  check(v.fields.Qty === '3' && /12\.5/.test(v.fields.Price), 'typed values saved', JSON.stringify(v.fields));
  check(/37\.5/.test(v.fields.Amount) && /39\.3/.test(v.fields.Total), 'calculated values saved (other apps see them before recalculating)', JSON.stringify(v.fields));
  check(['Amount', 'Tax', 'Total'].every((n) => v.co.includes(n)) && v.co.indexOf('Amount') < v.co.indexOf('Tax') && v.co.indexOf('Tax') < v.co.indexOf('Total'),
        'calculation order (/CO) right for Acrobat', v.co.join(','));
  check(['Amount', 'Tax', 'Total'].every((n) => v.field_info[n]?.js['/C']), 'each total carries a calculate script', JSON.stringify(Object.fromEntries(Object.entries(v.field_info).map(([k, x]) => [k, Object.keys(x.js)]))));
  await p.close();

  console.log('== reopen, change, reorganise');
  p = await newPage(out1);
  check(/37\.5/.test(await shown(p, 'Amount')), 'values back after reopening', await shown(p, 'Amount'));
  await typeInto(p, 'Qty', '4');
  check(/50/.test(await shown(p, 'Amount')) && /52\.5/.test(await shown(p, 'Total')), 'changing Qty after reopening recalculates', `${await shown(p, 'Amount')} / ${await shown(p, 'Total')}`);
  // move the form page to position 3
  await p.click('#b-pages'); await p.waitForTimeout(1000);
  const cards = p.locator('#org-grid .org-card');
  await cards.nth(0).click();
  const s = await cards.nth(0).boundingBox(), t = await cards.nth(2).boundingBox();
  await p.mouse.move(s.x + s.width / 2, s.y + s.height / 2); await p.mouse.down();
  await p.mouse.move(s.x + s.width / 2 + 30, s.y + 40, { steps: 5 }); await p.mouse.move(t.x + t.width - 5, t.y + t.height / 2, { steps: 10 }); await p.mouse.up();
  await p.waitForTimeout(400); await p.click('#org-done'); await p.waitForTimeout(2500);
  const fpage = await p.evaluate(() => [...QuickPDF.S.fieldById.values()].find((x) => x.name === 'Qty')?.page);
  check(fpage === 2, 'form moved to page 3 in the app', String(fpage));
  check(/50/.test(await shown(p, 'Amount') || ''), 'values kept through the page move', await shown(p, 'Amount'));
  await typeInto(p, 'Price', '10');
  check(/40/.test(await shown(p, 'Amount') || '') && /42/.test(await shown(p, 'Total') || ''), 'maths still works after the page move', `${await shown(p, 'Amount')} / ${await shown(p, 'Total')}`);
  await p.evaluate(() => QuickPDF.goToPage(2)); await p.waitForTimeout(400);
  await p.keyboard.press('Control+b'); await p.waitForTimeout(300); await p.keyboard.press('Control+a'); await p.keyboard.type('Invoice form'); await p.keyboard.press('Enter');
  const bx = await p.locator('.page[data-index="2"]').boundingBox();
  await p.keyboard.press('o'); await p.mouse.click(bx.x + bx.width * 0.85, bx.y + 60); await p.waitForTimeout(300);
  await p.fill('#np-text', 'Price agreed by phone'); await p.keyboard.press('Escape'); await p.keyboard.press('v');
  const out2 = C + 'forms_out2.pdf';
  await saveDownload(p, out2);
  v = verify(out2);
  check(v.qpdf_problems.length === 0, 'second save: qpdf no problems', v.qpdf_problems.join('; '));
  check(['Qty', 'Price', 'Amount', 'Tax', 'Total'].every((n) => v.field_info[n]?.page_P === 2), 'every field knows it is on page 3', JSON.stringify(Object.fromEntries(Object.entries(v.field_info).map(([k, x]) => [k, x.page_P]))));
  check(v.annots.filter((a) => a.sub === '/Widget').every((a) => a.page === 2), 'widgets listed on page 3');
  check(v.fields.Qty === '4' && /10/.test(v.fields.Price) && /40/.test(v.fields.Amount) && /42/.test(v.fields.Total), 'final values saved', JSON.stringify(v.fields));
  check(['Amount', 'Tax', 'Total'].every((n) => v.co.includes(n)) && Object.values(v.field_info).filter((x) => x.js['/C']).length === 3, 'calculations survive the page move', v.co.join(',') + ' ' + JSON.stringify(v.field_info));
  check(v.outline.some((o) => o.title === 'Invoice form' && o.page === 2), 'bookmark on page 3', JSON.stringify(v.outline));
  check(v.annots.some((a) => a.sub === '/Text' && a.page === 2), 'comment on page 3');
  await p.close();
  console.log('== reopen once more: maths works');
  p = await newPage(out2);
  await typeInto(p, 'Qty', '2');
  check(/20/.test(await shown(p, 'Amount') || '') && /21/.test(await shown(p, 'Total') || ''), 'third open: still calculates', `${await shown(p, 'Amount')} / ${await shown(p, 'Total')}`);
  const errs = allErrs.filter((e) => !/willReadFrequently|Your name, shown as the author/.test(e));
  check(errs.length === 0, 'no script errors or pop-ups', errs.join(' | ').slice(0, 300));
  console.log(fails.length ? `\n${fails.length} FAILED: ${fails.join('; ')}` : '\nALL PASSED');
  await b.close();
})().catch((e) => { console.log('CRASH', e); process.exit(1); });
