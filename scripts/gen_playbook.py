#!/usr/bin/env python3
"""Bake the markdown playbook into a plain JS global so the extension works offline."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "uploads" / "snapp-pay-commercial-query-playbook.md"
OUT = ROOT / "extension" / "src" / "data" / "playbook-data.js"

text = SRC.read_text(encoding="utf-8")
header = (
    "/* Auto-generated from snapp-pay-commercial-query-playbook.md — do not edit by hand. */\n"
    "/* Regenerate with: python3 scripts/gen_playbook.py */\n"
)
body = "(function (global) {\n  global.QC_PLAYBOOK = " + json.dumps(text, ensure_ascii=False) + ";\n"
body += "})(typeof window !== 'undefined' ? window : globalThis);\n"
OUT.write_text(header + body, encoding="utf-8")
print(f"wrote {OUT.relative_to(ROOT)} ({len(text)} chars)")
