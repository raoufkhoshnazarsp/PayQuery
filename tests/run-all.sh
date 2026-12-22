#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
node tests/selftest.js
node tests/api.test.js
node tests/exec.test.js
node tests/structure.test.js
if [ -d /tmp/qc-jsdom/node_modules/jsdom ]; then
  QC_JSDOM=/tmp/qc-jsdom/node_modules/jsdom node tests/ui.test.js
else
  echo "SKIP ui.test.js — jsdom not installed (see README)"
fi
