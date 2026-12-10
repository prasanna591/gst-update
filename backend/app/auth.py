import hashlib
import hmac
import json
import logging
import os
import secrets
import threading
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy.orm import Session

from app.database import SessionLocal, data_dir
from app.local_config import restrict_path
from app.models import User
from app.schemas import FEATURE_KEYS, FeaturesList, LoginRequest, LoginResponse, PasswordChange, PasswordText, UserResponse
from app.security import (
    DUMMY_HASH,
    SECRET_KEY,
    TOKEN_HOURS,
    bump_token_version,
    create_token,
    decode_token,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["Auth"])

# Office-friendly throttling: a few mistypes must not lock someone out of
# their workday. 10 tries per email/device, then a short 5-minute pause
# (the message tells the user exactly when to retry).
MAX_ATTEMPTS = 10
LOCK_SECONDS = 5 * 60
GLOBAL_ATTEMPTS = 40
GLOBAL_WINDOW = 15 * 60
failed_logins: dict[str, list[float]] = {}
logger = logging.getLogger(__name__)
RESET_CODES_FILE = data_dir() / "reset_codes.json"
RESET_LOCK = threading.Lock()
# Staff accounts are enabled by default (admins create them for their team);
# set STAFF_ACCESS_ENABLED=false in the app config to disable staff sign-in.
STAFF_ACCESS_ENABLED = os.getenv("STAFF_ACCESS_ENABLED", "1").strip().lower() not in {
    "0", "false", "no", "off",
}
STAFF_DISABLED_MESSAGE = "Staff access is currently disabled. Use an Admin account."


def parse_features(raw) -> list[str] | None:
    """Stored staff feature restriction: None means all features allowed."""
    if raw is None:
        return None
    if isinstance(raw, list):
        return [f for f in raw if f in FEATURE_KEYS]
    try:
        parsed = json.loads(raw)
    except (ValueError, TypeError):
        return None
    if not isinstance(parsed, list):
        return None
    return [f for f in parsed if f in FEATURE_KEYS]


def user_has_feature(user, feature: str) -> bool:
    if user.role == "Admin":
        return True
    allowed = parse_features(getattr(user, "features", None))
    return allowed is None or feature in allowed


def require_feature(feature: str):
    def dep(user: User = Depends(get_current_user)):
        if not user_has_feature(user, feature):
            raise HTTPException(
                status_code=403,
                detail=f"Your account does not include the {feature} feature. Ask an administrator if you need it.",
            )
        return user

    return dep


def _client(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def login_key(email: str, request: Request) -> str:
    return f"{email}|{_client(request)}"


def check_not_locked(
    key: str,
    max_attempts: int = MAX_ATTEMPTS,
    lock_seconds: int = LOCK_SECONDS,
):
    now = time.time()
    recent = [t for t in failed_logins.get(key, []) if now - t < lock_seconds]
    failed_logins[key] = recent
    if len(recent) >= max_attempts:
        minutes = int((recent[0] + lock_seconds - now) // 60) + 1
        raise HTTPException(
            status_code=429,
            detail=f"Too many failed attempts. Try again in {minutes} minute(s)",
        )


def note_failure(*keys: str) -> None:
    now = time.time()
    for key in keys:
        failed_logins.setdefault(key, []).append(now)


def clear_failures(*keys: str) -> None:
    for key in keys:
        failed_logins.pop(key, None)


def _reset_throttle_keys(email: str, request: Request, action: str) -> tuple[str, str, str]:
    return (
        f"{action}|{email}|{_client(request)}",
        f"{action}|{email}",
        f"{action}|global",
    )


def check_reset_throttle(email: str, request: Request, action: str) -> tuple[str, str, str]:
    keys = _reset_throttle_keys(email, request, action)
    check_not_locked(keys[0])
    check_not_locked(keys[1], max_attempts=MAX_ATTEMPTS * 2)
    check_not_locked(keys[2], max_attempts=GLOBAL_ATTEMPTS, lock_seconds=GLOBAL_WINDOW)
    return keys


def _reset_code_digest(code: str, salt: str) -> str:
    return hmac.new(
        SECRET_KEY.encode("utf-8"),
        (salt + ":" + code).encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _read_reset_codes() -> dict[str, dict]:
    with RESET_LOCK:
        try:
            raw = json.loads(RESET_CODES_FILE.read_text())
        except (OSError, ValueError, TypeError):
            return {}
        if not isinstance(raw, dict):
            return {}
        now = time.time()
        cleaned = {}
        for email, item in raw.items():
            if not isinstance(item, dict):
                continue
            salt, digest, expires = item.get("salt"), item.get("digest"), item.get("expires")
            if not isinstance(salt, str) or not isinstance(digest, str):
                continue
            try:
                expires = float(expires)
            except (TypeError, ValueError):
                continue
            if expires > now:
                cleaned[email] = {"salt": salt, "digest": digest, "expires": expires}
        return cleaned


def _write_reset_codes(codes: dict[str, dict]) -> None:
    with RESET_LOCK:
        temp = RESET_CODES_FILE.with_suffix(".tmp")
        with temp.open("w", encoding="utf-8") as handle:
            if os.name != "nt":
                os.chmod(temp, 0o600)
            json.dump(codes, handle)
        os.replace(temp, RESET_CODES_FILE)
        restrict_path(RESET_CODES_FILE)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def token_from_request(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        token = header[7:].strip()
        if token:
            return token
    return request.cookies.get("gst_access")


def _valid_user(payload: dict | None, db: Session) -> User | None:
    if not payload:
        return None
    try:
        user_id = int(payload.get("sub"))
    except (TypeError, ValueError):
        return None
    if user_id <= 0:
        return None
    user = db.query(User).filter(User.id == user_id).first()
    if not user or not user.is_active:
        return None
    if int(payload.get("ver", 0) or 0) != int(user.token_version or 0):
        return None
    if user.role != "Admin" and not STAFF_ACCESS_ENABLED:
        return None
    return user


def get_current_user(request: Request, db: Session = Depends(get_db)) -> User:
    token = token_from_request(request)
    payload = decode_token(token) if token else None
    user = _valid_user(payload, db)
    if not user:
        if not token or not payload:
            raise HTTPException(
                status_code=401,
                detail="Your session has expired. Please log in again",
            )
        raise HTTPException(status_code=401, detail="This account is not available")
    return user


def get_optional_user(request: Request, db: Session = Depends(get_db)) -> User | None:
    token = token_from_request(request)
    payload = decode_token(token) if token else None
    return _valid_user(payload, db)


def require_admin(user: User = Depends(get_current_user)) -> User:
    if user.role != "Admin":
        raise HTTPException(status_code=403, detail="Only an admin can do this")
    return user


def set_access_cookie(response: Response, request: Request, token: str) -> None:
    response.set_cookie(
        "gst_access",
        token,
        max_age=TOKEN_HOURS * 3600,
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
        path="/",
    )


@router.get("/config")
def auth_config():
    return {"staff_enabled": STAFF_ACCESS_ENABLED}


@router.post("/login", response_model=LoginResponse)
def login(
    data: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
):
    email = data.email.strip().lower()
    key = login_key(email, request)
    check_not_locked(key)

    user = db.query(User).filter(User.email == email).first()
    stored_hash = user.password_hash if user and user.password_hash else DUMMY_HASH
    valid = verify_password(data.password, stored_hash)
    if not user or not valid:
        note_failure(key)
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    if not user.is_active:
        raise HTTPException(status_code=403, detail="This account has been disabled")
    if user.role != "Admin" and not STAFF_ACCESS_ENABLED:
        raise HTTPException(status_code=403, detail=STAFF_DISABLED_MESSAGE)

    clear_failures(key)
    token = create_token(user.id, user.role, user.token_version)
    set_access_cookie(response, request, token)
    return LoginResponse(user=user)


@router.post("/logout")
def logout(response: Response, _: User = Depends(get_current_user)):
    response.delete_cookie("gst_access", path="/")
    response.delete_cookie("gst_oauth_state", path="/")
    return {"message": "Logged out"}


@router.get("/me", response_model=UserResponse)
def me(user: User = Depends(get_current_user)):
    return user


@router.get("/team")
def team(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    """Minimal teammate list (id/name/role) for assignee pickers."""
    rows = (
        db.query(User)
        .filter(User.is_active.is_(True))
        .order_by(User.full_name)
        .all()
    )
    return [{"id": u.id, "full_name": u.full_name, "role": u.role} for u in rows]


@router.post("/change-password")
def change_password(
    data: PasswordChange,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Your current password is incorrect")
    if data.new_password == data.current_password:
        raise HTTPException(
            status_code=422,
            detail="The new password must be different from the current one",
        )

    user.password_hash = hash_password(data.new_password)
    bump_token_version(user)
    db.commit()
    return {"message": "Password changed"}


class ForgotRequest(BaseModel):
    email: EmailStr


class ResetRequest(BaseModel):
    email: EmailStr
    code: str
    new_password: PasswordText


class RecoveryReset(BaseModel):
    email: EmailStr
    recovery_key: str
    new_password: PasswordText


class AdminReset(BaseModel):
    new_password: PasswordText


@router.post("/forgot-password")
def forgot_password(data: ForgotRequest, request: Request, db: Session = Depends(get_db)):
    from app.mailer import send_mail

    email = data.email.strip().lower()
    keys = check_reset_throttle(email, request, "forgot")

    user = db.query(User).filter(User.email == email).first()
    if not user or not user.is_active:
        note_failure(*keys)
        return {"message": "If this email has an account, a code has been sent."}

    code = f"{secrets.randbelow(10 ** 8):08d}"
    try:
        send_mail(
            email,
            "Your GST Office password reset code",
            f"Hello {user.full_name},\n\nYour password reset code is {code}.\n"
            "It expires in 10 minutes. If you did not ask for this, ignore this email.",
        )
        salt = secrets.token_hex(16)
        codes = _read_reset_codes()
        codes[email] = {
            "salt": salt,
            "digest": _reset_code_digest(code, salt),
            "expires": time.time() + 600,
        }
        _write_reset_codes(codes)
    except Exception:
        logger.warning("Password reset email could not be sent", exc_info=True)
    return {"message": "If this email has an account, a code has been sent."}


@router.post("/reset-password")
def reset_password(data: ResetRequest, request: Request, db: Session = Depends(get_db)):
    email = data.email.strip().lower()
    keys = check_reset_throttle(email, request, "reset")
    saved = _read_reset_codes().get(email)
    supplied = data.code.strip()
    valid = bool(
        saved
        and hmac.compare_digest(saved["digest"], _reset_code_digest(supplied, saved["salt"]))
        and time.time() <= saved["expires"]
    )
    if not valid:
        note_failure(*keys)
        raise HTTPException(400, "The code is wrong or has expired")
    user = db.query(User).filter(User.email == email).first()
    if not user:
        note_failure(*keys)
        raise HTTPException(400, "The code is wrong or has expired")
    user.password_hash = hash_password(data.new_password)
    bump_token_version(user)
    db.commit()
    codes = _read_reset_codes()
    codes.pop(email, None)
    _write_reset_codes(codes)
    clear_failures(*keys)
    return {"message": "Password changed. You can sign in now."}


@router.post("/reset-with-recovery-key")
def reset_with_recovery_key(data: RecoveryReset, request: Request, db: Session = Depends(get_db)):
    email = data.email.strip().lower()
    key = f"recovery|{email}|{_client(request)}"
    check_not_locked(key)
    check_not_locked("recovery|global", max_attempts=GLOBAL_ATTEMPTS, lock_seconds=GLOBAL_WINDOW)
    try:
        saved = json.loads((data_dir() / "recovery.json").read_text())["hash"]
    except (OSError, ValueError, TypeError, KeyError):
        saved = None
    user = db.query(User).filter(User.email == email, User.role == "Admin").first()
    ok = bool(saved and user and verify_password(data.recovery_key.strip().upper(), saved))
    if not ok:
        note_failure(key, "recovery|global")
        raise HTTPException(400, "Email or recovery key is wrong")
    user.password_hash = hash_password(data.new_password)
    bump_token_version(user)
    db.commit()
    return {"message": "Password changed. You can sign in now."}


@router.post("/admin-reset/{user_id}")
def admin_reset(user_id: int, data: AdminReset, db: Session = Depends(get_db),
                _: User = Depends(require_admin)):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(404, "User not found")
    user.password_hash = hash_password(data.new_password)
    bump_token_version(user)
    db.commit()
    return {"message": "Password changed"}


class RegisterRequest(BaseModel):
    full_name: str = Field(min_length=2, max_length=100)
    email: EmailStr
    password: PasswordText
    features: FeaturesList = None


@router.post("/register", status_code=201)
def register(
    data: RegisterRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_admin),
):
    if db.query(User).count() == 0:
        raise HTTPException(status_code=403, detail="Complete the first-time setup first")
    if not STAFF_ACCESS_ENABLED:
        raise HTTPException(status_code=403, detail=STAFF_DISABLED_MESSAGE)

    email = data.email.strip().lower()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    db.add(User(
        full_name=data.full_name.strip(), email=email,
        password_hash=hash_password(data.password),
        token_version=0,
        features=json.dumps(data.features) if data.features is not None else None,
        role="Staff", is_active=True,
    ))
    db.commit()
    return {"message": "Account created. You can sign in now."}
