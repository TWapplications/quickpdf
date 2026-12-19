"""Builds pdFU: the app plus pdf.js, pdf-lib, fonts, character maps and decoders, all embedded
(gzip + base64) so the page never fetches anything else.

  dist/pdFU.html   single file you can double-click
  site/                the installable app for the web address (index.html, manifest, offline worker, icons)

Run ./get_libs.sh once first. The version is VERSION, or the QUICKPDF_VERSION environment variable."""
import base64
import gzip
import io
import os
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).parent
LIBS = Path(sys.argv[1]) if len(sys.argv) > 1 else HERE / "libs"
RELEASE = (HERE / "VERSION").read_text().strip()          # what people see, e.g. 1.0
VERSION = os.environ.get("QUICKPDF_VERSION") or RELEASE     # full number, e.g. 1.0.7, used for updates
BUILD = VERSION[len(RELEASE) + 1:] if VERSION.startswith(RELEASE + ".") else ""
PDFJS = LIBS / "pdfjs" / "package"
PDFLIB = LIBS / "pdflib" / "package"


def pack(data: bytes) -> str:
    return base64.b64encode(gzip.compress(data, 9, mtime=0)).decode()


def classic_worker(src: str) -> bytes:
    """Chromium won't start module workers on file:// pages, so turn pdf.js's worker into a classic script.
    Its only module syntax is the final export line and import.meta.url (used just to compute a base URL)."""
    tail = "export{WorkerMessageHandler};"
    assert src.rstrip().endswith(tail), "pdf.js worker layout changed"
    src = src.rstrip()[: -len(tail)]
    assert src.count("import.meta.url") == 2
    src = src.replace("import.meta.url", "self.location.href")
    assert "import.meta" not in src and "export{" not in src
    return src.encode()


def sandbox_module():
    """pdf.js's form-script sandbox and its QuickJS engine as one module: the engine is handed its .wasm
    (embedded) instead of fetching it, so the page still loads nothing from anywhere."""
    qjs = (PDFJS / "wasm" / "quickjs-eval.js").read_text()
    assert qjs.count("export default QuickJS;") == 1
    qjs = qjs.replace("export default QuickJS;", "")
    sb = (PDFJS / "build" / "pdf.sandbox.min.mjs").read_text()
    old = "const{default:e}=await(import(\n/*webpackIgnore: true*/\n/*@vite-ignore*/\n`${t}quickjs-eval.js`)),r=await e();"
    assert sb.count(old) == 1, "pdf.sandbox.min.mjs changed: update sandbox_module()"
    sb = sb.replace(old, "const e=QuickJS,r=await e({wasmBinary:globalThis.__quickpdfQuickJSWasm,locateFile:()=>\"quickpdf-embedded:quickjs.wasm\"});")
    return (qjs + "\n" + sb).encode()


def sandbox_worker():
    """The same sandbox as a module worker, with pdFU's glue (src/sandbox-worker.js): a form script that never
    finishes then can't freeze the page, which ends the worker."""
    return sandbox_module() + (HERE / "src" / "sandbox-worker.js").read_bytes()


resources = {
    "sandbox-worker.mjs": sandbox_worker(),
    "quickjs.wasm": (PDFJS / "wasm" / "quickjs-eval.wasm").read_bytes(),
    "pdf.mjs": (PDFJS / "build" / "pdf.min.mjs").read_bytes(),
    "pdf.worker.js": classic_worker((PDFJS / "build" / "pdf.worker.min.mjs").read_text()),
    "pdf-lib.js": (PDFLIB / "dist" / "pdf-lib.min.js").read_bytes(),
    "fontkit.js": (LIBS / "fontkit" / "package" / "dist" / "fontkit.umd.min.js").read_bytes(),
    "qpdf.js": (LIBS / "qpdf" / "package" / "dist" / "qpdf.js").read_bytes(),
    "qpdf.wasm": (LIBS / "qpdf" / "package" / "dist" / "qpdf.wasm").read_bytes(),
    "ocr-worker.js": ((LIBS / "tesseract" / "package" / "tesseract-core-simd-lstm.js").read_text() + "\n" +
                      (HERE / "src" / "ocr-worker.js").read_text()).encode(),
    "ocr.wasm": (LIBS / "tesseract" / "package" / "tesseract-core-simd-lstm.wasm").read_bytes(),
    "eng.traineddata": gzip.decompress((LIBS / "tessdata" / "package" / "4.0.0_best_int" / "eng.traineddata.gz").read_bytes()),
}
for f in sorted((PDFJS / "standard_fonts").iterdir()):
    if f.suffix.lower() in (".pfb", ".ttf"):
        resources["fonts/" + f.name] = f.read_bytes()
SIG_FONTS = ("great-vibes", "dancing-script", "allura", "mr-dafoe")
for f in SIG_FONTS:
    resources[f"sigfont/{f}.woff2"] = (LIBS / "fonts" / f / "package" / "files" / f"{f}-latin-400-normal.woff2").read_bytes()
resources["stampfont/oswald-700.woff"] = (LIBS / "fonts" / "oswald" / "package" / "files" / "oswald-latin-700-normal.woff").read_bytes()   # the narrow stamp font
for name in ("openjpeg.wasm", "jbig2.wasm", "qcms_bg.wasm"):
    resources["wasm/" + name] = (PDFJS / "wasm" / name).read_bytes()
for f in sorted((PDFJS / "cmaps").iterdir()):
    if f.suffix == ".bcmap":
        resources["cmaps/" + f.name] = f.read_bytes()

licences = []
for lic in [PDFJS / "LICENSE", PDFLIB / "LICENSE.md", PDFJS / "standard_fonts" / "LICENSE_FOXIT",
            PDFJS / "standard_fonts" / "LICENSE_LIBERATION"] + sorted((PDFJS / "wasm").glob("LICENSE_*")) + \
           [LIBS / "fonts" / f / "package" / "LICENSE" for f in SIG_FONTS + ("oswald",)]:
    licences.append(f"===== {lic.relative_to(LIBS)} =====\n{lic.read_text(errors='replace')}")

res_html = "\n".join(f'<script type="application/x-quickpdf" data-res="{k}">{pack(v)}</script>'
                     for k, v in resources.items())
licences.append("===== fontkit/package (@pdf-lib/fontkit 1.1.1) =====\nMIT License. A fork by the pdf-lib project of fontkit by Devon Govett, "
                "both published under the MIT License (see package.json in the npm package).")
licences.append("===== qpdf/package (@neslinesli93/qpdf-wasm 0.3.1) =====\n" + (LIBS / "qpdf" / "package" / "LICENSE").read_text() +
                "\nIt contains qpdf 12.2.0 (https://qpdf.sourceforge.io), copyright Jay Berkenbilt and contributors, under the "
                "Apache License 2.0 (https://www.apache.org/licenses/LICENSE-2.0), built with zlib (zlib License) and "
                "libjpeg-turbo (IJG and BSD-style licences).")
licences.append("===== tesseract/package (tesseract.js-core 7.0.0) =====\n" + (LIBS / "tesseract" / "package" / "LICENSE").read_text() +
                "\nIt contains Tesseract OCR (https://github.com/tesseract-ocr/tesseract) and Leptonica, under the Apache License 2.0 "
                "and the Leptonica licence (BSD-style). The English data (eng.traineddata, tessdata_best integer version) is from the "
                "Tesseract project, under the Apache License 2.0.")
lic_text = "\n\n".join(licences).replace("</", "<\\/")
res_html += f'\n<script type="text/plain" id="third-party-licences">\npdFU bundles the following open-source components.\n\n{lic_text}\n</script>'

icon_b64 = base64.b64encode((HERE / "src" / "icon.png").read_bytes()).decode()
logo_b64 = base64.b64encode((HERE / "src" / "icon-192.png").read_bytes()).decode()   # the start screen's logo: sharp on any screen
app_js = (HERE / "src" / "app.js").read_text()
assert "</script" not in app_js
template = (HERE / "src" / "template.html").read_text()
template = (template.replace("{{RESOURCES}}", res_html).replace("{{APP_JS}}", app_js)
            .replace("{{ICON_B64}}", icon_b64).replace("{{LOGO_B64}}", logo_b64).replace("{{VERSION}}", VERSION)
            .replace("{{RELEASE}}", RELEASE).replace("{{BUILD}}", f" (build {BUILD})" if BUILD else ""))

# 1) single file
out = HERE / "dist" / "pdFU.html"
out.parent.mkdir(exist_ok=True)
out.write_text(template.replace("{{PWA_HEAD}}", ""), encoding="utf-8")
print(f"wrote {out} ({out.stat().st_size / 1e6:.1f} MB, {len(resources)} embedded resources)")

# 2) installable app
site = HERE / "site"
shutil.rmtree(site, ignore_errors=True)
site.mkdir()
pwa_head = ('<link rel="manifest" href="manifest.webmanifest">\n'
            '<meta name="theme-color" content="#23272e">\n'
            '<link rel="apple-touch-icon" href="icon-192.png">')
(site / "index.html").write_text(template.replace("{{PWA_HEAD}}", pwa_head), encoding="utf-8")
(site / "sw.js").write_text((HERE / "src" / "web" / "sw.js").read_text().replace("{{VERSION}}", VERSION), encoding="utf-8")
shutil.copy(HERE / "src" / "web" / "manifest.webmanifest", site)
for name in ("icon-192.png", "icon-512.png", "icon-maskable-512.png"):
    shutil.copy(HERE / "src" / name, site)
(site / ".nojekyll").write_text("")
print(f"wrote {site}/ (version {VERSION})")
