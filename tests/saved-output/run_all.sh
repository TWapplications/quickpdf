#!/usr/bin/env bash
# Saved-output check, start to finish: makes the awkward test PDFs, runs the built QuickPDF (site/) in a
# browser on them, and compares the saved file with the screen. Run after build.py. Exit code 0 = all good.
# Usage: tests/saved-output/run_all.sh [OUT_DIR]
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
out="${1:-$here/out}"
port="${PORT:-8139}"
rm -rf "$out"; mkdir -p "$out"
python3 "$here/make_pdfs.py" "$out"
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$root/site" >/dev/null 2>&1 &
server=$!
trap 'kill $server 2>/dev/null || true' EXIT
for _ in $(seq 1 20); do curl -sf "http://127.0.0.1:$port/" >/dev/null && break; sleep 0.5; done
node "$here/run.js" "http://127.0.0.1:$port/" "$out"
python3 "$here/compare.py" "$out"
