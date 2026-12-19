#!/usr/bin/env bash
# Downloads the open-source libraries pdFU bundles into ./libs (not kept in git).
set -euo pipefail
cd "$(dirname "$0")"
rm -rf libs && mkdir -p libs/pdfjs libs/pdflib libs/fonts libs/fontkit libs/qpdf libs/tesseract libs/tessdata
(cd libs/pdfjs && npm pack pdfjs-dist@6.5.438 --silent && tar xzf pdfjs-dist-*.tgz)
(cd libs/pdflib && npm pack pdf-lib@1.17.1 --silent && tar xzf pdf-lib-*.tgz)
# fontkit lets pdf-lib embed fonts from this computer (Edit text keeps the original font)
(cd libs/fontkit && npm pack @pdf-lib/fontkit@1.1.1 --silent && tar xzf pdf-lib-fontkit-*.tgz)
# qpdf (compiled to WebAssembly) opens and saves password-protected PDFs
(cd libs/qpdf && npm pack @neslinesli93/qpdf-wasm@0.3.1 --silent && tar xzf neslinesli93-qpdf-wasm-*.tgz)
# Tesseract (compiled to WebAssembly) and its English data: OCR, reading the words on scanned pages
(cd libs/tesseract && npm pack tesseract.js-core@7.0.0 --silent && tar xzf tesseract.js-core-*.tgz)
(cd libs/tessdata && npm pack @tesseract.js-data/eng@1.0.0 --silent && tar xzf tesseract.js-data-eng-*.tgz)
# handwriting fonts for typed signatures, and Oswald, the narrow stamp font (all SIL Open Font License)
for f in great-vibes dancing-script allura mr-dafoe oswald; do
  mkdir -p "libs/fonts/$f"
  (cd "libs/fonts/$f" && npm pack "@fontsource/$f@5.3.1" --silent && tar xzf fontsource-*.tgz)
done
echo "libraries ready in libs/"
