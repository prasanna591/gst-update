import os

from dotenv import dotenv_values

from app.local_config import config_path, load_user_env

load_user_env()

SMTP_HOST = os.getenv("SMTP_HOST", "smtp.gmail.com")
SMTP_PORT = int(os.getenv("SMTP_PORT", "587"))
SMTP_USER = os.getenv("SMTP_USER", "")
SMTP_PASSWORD = os.getenv("SMTP_PASSWORD", "")
APP_NAME = "GST Office"

# Shown on invoices and other client-facing documents.
BUSINESS_NAME = os.getenv("BUSINESS_NAME", APP_NAME)
BUSINESS_ADDRESS = os.getenv("BUSINESS_ADDRESS", "")
BUSINESS_PHONE = os.getenv("BUSINESS_PHONE", "")
BUSINESS_EMAIL = os.getenv("BUSINESS_EMAIL", SMTP_USER)
BUSINESS_GSTIN = os.getenv("BUSINESS_GSTIN", "")


def load_smtp() -> dict:
    """Read SMTP settings fresh from the config file + environment.

    The Settings wizard writes these values at runtime, so callers must not
    rely on the import-time constants above.
    """
    values = {}
    try:
        values = dotenv_values(config_path()) or {}
    except Exception:
        values = {}

    def pick(key, default=""):
        return str(values.get(key) or os.getenv(key, default) or default)

    try:
        port = int(pick("SMTP_PORT", "587") or 587)
    except ValueError:
        port = 587
    return {
        "host": pick("SMTP_HOST", "smtp.gmail.com"),
        "port": port,
        "user": pick("SMTP_USER"),
        "password": pick("SMTP_PASSWORD"),
        "from_name": pick("SMTP_FROM_NAME", APP_NAME),
    }
