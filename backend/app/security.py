import os
import secrets
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import bcrypt
import jwt

from app.local_config import load_user_env, restrict_path, user_config_dir

load_user_env()

MAX_PASSWORD_BYTES = 72


def _load_secret_key() -> str:
    env_key = os.getenv("SECRET_KEY")
    if env_key and not getattr(sys, "frozen", False):
        return env_key

    key_file: Path = user_config_dir() / "secret.key"
    if key_file.exists():
        restrict_path(key_file)
        return key_file.read_text().strip()
    key = secrets.token_hex(32)
    temp = key_file.with_suffix(".tmp")
    with temp.open("w", encoding="utf-8") as handle:
        handle.write(key)
    os.replace(temp, key_file)
    restrict_path(key_file)
    return key


SECRET_KEY = _load_secret_key()
ALGORITHM = "HS256"
# Personal desktop app: stay signed in for 30 days instead of forcing a
# password re-entry every workday (8h). Tokens are still revoked instantly
# on password change/reset or account deactivation via token_version.
TOKEN_HOURS = 24 * 30
DUMMY_HASH = bcrypt.hashpw(b"gst-dummy-password", bcrypt.gensalt()).decode()


def _password_bytes(password: str) -> bytes:
    return str(password).encode("utf-8")[:MAX_PASSWORD_BYTES]


def hash_password(password: str) -> str:
    return bcrypt.hashpw(_password_bytes(password), bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    raw = _password_bytes(password)
    stored = password_hash if isinstance(password_hash, str) and password_hash else DUMMY_HASH
    try:
        return bcrypt.checkpw(raw, stored.encode("utf-8"))
    except (ValueError, TypeError):
        bcrypt.checkpw(raw, DUMMY_HASH.encode("utf-8"))
        return False


def create_token(user_id: int, role: str, version: int = 0) -> str:
    payload = {
        "sub": str(user_id),
        "role": role,
        "ver": int(version or 0),
        "exp": datetime.now(timezone.utc) + timedelta(hours=TOKEN_HOURS),
    }
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


def bump_token_version(user) -> None:
    user.token_version = int(getattr(user, "token_version", 0) or 0) + 1


def decode_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.PyJWTError:
        return None
