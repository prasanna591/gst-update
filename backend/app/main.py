import hashlib
import hmac
import json
import logging
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import (
    FileResponse,
    JSONResponse,
    PlainTextResponse,
    Response,
)
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import SQLAlchemyError

from app.local_config import load_user_env

load_user_env()

if getattr(sys, "frozen", False):
    APP_DIR = Path(sys.executable).resolve().parent
    FRONTEND_DIST = APP_DIR / "frontend_dist"
else:
    APP_DIR = Path(__file__).resolve().parent.parent
    FRONTEND_DIST = APP_DIR.parent / "frontend" / "dist"
    for env_file in (APP_DIR / ".env", APP_DIR.parent / ".env"):
        if env_file.exists():
            load_dotenv(env_file, override=False)

from app.auth import get_current_user, require_feature, router as auth_router
from app.database import SessionLocal, check_database
from app.clients import router as clients_router
from app.auditors import router as auditors_router
from app.accounts import router as accounts_router
from app.filings import router as filings_router
from app.fees import router as fees_router, backfill_fee_payments
from app.tasks import router as tasks_router
from app.reminders import router as reminders_router
from app.google_auth import router as google_auth_router
from app.oauth_router import router as oauth_router
from app.users import router as users_router
from app.documents import router as documents_router
from app.setup import router as setup_router
from app.local_backup import router as local_backup_router
from app.email_settings import router as email_settings_router
from app.setup_token import sync_setup_token
from app.desktop_token import ensure_desktop_token, valid_desktop_token
from app.rate_limit import is_rate_limited
from app.sync import router as sync_router, public_router as sync_public_router, start_sync
from app.services import router as services_router
from app.search import router as search_router
from app.invoices import router as invoices_router
from app.notifications import router as notifications_router, start_notifications
from app.reports import router as reports_router
from app.branding import router as branding_router, public_router as branding_public_router
from app.models import Base, User
from app.database import engine
from app.migrations import ensure_columns
from app.security import decode_token
from app.recurrence import start_recurrence

UNPROTECTED_COOKIE_PATHS = {
    "/api/auth/login",
    "/api/auth/forgot-password",
    "/api/auth/reset-password",
    "/api/auth/reset-with-recovery-key",
    "/api/auth/google/start",
    "/api/auth/google/result",
    "/api/auth/google/callback",
    "/api/auth/google/status",
    "/api/sync/setup/connect",
    "/api/sync/setup/pull",
    "/api/sync/google/callback",
    "/api/setup/admin",
    "/api/setup/status",
}
STATE_CHANGING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


@asynccontextmanager
async def lifespan(_: FastAPI):
    db = SessionLocal()
    try:
        has_admin = db.query(User).count() > 0
    finally:
        db.close()
    sync_setup_token(not has_admin)
    # Start the sync loop even before an admin exists. On a brand-new install the
    # first admin is created after startup, so gating this on ``has_admin`` left
    # automatic sync disabled until the app was restarted. The loop no-ops while
    # no Google account is connected.
    start_sync()
    start_recurrence()
    start_notifications()
    yield


app = FastAPI(
    title="GST Client Management System",
    description="Client, auditor and GST filing management API",
    version="1.0.0",
    lifespan=lifespan,
)
Base.metadata.create_all(bind=engine)
ensure_columns(engine)
backfill_fee_payments()
ensure_desktop_token()


@app.middleware("http")
async def security_middleware(request: Request, call_next):
    if is_rate_limited(request):
        return JSONResponse(
            status_code=429,
            content={"detail": "Too many requests. Try again shortly."},
        )
    cookie_token = request.cookies.get("gst_access")
    cookie_auth = (
        not request.headers.get("authorization")
        and bool(cookie_token and decode_token(cookie_token))
    )
    if (
        cookie_auth
        and request.method in STATE_CHANGING_METHODS
        and request.url.path.startswith("/api/")
        and request.url.path not in UNPROTECTED_COOKIE_PATHS
        and request.headers.get("x-requested-with", "").lower() != "xmlhttprequest"
    ):
        return JSONResponse(
            status_code=403,
            content={"detail": "Missing X-Requested-With header"},
        )
    return await call_next(request)


logger = logging.getLogger("whatsapp_webhook")
WHATSAPP_VERIFY_TOKEN = os.getenv("WHATSAPP_VERIFY_TOKEN", "")


@app.get("/webhook/whatsapp")
async def verify_whatsapp_webhook(request: Request):
    params = request.query_params
    if (
        params.get("hub.mode") == "subscribe"
        and WHATSAPP_VERIFY_TOKEN
        and hmac.compare_digest(params.get("hub.verify_token", ""), WHATSAPP_VERIFY_TOKEN)
    ):
        return PlainTextResponse(params.get("hub.challenge", ""))
    raise HTTPException(status_code=403, detail="Webhook verification failed")


@app.post("/webhook/whatsapp")
async def receive_whatsapp_webhook(request: Request):
    secret = os.getenv("WHATSAPP_APP_SECRET", "")
    signature = request.headers.get("x-hub-signature-256", "")
    body = await request.body()
    digest = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest() if secret else ""
    if (
        not secret
        or not signature.startswith("sha256=")
        or not hmac.compare_digest(digest, signature[7:])
    ):
        raise HTTPException(status_code=403, detail="Webhook signature invalid")
    try:
        payload = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="Invalid webhook payload")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Invalid webhook payload")
    logger.info("WhatsApp webhook received %s update(s)", len(payload.get("entry", [])))
    return {"status": "ok"}


app.include_router(auth_router)
app.include_router(oauth_router)
app.include_router(google_auth_router)
app.include_router(users_router)
app.include_router(clients_router, dependencies=[Depends(get_current_user), Depends(require_feature("clients"))])
app.include_router(auditors_router, dependencies=[Depends(get_current_user), Depends(require_feature("auditors"))])
app.include_router(accounts_router, dependencies=[Depends(get_current_user), Depends(require_feature("accounts"))])
app.include_router(filings_router, dependencies=[Depends(get_current_user), Depends(require_feature("filings"))])
app.include_router(fees_router, dependencies=[Depends(get_current_user), Depends(require_feature("fees"))])
app.include_router(tasks_router, dependencies=[Depends(get_current_user), Depends(require_feature("tasks"))])
app.include_router(reminders_router, dependencies=[Depends(get_current_user), Depends(require_feature("dates"))])
app.include_router(documents_router, dependencies=[Depends(get_current_user), Depends(require_feature("documents"))])
app.include_router(services_router, dependencies=[Depends(get_current_user), Depends(require_feature("services"))])
app.include_router(search_router)
app.include_router(invoices_router, dependencies=[Depends(get_current_user), Depends(require_feature("invoices"))])
app.include_router(notifications_router, dependencies=[Depends(get_current_user)])
app.include_router(reports_router, dependencies=[Depends(get_current_user), Depends(require_feature("reports"))])
app.include_router(setup_router)
app.include_router(branding_public_router)
app.include_router(branding_router)
app.include_router(sync_public_router)
app.include_router(sync_router)
app.include_router(local_backup_router)
app.include_router(email_settings_router)


@app.get("/api/health")
def health_check(request: Request):
    result = {"status": "healthy"}
    if valid_desktop_token(request.headers.get("x-desktop-token")):
        result["executable"] = str(Path(sys.executable).resolve())
    return result


@app.get("/api/health/database")
def database_health():
    try:
        check_database()
        return {"status": "ok", "database": "connected"}
    except SQLAlchemyError:
        raise HTTPException(status_code=503, detail="Database connection failed")


PREVIEW_PRINT_SCRIPT = (
    'window.addEventListener("message", function (event) {'
    'if (event.data === "gst-print") { window.print(); }'
    '});'
)


@app.get("/preview-print.js", include_in_schema=False)
def preview_print_script():
    return Response(
        PREVIEW_PRINT_SCRIPT,
        media_type="application/javascript",
        headers={"Cache-Control": "public, max-age=3600"},
    )


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://localhost:5174",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:5174",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


@app.get("/{full_path:path}", include_in_schema=False)
def serve_frontend(full_path: str):
    if full_path.startswith(("api/", "webhook/")):
        raise HTTPException(status_code=404, detail="Not found")

    if full_path:
        candidate = (FRONTEND_DIST / full_path).resolve()
        if candidate.is_file() and candidate.is_relative_to(FRONTEND_DIST.resolve()):
            return FileResponse(candidate)

    index_file = FRONTEND_DIST / "index.html"
    if index_file.exists():
        return FileResponse(index_file)

    raise HTTPException(
        status_code=404,
        detail="Frontend build not found. Run npm run build in the frontend folder.",
    )
