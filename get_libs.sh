#!/usr/bin/env bash
# Downloads the two open-source libraries QuickPDF bundles into ./libs (not kept in git).
set -euo pipefail
cd "$(dirname "$0")"
rm -rf libs && mkdir -p libs/pdfjs libs/pdflib
(cd libs/pdfjs && npm pack pdfjs-dist@6.5.438 --silent && tar xzf pdfjs-dist-*.tgz)
(cd libs/pdflib && npm pack pdf-lib@1.17.1 --silent && tar xzf pdf-lib-*.tgz)
echo "libraries ready in libs/"
