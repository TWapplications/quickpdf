# Independent check of a saved PDF: qpdf (via pikepdf) structure check + pypdf contents. Prints JSON.
import sys, json, pikepdf
from pypdf import PdfReader
path, pw = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else '')
out = {}
with pikepdf.open(path, password=pw) as q:
    out['encrypted'] = q.is_encrypted
    out['qpdf_problems'] = [str(x) for x in q.check_pdf_syntax()]
    out['perms_print'] = bool(q.allow.print_highres) if q.is_encrypted else True
r = PdfReader(path)
if r.is_encrypted: r.decrypt(pw)
out['pages'] = len(r.pages)
out['text'] = [(p.extract_text() or '').replace('\n', ' ')[:400] for p in r.pages]
ann = []
for i, p in enumerate(r.pages):
    for a in (p.get('/Annots') or []):
        a = a.get_object(); st = a.get('/Subtype')
        ann.append({'page': i, 'sub': str(st), 'name': str(a.get('/T', '')), 'contents': str(a.get('/Contents', ''))[:80]})
out['annots'] = ann
out['fields'] = {k: str(v.get('/V', '')) for k, v in (r.get_fields() or {}).items()}
def walk(o, d=0, acc=None):
    acc = [] if acc is None else acc
    for x in o:
        if isinstance(x, list): walk(x, d + 1, acc)
        else: acc.append({'title': x.title, 'page': r.get_destination_page_number(x), 'depth': d})
    return acc
out['outline'] = walk(r.outline)
with pikepdf.open(path, password=pw) as q:
    af = q.Root.get('/AcroForm')
    out['co'] = [str(x.get('/T')) for x in af.get('/CO', [])] if af is not None else []
    pages = {pg.obj.objgen: i for i, pg in enumerate(q.pages)}
    out['field_info'] = {}
    for f in (af.get('/Fields', []) if af is not None else []):
        aa = f.get('/AA'); kids = f.get('/Kids')
        w = kids[0] if kids is not None and len(kids) else f
        P = w.get('/P')
        js = {}
        if aa is not None:
            for k in ('/C', '/F', '/K'):
                a = aa.get(k)
                if a is not None: js[k] = str(a.get('/JS'))[:120]
        out['field_info'][str(f.get('/T'))] = {'page_P': pages.get(P.objgen) if P is not None else None, 'js': js}
print(json.dumps(out))
