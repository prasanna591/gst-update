import json
import os
import secrets
import threading

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.auth import get_db, set_access_cookie
from app.database import data_dir
from app.local_config import restrict_path
from app.models import User
from app.schemas import PasswordText
from app.security import create_token, hash_password
from app.setup_token import (
    ensure_setup_token,
    invalidate_setup_token,
    require_setup_token,
    setup_token_path,
    sync_setup_token,
)

router = APIRouter(prefix="/api/setup", tags=["Setup"])
SETUP_LOCK = threading.Lock()
RECOVERY_FILE = data_dir() / "recovery.json"


class AdminCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    password: PasswordText
    setup_token: str | None = None


@router.get("/status")
def setup_status(request: Request, db: Session = Depends(get_db)):
    needs_setup = db.query(User).count() == 0
    sync_setup_token(needs_setup)
    result = {"needs_setup": needs_setup}
    if needs_setup:
        token_path = ensure_setup_token()
        result["setup_token_path"] = str(token_path)
        result["local"] = _is_local(request)
        if result["local"]:
            try:
                raw = json.loads(token_path.read_text())
                token = str(raw.get("token") or "")
            except (OSError, ValueError, TypeError):
                token = ""
            if token:
                result["setup_token"] = token
    return result


def _write_recovery(recovery_key: str) -> None:
    temp = RECOVERY_FILE.with_suffix(".tmp")
    with temp.open("w", encoding="utf-8") as handle:
        if os.name != "nt":
            os.chmod(temp, 0o600)
        json.dump({"hash": hash_password(recovery_key.upper())}, handle)
    os.replace(temp, RECOVERY_FILE)
    restrict_path(RECOVERY_FILE)


def _is_local(request: Request) -> bool:
    host = (request.client.host if request.client else "")
    return host in {"127.0.0.1", "::1", "localhost", "testclient"}


@router.post("/admin", status_code=201)
def create_first_admin(
    data: AdminCreate,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    x_setup_token: str | None = Header(default=None, alias="X-Setup-Token"),
):
    with SETUP_LOCK:
        needs_setup = db.query(User).count() == 0
        sync_setup_token(needs_setup)
        if not needs_setup:
            db.rollback()
            raise HTTPException(status_code=403, detail="Setup is already complete")
        if not _is_local(request):
            require_setup_token(data.setup_token or x_setup_token)

        if db.get_bind().dialect.name == "postgresql":
            db.execute(text(f'LOCK TABLE "{User.__tablename__}" IN EXCLUSIVE MODE'))

        user = User(
            full_name=data.full_name.strip(),
            email=data.email.strip().lower(),
            password_hash=hash_password(data.password),
            token_version=0,
            role="Admin",
            is_active=True,
        )
        db.add(user)
        db.commit()

        # The admin exists from here on. Recovery-file/token housekeeping must
        # never turn a successful creation into an error the user sees (a
        # retry would then say "Setup is already complete").
        raw = secrets.token_hex(8).upper()
        recovery_key = "-".join(raw[i:i + 4] for i in range(0, 16, 4))
        try:
            _write_recovery(recovery_key)
        except OSError:
            pass
        try:
            invalidate_setup_token()
        except OSError:
            pass

        # Sign the new admin straight in so they land in the app instead of
        # retyping the just-created password (a typo here quickly turns into
        # the 5-strike login lockout on a fresh laptop).
        set_access_cookie(response, request, create_token(user.id, user.role, user.token_version))
        return {
            "status": "created",
            "recovery_key": recovery_key,
            "user": {
                "id": user.id,
                "full_name": user.full_name,
                "email": user.email,
                "role": user.role,
                "is_active": user.is_active,
            },
        }
