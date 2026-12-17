"""Draws the app icon at 512 px (with 4x supersampling) and writes the sizes the app needs."""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "src"
S = 4 * 512
k = S / 64  # design grid is 64 x 64

def r(*v):
    return [round(x * k) for x in v]

img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
# page with folded corner
d.polygon(r(10, 4, 42, 4, 54, 16, 54, 60, 10, 60), fill=(255, 255, 255), outline=(70, 110, 190), width=round(2.2 * k))
d.polygon(r(42, 4, 42, 16, 54, 16), fill=(205, 218, 240), outline=(70, 110, 190), width=round(2.2 * k))
# text lines and a highlight
d.rounded_rectangle(r(17, 13, 36, 17), radius=k, fill=(70, 110, 190))
d.rounded_rectangle(r(16, 22, 47, 30), radius=k, fill=(255, 214, 64))
d.rounded_rectangle(r(18, 24.5, 45, 27.5), radius=k, fill=(70, 110, 190))
d.rounded_rectangle(r(17, 34, 47, 37), radius=k, fill=(150, 170, 210))
# red signature badge
d.rounded_rectangle(r(30, 42, 62, 60), radius=round(3 * k), fill=(226, 59, 59))
d.line(r(34, 54, 39, 47, 43, 53, 48, 46, 52, 52, 58, 48), fill=(255, 255, 255), width=round(2.6 * k), joint="curve")

big = img.resize((512, 512), Image.LANCZOS)
for size in (512, 192, 64):
    big.resize((size, size), Image.LANCZOS).save(OUT / f"icon-{size}.png" if size != 64 else OUT / "icon.png")
# maskable variant: same art on a white rounded field with safe-zone padding
m = Image.new("RGBA", (512, 512), (255, 255, 255, 255))
m.alpha_composite(big.resize((360, 360), Image.LANCZOS), (76, 76))
m.save(OUT / "icon-maskable-512.png")
print("icons written to", OUT)
