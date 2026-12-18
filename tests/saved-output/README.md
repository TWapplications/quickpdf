# Saved-output check

Checks that what QuickPDF shows is what it saves: every kind of markup lands in the saved PDF where it
was on screen, and saving again and again changes nothing.

1. `make_pdfs.py` writes awkward test PDFs: Letter, A4, 11×17, landscape, pages turned inside the file
   (90°, 180°, 270°), a page area that doesn't start at 0,0, a cropped page, and all three at once.
2. `run.js` opens them in the built app (`site/`) and, with the real tools and the mouse, puts one of every
   markup on every page (box, circle, line, arrow, cloud, pen, highlighter pen, highlight, whiteout, redact,
   typed text, speech bubble, check, cross, numbered marker, stamp, signature, comment, Edit text), plus a
   header & footer with a logo. It screenshots each page with and without the markups, then saves, reopens
   and saves again twice, checking every markup comes back where it was.
3. `compare.py` draws the saved file with MuPDF (a different PDF engine from the app's) and compares each
   markup with the screen: drift in points and how much of each shape lies on the other. It writes
   `report.md`, and `overlay_N.png` per page (red: only on screen, blue: only in the file, dark: both).

Run it after `python build.py`:

    tests/saved-output/run_all.sh            # results in tests/saved-output/out/

Needs Node with Playwright (and its Chromium), and Python with pymupdf, pillow and numpy. The publish
workflow runs it before every publish; if it fails, nothing is published and the report is kept with the run.
