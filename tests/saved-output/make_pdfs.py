"""Awkward test PDFs for the saved-output check: odd page sizes, pages turned inside the file,
page areas that don't start at 0,0, and cropped pages. Every page gets a faint grid (so Whiteout
has something to cover), a border round the visible area, and a line of real text for Edit text.

The page content is written by hand, in PDF coordinates, so the odd boxes are exactly as given.
Usage: python make_pdfs.py OUT_DIR
"""
import sys, json, pathlib, pymupdf

# name, MediaBox, CropBox (None = same), Rotate
PAGES = [
    ('letter', [0, 0, 612, 792], None, 0),
    ('a4', [0, 0, 595.28, 841.89], None, 0),
    ('tabloid', [0, 0, 792, 1224], None, 0),
    ('landscape', [0, 0, 792, 612], None, 0),
    ('rot90', [0, 0, 612, 792], None, 90),
    ('rot180', [0, 0, 612, 792], None, 180),
    ('rot270', [0, 0, 612, 792], None, 270),
    ('shifted', [100, 100, 712, 892], None, 0),
    ('cropped', [0, 0, 612, 792], [40, 50, 560, 740], 0),
    ('shift-crop-rot90', [-50, -80, 742, 532], [0, 0, 700, 500], 90),
]
EDIT_AT = (0.5, 0.125)          # where the line for Edit text sits, as a fraction of the page as shown (baseline)
EDIT_TEXT = 'EDIT ME 4471'


def view_to_pdf(box, rot, vx, vy):
    """A point on the page as shown (from its top-left, in points) -> PDF coordinates."""
    x0, y0, x1, y1 = box
    if rot == 90:
        return x0 + vy, y0 + vx
    if rot == 180:
        return x1 - vx, y0 + vy
    if rot == 270:
        return x1 - vy, y1 - vx
    return x0 + vx, y1 - vy


def page_ops(box, rot, label):
    x0, y0, x1, y1 = box
    ops = ['q 0.82 0.85 0.9 RG 0.4 w']
    step = 36
    x = x0 + step
    while x < x1:
        ops.append(f'{x:.2f} {y0:.2f} m {x:.2f} {y1:.2f} l S'); x += step
    y = y0 + step
    while y < y1:
        ops.append(f'{x0:.2f} {y:.2f} m {x1:.2f} {y:.2f} l S'); y += step
    ops.append(f'0.3 0.3 0.35 RG 1.2 w {x0 + 4:.2f} {y0 + 4:.2f} {x1 - x0 - 8:.2f} {y1 - y0 - 8:.2f} re S Q')
    shown_w = (y1 - y0) if rot in (90, 270) else (x1 - x0)
    shown_h = (x1 - x0) if rot in (90, 270) else (y1 - y0)
    import math
    a = math.radians(rot)                 # text turned against the page's own turn, so it reads upright on screen
    c, s = math.cos(a), math.sin(a)
    def text(vx, vy, size, t):
        px, py = view_to_pdf(box, rot, vx, vy)
        return f'BT /F1 {size} Tf {c:.4f} {s:.4f} {-s:.4f} {c:.4f} {px:.2f} {py:.2f} Tm ({t}) Tj ET'
    ops.append('0 0 0 rg ' + text(14, 22, 10, f'{label}  shown {shown_w:.0f}x{shown_h:.0f}'))
    ops.append(text(EDIT_AT[0] * shown_w - 40, EDIT_AT[1] * shown_h, 12, EDIT_TEXT))
    return '\n'.join(ops), shown_w, shown_h


def main(out):
    out = pathlib.Path(out); out.mkdir(parents=True, exist_ok=True)
    doc = pymupdf.open()
    info = []
    for name, media, crop, rot in PAGES:
        page = doc.new_page(width=200, height=200)
        x = page.xref
        doc.xref_set_key(x, 'MediaBox', '[%s]' % ' '.join(f'{v:g}' for v in media))
        if crop: doc.xref_set_key(x, 'CropBox', '[%s]' % ' '.join(f'{v:g}' for v in crop))
        if rot: doc.xref_set_key(x, 'Rotate', str(rot))
        doc.xref_set_key(x, 'Resources', '<< /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> >> >>')
        ops, w, h = page_ops(crop or media, rot, name)
        cx = doc.get_new_xref(); doc.update_object(cx, '<<>>'); doc.update_stream(cx, ops.encode())
        doc.xref_set_key(x, 'Contents', f'{cx} 0 R')
        info.append({'name': name, 'w': round(w, 2), 'h': round(h, 2), 'rot': rot})
    doc.set_metadata({'title': 'Saved-output test', 'author': 'QuickPDF tests'})
    doc.save(out / 'awkward.pdf', garbage=3)
    (out / 'pages.json').write_text(json.dumps({'pages': info, 'edit_at': EDIT_AT, 'edit_text': EDIT_TEXT}, indent=1))
    d = pymupdf.open(out / 'awkward.pdf')
    for i, p in enumerate(d):
        assert abs(p.rect.width - info[i]['w']) < 0.5 and abs(p.rect.height - info[i]['h']) < 0.5, (i, p.rect, info[i])
    print(f'wrote {out / "awkward.pdf"}: {len(info)} pages')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'out')
