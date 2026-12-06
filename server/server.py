#!/usr/bin/env python3
"""Mozaffar docs service — serves the query playbook and approved patterns.

Endpoints (behind /mozaffar/ on nginx):
  GET    /api/health          -> {"status":"ok"}
  GET    /api/docs            -> {"version","updatedAt","playbook","patterns"}
  GET    /api/patterns        -> {"updatedAt","patterns"}
  POST   /api/patterns        -> upsert one pattern {id?, title, sql, ...}
  DELETE /api/patterns/<id>   -> remove one pattern

Auth: HTTP Basic against users.json (pbkdf2_sha256 hashes).
"""
import base64
import hashlib
import hmac
import json
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse

HERE = os.path.dirname(os.path.abspath(__file__))
# server.py lives in <root>/bin, data in <root>/data, users in <root>/users.json
BASE = os.environ.get("MOZAFFAR_BASE") or (
    os.path.dirname(HERE) if os.path.basename(HERE) == "bin" else HERE
)
DATA = os.path.join(BASE, "data")
PLAYBOOK = os.path.join(DATA, "playbook.md")
PATTERNS = os.path.join(DATA, "patterns.json")
USERS = os.path.join(BASE, "users.json")

MAX_BODY = 2 * 1024 * 1024
LOCK = threading.Lock()


def load_users():
    try:
        with open(USERS, encoding="utf-8") as handle:
            return json.load(handle)
    except (OSError, ValueError):
        return {}


def verify(user, password):
    record = load_users().get(user)
    if not record:
        return False
    try:
        iterations = int(record["iterations"])
        salt = bytes.fromhex(record["salt"])
        expected = bytes.fromhex(record["hash"])
    except (KeyError, ValueError):
        return False
    actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(actual, expected)


def read_patterns():
    try:
        with open(PATTERNS, encoding="utf-8") as handle:
            payload = json.load(handle)
    except (OSError, ValueError):
        return {"updatedAt": 0, "patterns": []}
    if not isinstance(payload, dict):
        return {"updatedAt": 0, "patterns": []}
    payload.setdefault("patterns", [])
    payload.setdefault("updatedAt", 0)
    return payload


def write_patterns(payload):
    payload["updatedAt"] = int(time.time() * 1000)
    tmp = PATTERNS + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
    os.replace(tmp, PATTERNS)


def read_playbook():
    try:
        with open(PLAYBOOK, encoding="utf-8") as handle:
            return handle.read()
    except OSError:
        return ""


def playbook_version():
    try:
        return time.strftime("%Y-%m-%d", time.localtime(os.path.getmtime(PLAYBOOK)))
    except OSError:
        return ""


def slug_id(prefix="p"):
    return "%s_%d%s" % (prefix, int(time.time() * 1000), os.urandom(3).hex())


class Handler(BaseHTTPRequestHandler):
    server_version = "MozaffarDocs/1.0"
    protocol_version = "HTTP/1.1"

    # ---------- helpers ----------
    def log_message(self, fmt, *args):
        pass

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Cache-Control", "no-store")

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.cors()
        self.end_headers()
        self.wfile.write(body)

    def authorized(self):
        header = self.headers.get("Authorization", "")
        if not header.lower().startswith("basic "):
            return False
        try:
            raw = base64.b64decode(header.split(None, 1)[1]).decode("utf-8")
            user, _, password = raw.partition(":")
        except Exception:
            return False
        return verify(user, password)

    def deny(self):
        body = json.dumps({"error": "unauthorized"}).encode("utf-8")
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="Mozaffar docs"')
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.cors()
        self.end_headers()
        self.wfile.write(body)

    def read_body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > MAX_BODY:
            return None
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            return None

    # ---------- verbs ----------
    def do_OPTIONS(self):
        self.send_response(204)
        self.cors()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        path = urlparse(self.path).path.rstrip("/") or "/"
        if path == "/api/health":
            self.send_json(200, {"status": "ok", "service": "mozaffar-docs"})
            return
        if not self.authorized():
            self.deny()
            return
        if path == "/api/docs":
            with LOCK:
                patterns = read_patterns()
            self.send_json(
                200,
                {
                    "version": playbook_version(),
                    "updatedAt": patterns.get("updatedAt", 0),
                    "playbook": read_playbook(),
                    "patterns": patterns.get("patterns", []),
                },
            )
            return
        if path == "/api/patterns":
            with LOCK:
                patterns = read_patterns()
            self.send_json(200, patterns)
            return
        self.send_json(404, {"error": "not_found"})

    def do_POST(self):
        path = urlparse(self.path).path.rstrip("/") or "/"
        if not self.authorized():
            self.deny()
            return
        if path != "/api/patterns":
            self.send_json(404, {"error": "not_found"})
            return
        body = self.read_body()
        if not isinstance(body, dict):
            self.send_json(400, {"error": "invalid_json"})
            return
        sql = body.get("sql")
        title = body.get("title")
        if not isinstance(sql, str) or not sql.strip():
            self.send_json(400, {"error": "sql_required"})
            return
        if not isinstance(title, str) or not title.strip():
            title = "الگوی بدون عنوان"
        now = int(time.time() * 1000)
        record = {
            "id": body.get("id") if isinstance(body.get("id"), str) and body.get("id") else slug_id(),
            "title": title.strip()[:160],
            "sql": sql.strip(),
            "tags": [t for t in (body.get("tags") or []) if isinstance(t, str)][:12]
            if isinstance(body.get("tags"), list)
            else [],
            "notes": body.get("notes") if isinstance(body.get("notes"), str) else "",
            "params": body.get("params") if isinstance(body.get("params"), dict) else {},
            "source": body.get("source") if isinstance(body.get("source"), dict) else {},
            "createdAt": body.get("createdAt") if isinstance(body.get("createdAt"), int) else now,
            "updatedAt": now,
            "author": body.get("author") if isinstance(body.get("author"), str) else "",
        }
        with LOCK:
            payload = read_patterns()
            patterns = payload.get("patterns", [])
            replaced = False
            for index, item in enumerate(patterns):
                if item.get("id") == record["id"]:
                    record["createdAt"] = item.get("createdAt", record["createdAt"])
                    patterns[index] = record
                    replaced = True
                    break
            if not replaced:
                patterns.insert(0, record)
            payload["patterns"] = patterns[:500]
            write_patterns(payload)
        self.send_json(200, {"ok": True, "pattern": record, "updatedAt": payload["updatedAt"]})

    def do_DELETE(self):
        path = urlparse(self.path).path.rstrip("/") or "/"
        if not self.authorized():
            self.deny()
            return
        match = re.fullmatch(r"/api/patterns/([A-Za-z0-9_\-]+)", path)
        if not match:
            self.send_json(404, {"error": "not_found"})
            return
        target = match.group(1)
        with LOCK:
            payload = read_patterns()
            before = len(payload.get("patterns", []))
            payload["patterns"] = [p for p in payload.get("patterns", []) if p.get("id") != target]
            removed = before - len(payload["patterns"])
            if removed:
                write_patterns(payload)
        self.send_json(200, {"ok": bool(removed), "removed": removed})


def main():
    host = os.environ.get("MOZAFFAR_HOST", "127.0.0.1")
    port = int(os.environ.get("MOZAFFAR_PORT", "8099"))
    os.makedirs(DATA, exist_ok=True)
    ThreadingHTTPServer((host, port), Handler).serve_forever()


if __name__ == "__main__":
    main()
