# Workflow tests

Longer tests that use QuickPDF the way a person does, several features on one file, and then check the saved
files with independent tools (qpdf through pikepdf, pypdf, pdftotext, pdffonts) rather than with QuickPDF itself.

| Test | What it does |
|---|---|
| `chain.js` | Password-protected file with a scan → OCR → text box → comment → form fields → insert and reorder pages → bookmark → header & footer → save → check → reopen → fill the fields → shrink → save → check again |
| `chain_forms.js` | Build a form with calculated totals → fill → save → check → reopen and change a value → move the form page, add a bookmark and comment → save → check the maths still works in a third opening |
| `chain_edit.js` | Edit existing words → redact a number → save (old words must be gone, not just covered) → save redacted copy → export and copy text (edits in, redacted words out, reading order kept) → export a picture |
| `hostile.js` | Twelve hostile or broken PDFs (endless loops, memory bomb, pop-up and print floods, attempts to send data out, damaged files). None may freeze QuickPDF, harm another window, reach the network or open windows |
| `interrupt.js` | Disk full and locked file while saving, disk full while exporting, the window closing mid-save and mid-shrink. Nothing lost or half-written; plain messages |
| `heavy.js` | Six A1 drawing sheets with 40,000 lines each: open, page through, zoom, 300 markups, find, save (timings) |

## Running

```bash
pip install pikepdf pypdf reportlab pillow
python3 tests/workflows/make_fixtures.py
python3 tests/workflows/make_hostile.py
python3 build.py
python3 -m http.server 8125 --bind 127.0.0.1 --directory site &
node tests/workflows/chain.js
```

`QP_URL` sets the address (default `http://127.0.0.1:8125`), `QP_FIXTURES` the test files folder (default
`fixtures/`) and `QP_OUT` where saved files go (default `out/`). Each test ends with `ALL PASSED` or a list of
what failed (`heavy.js` prints timings).
