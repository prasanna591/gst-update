import hmac
import json
import os
import secrets
import threading
from pathlib import Path

from fastapi import HTTPException

from app.database import data_dir
from app.local_config import restrict_path

TOKEN_FILE = data_dir() / "setup_token.json"
LOCK = threading.RLock()


def _write(payload: dict) -> None:
    temp = TOKEN_FILE.with_suffix(".tmp")
    with temp.open("w", encoding="utf-8") as handle:
        json.dump(payload, handle)
    os.replace(temp, TOKEN_FILE)
    restrict_path(TOKEN_FILE)


def ensure_setup_token() -> Path:
    with LOCK:
        if not TOKEN_FILE.exists():
            _write({"token": secrets.token_urlsafe(24)})
        return TOKEN_FILE


def setup_token_path():
    with LOCK:
        return TOKEN_FILE if TOKEN_FILE.exists() else None


def validate_setup_token(value: str | None) -> bool:
    with LOCK:
        try:
            stored = str(json.loads(TOKEN_FILE.read_text()).get("token") or "")
        except (OSError, ValueError, TypeError):
            return False
    return bool(stored and value and hmac.compare_digest(stored, value.strip()))


def require_setup_token(value: str | None) -> None:
    if not validate_setup_token(value):
        raise HTTPException(status_code=403, detail="A valid setup token is required")


def invalidate_setup_token() -> None:
    with LOCK:
        if TOKEN_FILE.exists():
            _write({"token": ""})
            TOKEN_FILE.unlink(missing_ok=True)


def sync_setup_token(needs_setup: bool) -> None:
    if needs_setup:
        ensure_setup_token()
    else:
        invalidate_setup_token()
