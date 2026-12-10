import smtplib
from email.message import EmailMessage

from fastapi import HTTPException

from app.mail_config import load_smtp


def is_configured() -> bool:
    cfg = load_smtp()
    return bool(
        cfg["host"]
        and cfg["user"]
        and cfg["password"]
        and not cfg["password"].startswith("PASTE")
    )


def send_mail(to, subject, body, attachment=None, filename=None, html=None,
              attachment_subtype="octet-stream"):
    if not is_configured():
        raise HTTPException(500, "Email is not configured in this build")
    cfg = load_smtp()
    msg = EmailMessage()
    msg["From"] = f"{cfg['from_name']} <{cfg['user']}>"
    msg["To"] = to if isinstance(to, str) else ", ".join(to)
    msg["Subject"] = subject
    msg.set_content(body)
    if html:
        msg.add_alternative(html, subtype="html")
    if attachment:
        msg.add_attachment(
            attachment,
            maintype="application",
            subtype=attachment_subtype,
            filename=filename,
        )
    try:
        with smtplib.SMTP(cfg["host"], cfg["port"], timeout=30) as smtp:
            smtp.starttls()
            smtp.login(cfg["user"], cfg["password"])
            smtp.send_message(msg)
    except Exception:
        raise HTTPException(502, "Could not send the email. Check the internet connection.")
