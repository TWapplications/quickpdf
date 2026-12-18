"""Saved-output check, comparison half. For every page, the markups are measured twice:
  on screen  = QuickPDF's page with its markups minus the same page without them (both drawn by pdf.js)
  in the file = the saved PDF minus the original PDF, both drawn by MuPDF (a different PDF engine)
and each markup's area is compared: where it is (drift in points) and how much of each shape lies on the other.
The header & footer bands are compared the same way. Saving again must change nothing (gen1 = gen3).

Usage: python compare.py OUT_DIR      (after make_pdfs.py and run.js)   exit code 1 = something to look at
"""
import sys, json, pathlib
import numpy as np, pymupdf
from PIL import Image

DIFF = 48             # a pixel belongs to the markups when a colour channel differs by more than this
DRIFT_PT = 1.0        # a markup may sit at most this far (points) from where it was shown
COVER = 0.85          # share of each shape that must lie on the other (allowing 1 pt for edge smoothing)
TEXT_COVER = 0.6      # typed text: the browser's Arial and the PDF's Helvetica differ a little, letter by letter
TEXT_KINDS = {'text', 'bubble', 'stamp', 'marker', 'edittext', 'header', 'footer'}


def render(pdf, i, scale, size):
    pix = pymupdf.open(pdf)[i].get_pixmap(matrix=pymupdf.Matrix(scale, scale), annots=True, alpha=False)
    im = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
    if abs(im.width - size[0]) > 3 or abs(im.height - size[1]) > 3:
        raise ValueError(f'page size differs: file {im.size}, screen {size}')
    return np.asarray(im.resize(size, Image.BILINEAR), dtype=np.int16)


def register(S, F, r=4):
    g, h = S.mean(axis=2), F.mean(axis=2)
    best = min(((np.abs(np.roll(h, (dy, dx), (0, 1)) - g)[20:-20, 20:-20].mean(), dx, dy)
                for dx in range(-r, r + 1) for dy in range(-r, r + 1)))
    return best[1], best[2]


def mask(a, b):
    return np.abs(a - b).max(axis=2) > DIFF


def dilate(m, r):
    out = m.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            out |= np.roll(np.roll(m, dy, 0), dx, 1)
    return out


def measure(ms, mf, px):
    """drift (pt), share of the screen shape on the file's, share of the file shape on the screen's, sizes"""
    ns, nf = int(ms.sum()), int(mf.sum())
    if not ns or not nf:
        return None, 0.0, 0.0, ns, nf
    # drift: the shift that lines the file's shape up best with the screen's (robust for text and for
    # shapes in several pieces, where an average position would swing with the fonts' ink)
    lim = int(3 * px) + 1
    fits = [((ms & np.roll(mf, (dy, dx), (0, 1))).sum(), dx, dy) for dx in range(-lim, lim + 1) for dy in range(-lim, lim + 1)]
    top = max(f[0] for f in fits)
    # of the shifts that fit (almost) as well as the best, the smallest: a thin line can slide along itself
    best = min((f for f in fits if f[0] >= 0.98 * top), key=lambda f: np.hypot(f[1], f[2]))
    drift = float(np.hypot(best[1], best[2])) / px
    r = max(1, round(px))                                   # 1 pt
    return drift, float((ms & dilate(mf, r)).sum() / ns), float((mf & dilate(ms, r)).sum() / nf), ns, nf


def main(out):
    out = pathlib.Path(out)
    run = json.loads((out / 'run.json').read_text())
    pages, dpr = run['pages'], run['dpr']
    fails, rows = list(run['problems']), []
    for i, pg in enumerate(pages):
        s1 = Image.open(out / f'screen_{i + 1}.png').convert('RGB')
        s0 = Image.open(out / f'screen_{i + 1}_bare.png').convert('RGB')
        px = s1.width / pg['w']                             # image px per point
        S1, S0 = np.asarray(s1, dtype=np.int16), np.asarray(s0, dtype=np.int16)
        try:
            F1, F0 = render(out / 'gen1.pdf', i, px, s1.size), render(out / 'awkward.pdf', i, px, s1.size)
        except ValueError as e:
            fails.append(f'page {i + 1} ({pg["name"]}): {e}'); continue
        # the two engines can place the whole page a pixel or two apart: line the bare pages up first
        dx, dy = register(S0, F0)
        F1, F0 = np.roll(F1, (dy, dx), (0, 1)), np.roll(F0, (dy, dx), (0, 1))
        ms, mf = mask(S1, S0), mask(F1, F0)
        regions = [('edittext' if it.get('cover') else it['kind'], it['x'], it['y'], it['w'], it['h']) for it in run['placed'] if it['page'] == i]
        ink_s, ink_f = S1.min(axis=2) < 140, F1.min(axis=2) < 140     # dark pixels: text as printed
        m = 36                                              # header & footer: the bands at the top and bottom edge
        regions += [('header', 0, 0, pg['w'], m + 26), ('footer', 0, pg['h'] - m - 26, pg['w'], m + 26)]
        covered = np.zeros_like(ms)
        for kind, x, y, w, h in regions:
            pad = 12                                        # stroke widths, arrow heads and cloud bumps reach past the box
            x0, y0 = max(0, int((x - pad) * px)), max(0, int((y - pad) * px))
            x1, y1 = min(ms.shape[1], int((x + w + pad) * px) + 1), min(ms.shape[0], int((y + h + pad) * px) + 1)
            covered[y0:y1, x0:x1] = True
            if kind == 'edittext':     # the new words cover the old ones: compare the ink (letters kept in place leave no difference)
                drift, cs, cf, ns, nf = measure(ink_s[y0:y1, x0:x1], ink_f[y0:y1, x0:x1], px)
            else:
                drift, cs, cf, ns, nf = measure(ms[y0:y1, x0:x1], mf[y0:y1, x0:x1], px)
            need = TEXT_COVER if kind in TEXT_KINDS else COVER
            ok = drift is not None and drift <= DRIFT_PT and cs >= need and cf >= need
            if kind == 'whiteout' and not ns and not nf:
                ok = True                                   # nothing under it to cover: both blank
            rows.append({'page': i + 1, 'name': pg['name'], 'kind': kind, 'drift_pt': None if drift is None else round(drift, 2),
                         'screen_on_file': round(cs, 3), 'file_on_screen': round(cf, 3), 'px_screen': ns, 'px_file': nf, 'ok': ok})
            if not ok:
                fails.append(f'page {i + 1} ({pg["name"]}) {kind}: drift {drift if drift is None else round(drift, 2)} pt, '
                             f'shape overlap {cs:.2f} / {cf:.2f}, pixels {ns} on screen / {nf} in the file')
        # anything in the file that was never on screen (or the other way round), outside the markups' areas
        r = max(1, round(px))
        stray_f, stray_s = int((mf & ~dilate(ms, r) & ~covered).sum()), int((ms & ~dilate(mf, r) & ~covered).sum())
        if max(stray_f, stray_s) > px * px * 4:
            fails.append(f'page {i + 1} ({pg["name"]}): {stray_f} px in the file and {stray_s} px on screen outside every markup')
        over = np.zeros((*ms.shape, 3), np.uint8) + 255
        over[ms] = (230, 60, 60); over[mf] = (60, 90, 230); over[ms & mf] = (40, 40, 40)
        Image.fromarray(over).save(out / f'overlay_{i + 1}.png')    # red: screen only, blue: file only, dark: both
    # saving again changes nothing
    for i, pg in enumerate(pages):
        a = pymupdf.open(out / 'gen1.pdf')[i].get_pixmap(dpi=72).samples
        b = pymupdf.open(out / 'gen3.pdf')[i].get_pixmap(dpi=72).samples
        if a != b:
            d = np.abs(np.frombuffer(a, np.uint8).astype(int) - np.frombuffer(b, np.uint8).astype(int))
            if d.max() > 8:
                fails.append(f'page {i + 1} ({pg["name"]}): saving again changed how it looks (max difference {d.max()})')
    sizes = run['sizes']
    if sizes[2] > sizes[1] + 256:      # from the second save on, saving again shouldn't add anything
        fails.append(f'the file grows each time it is saved: {sizes}')
    worst = max((r for r in rows if r['drift_pt'] is not None), key=lambda r: r['drift_pt'])
    lines = [f'# Saved-output check', '', f'{len(rows)} markups and header/footer bands on {len(pages)} pages.',
             f'Largest drift: {worst["drift_pt"]} pt ({worst["kind"]}, page {worst["page"]} {worst["name"]}). '
             f'File sizes over three saves: {sizes}.', '']
    lines += ['## Problems', ''] + ([f'- {f}' for f in fails] or ['None.']) + ['']
    lines += ['## Every markup', '', '| page | kind | drift pt | screen on file | file on screen | ok |', '|---|---|---|---|---|---|']
    lines += [f'| {r["page"]} {r["name"]} | {r["kind"]} | {r["drift_pt"]} | {r["screen_on_file"]} | {r["file_on_screen"]} | {"yes" if r["ok"] else "NO"} |' for r in rows]
    (out / 'report.md').write_text('\n'.join(lines))
    (out / 'report.json').write_text(json.dumps({'fails': fails, 'rows': rows}, indent=1))
    print(f'{len(rows)} areas compared on {len(pages)} pages; largest drift {worst["drift_pt"]} pt; {len(fails)} problem(s)')
    for f in fails:
        print('  - ' + f)
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else 'out'))
