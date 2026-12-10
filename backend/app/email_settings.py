from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import require_admin
from app.local_config import write_env
from app.mail_config import load_smtp
from app.mailer import is_configured, send_mail
from app.models import User

router = APIRouter(prefix="/api/settings/email", tags=["Email settings"])


class EmailSettingsIn(BaseModel):
    host: str = Field(default="smtp.gmail.com", max_length=200)
    port: int = Field(default=587, ge=1, le=65535)
    user: str = Field(default="", max_length=200)
    password: str = Field(default="", max_length=300)
    from_name: str = Field(default="GST Office", max_length=100)


class EmailTestIn(BaseModel):
    to: str = Field(min_length=3, max_length=200)


@router.get("")
def get_email_settings(_admin: User = Depends(require_admin)):
    cfg = load_smtp()
    return {
        "host": cfg["host"],
        "port": cfg["port"],
        "user": cfg["user"],
        "from_name": cfg["from_name"],
        "password_set": bool(cfg["password"]),
        "configured": is_configured(),
    }


@router.post("")
def save_email_settings(data: EmailSettingsIn, _admin: User = Depends(require_admin)):
    updates = {
        "SMTP_HOST": data.host.strip(),
        "SMTP_PORT": str(data.port),
        "SMTP_USER": data.user.strip(),
        "SMTP_FROM_NAME": data.from_name.strip() or "GST Office",
    }
    # Blank password means "keep the saved one".
    if data.password.strip():
        updates["SMTP_PASSWORD"] = data.password
    try:
        write_env(updates)
    except OSError as exc:
        raise HTTPException(500, "Could not save the email settings on this laptop") from exc
    cfg = load_smtp()
    return {
        "host": cfg["host"],
        "port": cfg["port"],
        "user": cfg["user"],
        "from_name": cfg["from_name"],
        "password_set": bool(cfg["password"]),
        "configured": is_configured(),
    }


@router.post("/test")
def send_test_email(data: EmailTestIn, _admin: User = Depends(require_admin)):
    if not is_configured():
        raise HTTPException(400, "Email is not configured yet. Fill in the SMTP settings and save first.")
    send_mail(
        data.to.strip(),
        "GST Office — email test",
        "This is a test email from GST Office. Email sending is configured correctly on this laptop.",
    )
    return {"status": "sent"}
