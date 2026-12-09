import hmac
import json
import secrets

from app.database import data_dir
from app.local_config import restrict_path

TOKEN_FILE = data_dir() / "desktop_token.json"


def _write(token: str) -> None:
    TOKEN_FILE.parent.mkdir(parents=True, exist_ok=True)
    temp = TOKEN_FILE.with_suffix(".tmp")
    with temp.open("w", encoding="utf-8") as handle:
        json.dump({"token": token}, handle)
    temp.replace(TOKEN_FILE)
    restrict_path(TOKEN_FILE)


def ensure_desktop_token() -> str:
    try:
        token = str(json.loads(TOKEN_FILE.read_text()).get("token") or "")
    except (OSError, ValueError, TypeError):
        token = ""
    if not token:
        token = secrets.token_urlsafe(32)
        _write(token)
    return token


def valid_desktop_token(value: str | None) -> bool:
    try:
        token = str(json.loads(TOKEN_FILE.read_text()).get("token") or "")
    except (OSError, ValueError, TypeError):
        return False
    return bool(token and value and hmac.compare_digest(token, value))
