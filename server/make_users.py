import hashlib, json, os, secrets, sys
password = os.environ["MOZAFFAR_PASS"]
iterations = 210000
salt = secrets.token_bytes(16)
digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
users = {
    "admin": {
        "iterations": iterations,
        "salt": salt.hex(),
        "hash": digest.hex(),
        "createdAt": "2026-12-06",
    }
}
print(json.dumps(users, ensure_ascii=False, indent=2))
