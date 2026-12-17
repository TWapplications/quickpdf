#!/usr/bin/env bash
# Downloads the two open-source libraries QuickPDF bundles into ./libs (not kept in git).
set -euo pipefail
cd "$(dirname "$0")"
rm -rf libs && mkdir -p libs/pdfjs libs/pdflib libs/fonts
(cd libs/pdfjs && npm pack pdfjs-dist@6.5.438 --silent && tar xzf pdfjs-dist-*.tgz)
(cd libs/pdflib && npm pack pdf-lib@1.17.1 --silent && tar xzf pdf-lib-*.tgz)
# handwriting fonts for typed signatures (SIL Open Font License)
for f in great-vibes dancing-script allura mr-dafoe; do
  mkdir -p "libs/fonts/$f"
  (cd "libs/fonts/$f" && npm pack "@fontsource/$f@5.3.1" --silent && tar xzf fontsource-*.tgz)
done
echo "libraries ready in libs/"
