# Makes the larger test files the workflow tests use (kept out of git): a scanned page, a big scan, the
# password-protected mixed file, the forms file and a heavy drawing. Usage: python3 make_fixtures.py [folder]
import io, os, sys, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter
from pypdf import PdfReader, PdfWriter
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import landscape, A1, letter
from reportlab.lib.utils import ImageReader
D = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fixtures')
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
random.seed(7)
os.makedirs(D, exist_ok=True)
def scan_page(lines, dpi=300):           # a page of text as a slightly grey, slightly noisy picture
    w, h = int(8.5 * dpi), int(11 * dpi)
    im = Image.new('L', (w, h), 246); d = ImageDraw.Draw(im); f = ImageFont.truetype(FONT, int(dpi * 0.16))
    y = int(dpi * 0.9)
    for t in lines: d.text((int(dpi * 0.9), y), t, fill=25, font=f); y += int(dpi * 0.33)
    return im.filter(ImageFilter.GaussianBlur(0.6))
def pdf_of(images, path):
    c = canvas.Canvas(path, pagesize=letter)
    for im in images:
        b = io.BytesIO(); im.save(b, 'PNG'); c.drawImage(ImageReader(io.BytesIO(b.getvalue())), 0, 0, *letter); c.showPage()
    c.save()
pdf_of([scan_page(['BILL OF LADING - Hi-Way Freight', 'Shipper: Acme Lumber Supply Ltd.', 'Consignee: Northern Builders Inc.',
                   'Pieces  Description        Weight', '2       Plywood sheets     125 lb', '3       Steel brackets     150 lb',
                   'Total weight 275 lb   Invoice #12345'])], os.path.join(D, 'scan.pdf'))
# a big scan for the interrupted-shrink test: noisy pages make big pictures
big = []
for k in range(6):
    im = scan_page([f'Big scanned page {k + 1}'] + [f'Line {i} of a long report' for i in range(20)])
    noise = Image.effect_noise(im.size, 40); big.append(Image.blend(im, noise, 0.15).convert('RGB'))
c = canvas.Canvas(os.path.join(D, 'big.pdf'), pagesize=letter)
for im in big:
    b = io.BytesIO(); im.save(b, 'PNG'); c.drawImage(ImageReader(io.BytesIO(b.getvalue())), 0, 0, *letter); c.showPage()
c.save()
w = PdfWriter()
for f, pages in (('v1.pdf', [0, 1]), ('scan.pdf', [0])):
    r = PdfReader(os.path.join(D, f))
    for i in pages: w.add_page(r.pages[i])
w.encrypt(user_password='chain1', owner_password='own3r', algorithm='AES-256')
w.write(os.path.join(D, 'chain_src.pdf'))
w = PdfWriter()
for f in ('inv.pdf', 'five.pdf'):
    for pg in PdfReader(os.path.join(D, f)).pages: w.add_page(pg)
w.write(os.path.join(D, 'forms_src.pdf'))
c = canvas.Canvas(os.path.join(D, 'heavy_drawing.pdf'), pagesize=landscape(A1)); W, H = landscape(A1)
for pg in range(6):
    c.setLineWidth(0.25)
    for i in range(40000):
        x, y = random.uniform(0, W), random.uniform(0, H); c.line(x, y, x + random.uniform(-40, 40), y + random.uniform(-40, 40))
    for i in range(1500):
        c.setFont('Helvetica', 6); c.drawString(random.uniform(0, W - 40), random.uniform(0, H), f'D-{pg}-{i} 1250mm')
    c.setFont('Helvetica-Bold', 30); c.drawString(60, 60, f'DRAWING SHEET {pg + 1} REV C'); c.showPage()
c.save()
print('made test files in', D)
