import os

from dotenv import dotenv_values

from app.local_config import FROZEN, config_path, write_env

AUTH_REDIRECT_URI = "http://127.0.0.1:8077/api/auth/google/callback"
SYNC_REDIRECT_URI = "http://127.0.0.1:8077/api/sync/google/callback"


def _read(key: str, default: str = "") -> str:
    if FROZEN:
        values = dotenv_values(config_path())
        value = values.get(key)
        if value:
            return str(value).strip()
    return os.getenv(key, default).strip()


def client_id() -> str:
    return _read("GOOGLE_CLIENT_ID")


def client_secret() -> str:
    return _read("GOOGLE_CLIENT_SECRET")


def auth_redirect_uri() -> str:
    return _read("GOOGLE_AUTH_REDIRECT_URI", AUTH_REDIRECT_URI) or AUTH_REDIRECT_URI


def sync_redirect_uri() -> str:
    return _read("GOOGLE_REDIRECT_URI", SYNC_REDIRECT_URI) or SYNC_REDIRECT_URI


def is_configured() -> bool:
    identifier = client_id()
    secret = client_secret()
    return bool(
        identifier
        and secret
        and not identifier.upper().startswith("PASTE")
        and not secret.upper().startswith("PASTE")
    )


def config_status() -> dict:
    identifier = client_id()
    hint = identifier[-4:] if len(identifier) > 4 else ""
    return {
        "configured": is_configured(),
        "client_id_hint": hint,
        "auth_redirect_uri": auth_redirect_uri(),
        "sync_redirect_uri": sync_redirect_uri(),
    }


def save_google_config(identifier: str = "", secret: str = "") -> dict:
    identifier = str(identifier or "").strip()
    secret = str(secret or "").strip()
    if identifier.upper().startswith("PASTE") or secret.upper().startswith("PASTE"):
        raise ValueError("Replace the placeholder credentials before saving.")
    if identifier and not secret:
        raise ValueError("Enter the Google client secret.")
    if secret and not identifier:
        raise ValueError("Enter the Google client ID.")
    write_env({
        "GOOGLE_CLIENT_ID": identifier,
        "GOOGLE_CLIENT_SECRET": secret,
        "GOOGLE_AUTH_REDIRECT_URI": AUTH_REDIRECT_URI,
        "GOOGLE_REDIRECT_URI": SYNC_REDIRECT_URI,
    })
    os.environ["GOOGLE_CLIENT_ID"] = identifier
    os.environ["GOOGLE_CLIENT_SECRET"] = secret
    os.environ["GOOGLE_AUTH_REDIRECT_URI"] = AUTH_REDIRECT_URI
    os.environ["GOOGLE_REDIRECT_URI"] = SYNC_REDIRECT_URI
    return config_status()
