import base64, hashlib, html, json, os, secrets, shutil, tempfile, threading, time, webbrowser, zipfile
import urllib.error, urllib.parse, urllib.request
from datetime import date, datetime, time as clock_time
from decimal import Decimal
from pathlib import Path

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel
from typing import Literal
from sqlalchemy import Integer, create_engine, event, func, inspect, select, text
from sqlalchemy.orm import Session

from app.auth import get_optional_user, require_admin
from app.database import SessionLocal, data_dir, engine
from app.local_config import write_env
from app.oauth_config import client_id, client_secret, is_configured, save_google_config, sync_redirect_uri
from app.models import Base, User
from app.setup_token import require_setup_token, sync_setup_token

router = APIRouter(prefix="/api/sync", tags=["Sync"], dependencies=[Depends(require_admin)])
public_router = APIRouter(prefix="/api/sync", tags=["Sync"])

DATA = data_dir()
UPLOADS = DATA / "uploads"
TOKEN_FILE = DATA / "google_token.json"
STATE_FILE = DATA / "sync_state.json"
SCOPE = "openid email https://www.googleapis.com/auth/drive.appdata"
NAME = "gst-sync.zip"
FORMAT = "gst-client-sync"
SNAPSHOT_VERSION = 1
MAX_ZIP_ENTRIES = 500
MAX_ZIP_FILE = 64 * 1024 * 1024
MAX_ZIP_TOTAL = 256 * 1024 * 1024
MAX_ZIP_RATIO = 60
MAX_REMOTE_BYTES = MAX_ZIP_TOTAL + (1024 * 1024)
# Report templates stay per-laptop (they reference a local user id). The
# users table is syncable too (opt-out via SYNC_ACCOUNTS=false): when enabled,
# sign-in accounts (bcrypt password hashes) travel inside the same private
# Drive snapshot so the same email/password works on every laptop.
IDENTITY_TABLES = {"report_templates"}
SHARED_TABLES = tuple(
    table for table in Base.metadata.sorted_tables if table.name not in IDENTITY_TABLES
)


def _accounts_sync_enabled() -> bool:
    return os.getenv("SYNC_ACCOUNTS", "1").strip().lower() not in {"0", "false", "no", "off"}


def _is_identity_table(name: str) -> bool:
    return name == "report_templates" or (name == "users" and not _accounts_sync_enabled())


def _sync_tables() -> tuple:
    return tuple(table for table in SHARED_TABLES if not _is_identity_table(table.name))


class StaleRevision(Exception):
    pass


PENDING: dict[str, tuple[str, float]] = {}
OAUTH_TIMEOUT = 300
STATE_LOCK = threading.Lock()
SYNC_LOCK = threading.Lock()
TOKEN_LOCK = threading.Lock()
SYNC_STARTED = False


# ---------- small state file ----------
def _base_state() -> dict:
    return {
        "base_rev": 0, "dirty": False, "dirty_since": 0, "changed_at": 0,
        "version": 0, "status": "idle", "error": "", "oauth_error": "",
        "last_sync": None, "history": [],
    }


def _read_unlocked() -> dict:
    state = _base_state()
    try:
        saved = json.loads(STATE_FILE.read_text())
        if isinstance(saved, dict):
            state.update({key: value for key, value in saved.items() if key in state})
    except Exception:
        pass
    return state


def _write_unlocked(state: dict) -> None:
    temp = STATE_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(state))
    os.replace(temp, STATE_FILE)


def _state() -> dict:
    with STATE_LOCK:
        return _read_unlocked()


def _mutate(**kw) -> dict:
    with STATE_LOCK:
        state = _read_unlocked()
        state.update(kw)
        _write_unlocked(state)
        return state


def _save(**kw):
    _mutate(**kw)


def _event(text: str) -> None:
    """Append a human-readable entry to the sync history (newest first)."""
    with STATE_LOCK:
        state = _read_unlocked()
        history = state.get("history") or []
        history.insert(0, {"t": datetime.now().strftime("%d %b %Y %H:%M"), "msg": text})
        state["history"] = history[:20]
        _write_unlocked(state)


def mark_dirty():
    with STATE_LOCK:
        state = _read_unlocked()
        if not state.get("dirty"):
            state["dirty_since"] = time.time()
        state["dirty"] = True
        state["changed_at"] = time.time()
        _write_unlocked(state)


# ---------- notice every real data change ----------
# This works for every database engine (PostgreSQL in development, SQLite
# in the packaged app), so automatic sync is not limited to the desktop build.
def _shared(objects) -> bool:
    return any(
        hasattr(obj, "__table__") and not _is_identity_table(obj.__table__.name)
        for obj in objects
    )


@event.listens_for(Session, "before_commit")
def _before(session):
    # ``session.dirty`` also contains objects whose attributes were assigned the
    # same value they already had (e.g. the notification refresher). Treating
    # those as changes made every notification poll mark the data dirty and push
    # a new revision to Drive every 30 seconds, which caused endless revisions
    # and spurious conflicts between computers. Only real modifications count.
    if _shared(session.new) or _shared(session.deleted):
        session.info["changed"] = True
        return
    for obj in session.dirty:
        if _shared([obj]) and session.is_modified(obj, include_collections=False):
            session.info["changed"] = True
            return


@event.listens_for(Session, "after_commit")
def _after(session):
    if session.info.pop("changed", False):
        mark_dirty()


# ---------- Google HTTP (standard library only) ----------
def _call(url, token=None, data=None, headers=None, method=None, raw=False, with_headers=False, max_bytes=None):
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            limit = max_bytes if max_bytes is not None else (1024 * 1024)
            if not raw:
                body = r.read(limit + 1)
                if len(body) > limit:
                    raise RuntimeError("Google response was too large")
            else:
                chunks = bytearray()
                while True:
                    chunk = r.read(64 * 1024)
                    if not chunk:
                        break
                    chunks.extend(chunk)
                    if max_bytes is not None and len(chunks) > max_bytes:
                        raise RuntimeError("The saved data is too large")
                body = bytes(chunks)
            response_headers = {key.lower(): value for key, value in r.headers.items()}
    except urllib.error.HTTPError as e:
        detail = e.read().decode(errors="replace").strip()
        if len(detail) > 300:
            detail = detail[:300]
        raise RuntimeError(f"Google error {e.code}: {detail}" if detail else f"Google error {e.code}")
    except RuntimeError:
        raise
    except Exception:
        raise ConnectionError("offline")
    result = body if raw else (json.loads(body) if body else {})
    return (result, response_headers) if with_headers else result


def _form(url, fields):
    return _call(url, data=urllib.parse.urlencode(fields).encode(),
                 headers={"Content-Type": "application/x-www-form-urlencoded"})


def _tokens() -> dict:
    try:
        return json.loads(TOKEN_FILE.read_text())
    except Exception:
        return {}


def _access_token() -> str:
    t = _tokens()
    if not t.get("refresh_token"):
        raise RuntimeError("Google account is not connected")
    if t.get("expires_at", 0) > time.time() + 60 and t.get("access_token"):
        return t["access_token"]
    try:
        r = _form("https://oauth2.googleapis.com/token", {
            "client_id": client_id(), "client_secret": client_secret(),
            "refresh_token": t["refresh_token"], "grant_type": "refresh_token"})
    except RuntimeError as exc:
        if "invalid_grant" in str(exc):
            TOKEN_FILE.unlink(missing_ok=True)
            raise RuntimeError("Google sign-in expired. Connect your account again.") from exc
        raise
    if not r.get("access_token"):
        raise RuntimeError("Google did not return an access token")
    t["access_token"] = r["access_token"]
    t["expires_at"] = time.time() + int(r.get("expires_in", 3600))
    with TOKEN_LOCK:
        TOKEN_FILE.write_text(json.dumps(t))
    return t["access_token"]


# ---------- snapshot and restore ----------
# Every backup contains two representations of the same data:
#   data.json      portable rows (works with PostgreSQL and SQLite)
#   gst_client.db  a SQLite copy (lets older installed desktop apps restore it)
# Restoring prefers data.json, but can also read a legacy SQLite-only backup
# and load it into PostgreSQL.
def _encode(value):
    if isinstance(value, datetime):
        return {"__type": "datetime", "value": value.isoformat()}
    if isinstance(value, date):
        return {"__type": "date", "value": value.isoformat()}
    if isinstance(value, clock_time):
        return {"__type": "time", "value": value.isoformat()}
    if isinstance(value, Decimal):
        return {"__type": "decimal", "value": str(value)}
    if isinstance(value, bytes):
        return {"__type": "bytes", "value": base64.b64encode(value).decode()}
    return value


def _decode(value):
    if isinstance(value, dict) and "__type" in value:
        kind, raw = value.get("__type"), value.get("value")
        if kind == "datetime":
            return datetime.fromisoformat(raw)
        if kind == "date":
            return date.fromisoformat(raw)
        if kind == "time":
            return clock_time.fromisoformat(raw)
        if kind == "decimal":
            return Decimal(raw)
        if kind == "bytes":
            return base64.b64decode(raw)
    return value


def _read_tables() -> dict:
    tables = {}
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    with engine.connect() as conn:
        for table in _sync_tables():
            if table.name not in existing_tables:
                tables[table.name] = []
                continue
            existing_columns = {col["name"] for col in inspector.get_columns(table.name)}
            columns = [col for col in table.columns if col.name in existing_columns]
            if not columns:
                tables[table.name] = []
                continue
            rows = [dict(row) for row in conn.execute(select(*columns)).mappings().all()]
            if table.name == "documents" and not _accounts_sync_enabled():
                # Without synced users the uploader ids would dangle.
                for row in rows:
                    if "uploaded_by" in row:
                        row["uploaded_by"] = None
            if table.name == "tasks" and not _accounts_sync_enabled():
                for row in rows:
                    if "assignee_id" in row:
                        row["assignee_id"] = None
            tables[table.name] = rows
    return tables


def _write_sqlite(path: Path, tables: dict):
    """Create a standalone SQLite database containing the given rows."""
    legacy = create_engine("sqlite:///" + path.as_posix())
    try:
        Base.metadata.create_all(bind=legacy)
        with legacy.begin() as conn:
            for table in _sync_tables():
                rows = tables.get(table.name) or []
                if rows:
                    conn.execute(table.insert(), rows)
    finally:
        legacy.dispose()


def _snapshot(tmp: Path) -> Path:
    raw = _read_tables()
    encoded = {
        name: [{key: _encode(value) for key, value in row.items()} for row in rows]
        for name, rows in raw.items()
    }
    payload = {
        "format": FORMAT,
        "version": SNAPSHOT_VERSION,
        "created": datetime.now().isoformat(timespec="seconds"),
        "tables": encoded,
    }

    sqlite_copy = tmp / "gst_client.db"
    _write_sqlite(sqlite_copy, raw)

    z = tmp / "snapshot.zip"
    with zipfile.ZipFile(z, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("data.json", json.dumps(payload, ensure_ascii=False))
        zf.write(sqlite_copy, "gst_client.db")
        if UPLOADS.exists():
            for f in UPLOADS.rglob("*"):
                if f.is_file():
                    zf.write(f, "uploads/" + f.relative_to(UPLOADS).as_posix())
    return z


def _reset_sequences(conn):
    """Move PostgreSQL id sequences past the ids we just inserted."""
    if engine.dialect.name != "postgresql":
        return
    for table in SHARED_TABLES:
        pk = list(table.primary_key.columns)
        if len(pk) != 1 or not isinstance(pk[0].type, Integer):
            continue
        column = pk[0]
        max_id = conn.execute(select(func.max(column))).scalar()
        if max_id is None:
            continue
        sequence = conn.execute(
            text("SELECT pg_get_serial_sequence(:table, :column)"),
            {"table": table.name, "column": column.name},
        ).scalar()
        if sequence:
            conn.execute(
                text("SELECT setval(CAST(:sequence AS regclass), :value)"),
                {"sequence": sequence, "value": max_id},
            )


def _restore_tables(raw: dict):
    # Import sign-in accounts only when account sync is on here, or when this
    # laptop has no accounts yet (first-time Drive restore during setup).
    # Otherwise local users stay untouched and document uploaders are nulled.
    restore_users = bool(raw.get("users")) and (
        _accounts_sync_enabled() or _user_count() == 0
    )
    with engine.begin() as conn:
        for table in reversed(SHARED_TABLES):
            if table.name == "users" and not restore_users:
                continue
            conn.execute(table.delete())
        for table in SHARED_TABLES:
            if table.name == "users" and not restore_users:
                continue
            rows = raw.get(table.name) or []
            allowed = {column.name for column in table.columns}
            clean = [{key: value for key, value in row.items() if key in allowed} for row in rows]
            if table.name == "documents" and not restore_users:
                for row in clean:
                    if "uploaded_by" in row:
                        row["uploaded_by"] = None
            if table.name == "tasks" and not restore_users:
                for row in clean:
                    if "assignee_id" in row:
                        row["assignee_id"] = None
            if clean:
                keys = set().union(*(row.keys() for row in clean))
                clean = [{key: row.get(key) for key in keys} for row in clean]
                conn.execute(table.insert(), clean)
        _reset_sequences(conn)


def _restore_portable(data: dict):
    if not isinstance(data, dict) or data.get("format") != FORMAT:
        raise RuntimeError("The saved data was made by a different version of the app")
    tables = data.get("tables")
    if not isinstance(tables, dict) or "clients" not in tables:
        raise RuntimeError("The saved data is not valid")

    raw = {
        name: [{key: _decode(value) for key, value in row.items()} for row in rows]
        for name, rows in tables.items()
    }
    _restore_tables(raw)


def _validate_archive(z: zipfile.ZipFile) -> None:
    infos = z.infolist()
    if len(infos) > MAX_ZIP_ENTRIES:
        raise RuntimeError("The saved data contains too many files")
    total = 0
    for info in infos:
        name = info.filename
        if (
            not name
            or name.startswith("/")
            or "\\" in name
            or ":" in name
            or any(part == ".." for part in name.split("/"))
        ):
            raise RuntimeError("The saved data contains an unsafe file name")
        if not (name in {"data.json", "gst_client.db"} or name.startswith("uploads/")):
            raise RuntimeError("The saved data contains an unexpected file")
        if info.file_size > MAX_ZIP_FILE:
            raise RuntimeError("The saved data contains a file that is too large")
        if info.compress_size and info.file_size / info.compress_size > MAX_ZIP_RATIO:
            raise RuntimeError("The saved data has an unsafe compression ratio")
        total += info.file_size
        if total > MAX_ZIP_TOTAL:
            raise RuntimeError("The saved data is too large")


def _read_entry(z: zipfile.ZipFile, name: str) -> bytes:
    with z.open(name) as handle:
        data = handle.read(MAX_ZIP_FILE + 1)
    if len(data) > MAX_ZIP_FILE:
        raise RuntimeError("The saved data contains a file that is too large")
    return data


def _restore_legacy(z: zipfile.ZipFile, tmp: Path):
    newdb = tmp / "legacy.db"
    newdb.write_bytes(_read_entry(z, "gst_client.db"))
    source = create_engine("sqlite:///" + newdb.as_posix())
    try:
        inspector = inspect(source)
        existing = set(inspector.get_table_names())
        if "clients" not in existing:
            raise RuntimeError("The saved data is not valid")
        raw = {}
        with source.connect() as conn:
            for table in SHARED_TABLES:
                if table.name not in existing:
                    raw[table.name] = []
                    continue
                # Older backups may be missing columns that were added later.
                source_columns = {col["name"] for col in inspector.get_columns(table.name)}
                columns = [col for col in table.columns if col.name in source_columns]
                if not columns:
                    raw[table.name] = []
                    continue
                raw[table.name] = [
                    dict(row) for row in conn.execute(select(*columns)).mappings().all()
                ]
    finally:
        source.dispose()
    _restore_tables(raw)


def _extract_uploads(z: zipfile.ZipFile):
    UPLOADS.mkdir(parents=True, exist_ok=True)
    root = UPLOADS.resolve()
    for name in z.namelist():
        if name.startswith("uploads/") and not name.endswith("/"):
            target = (UPLOADS / name[len("uploads/"):]).resolve()
            if root in target.parents:
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("wb") as handle:
                    handle.write(_read_entry(z, name))


def _backup_before_restore():
    try:
        with tempfile.TemporaryDirectory() as d:
            shutil.copy2(_snapshot(Path(d)), DATA / "before-sync.zip")
    except Exception:
        pass


def _restore_backup():
    backup = DATA / "before-sync.zip"
    if not backup.exists():
        return
    with zipfile.ZipFile(backup) as z:
        _validate_archive(z)
        if "data.json" in z.namelist():
            _restore_portable(json.loads(_read_entry(z, "data.json")))


def _apply(raw: bytes):
    _backup_before_restore()
    try:
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "in.zip"
            p.write_bytes(raw)
            with zipfile.ZipFile(p) as z:
                _validate_archive(z)
                names = z.namelist()
                if "data.json" in names:
                    _restore_portable(json.loads(_read_entry(z, "data.json")))
                elif "gst_client.db" in names:
                    _restore_legacy(z, Path(d))
                else:
                    raise RuntimeError("The saved data is not valid")
                _extract_uploads(z)
    except Exception:
        _restore_backup()
        raise


# ---------- Drive file ----------
def _remote(token):
    q = urllib.parse.quote(f"name='{NAME}'")
    r = _call("https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=" + q +
              "&fields=files(id,appProperties,modifiedTime)", token=token)
    files = r.get("files") or []
    if not files:
        return None
    chosen = max(files, key=lambda f: f.get("modifiedTime") or "")
    _, headers = _call(f"https://www.googleapis.com/drive/v3/files/{chosen['id']}?fields=id",
                       token=token, with_headers=True)
    chosen["etag"] = headers.get("etag")
    return chosen


def _rev(f) -> int:
    try:
        return int(((f or {}).get("appProperties") or {}).get("revision", 0))
    except ValueError:
        return 0


def _push(token, remote, rev):
    with tempfile.TemporaryDirectory() as d:
        z = _snapshot(Path(d))
        meta = {"appProperties": {"revision": str(rev), "saved": datetime.now().isoformat(timespec="seconds")}}
        if not remote:
            meta.update(name=NAME, parents=["appDataFolder"])
        b = secrets.token_hex(12)
        body = (f"--{b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{json.dumps(meta)}\r\n"
                f"--{b}\r\nContent-Type: application/zip\r\n\r\n").encode() \
               + z.read_bytes() + f"\r\n--{b}--".encode()
        h = {"Content-Type": f"multipart/related; boundary={b}"}
        base = "https://www.googleapis.com/upload/drive/v3/files"
        try:
            if remote:
                current = _remote(token)
                if not current or current.get("id") != remote.get("id") or _rev(current) != _rev(remote):
                    raise StaleRevision()
                update_headers = {**h, "If-Match": current.get("etag") or remote.get("etag") or "*"}
                _call(f"{base}/{remote['id']}?uploadType=multipart", token=token, data=body, headers=update_headers, method="PATCH")
            else:
                _call(f"{base}?uploadType=multipart", token=token, data=body, headers=h)
        except RuntimeError as exc:
            if "Google error 412" in str(exc):
                raise StaleRevision() from exc
            raise


def _pull(token, remote, started=None):
    raw = _call(
        f"https://www.googleapis.com/drive/v3/files/{remote['id']}?alt=media",
        token=token,
        raw=True,
        max_bytes=MAX_REMOTE_BYTES,
    )
    _apply(raw)
    changed_during_pull = started is not None and _state()["changed_at"] != started
    _save(
        base_rev=_rev(remote),
        dirty=changed_during_pull,
        dirty_since=time.time() if changed_during_pull else 0,
        version=_state()["version"] + 1,
    )


def sync_now(force=None, manual=False):
    """force: None, 'drive' (take Drive data) or 'local' (overwrite Drive)."""
    if not _tokens().get("refresh_token"):
        return public_state(include_internal=True)
    with SYNC_LOCK:
        try:
            token = _access_token()
            remote = _remote(token)
            rrev, s = _rev(remote), _state()
            started = s["changed_at"]

            if force == "drive":
                if not remote:
                    raise RuntimeError("No saved data was found in this Google account")
                _pull(token, remote, started)
                _event(f"Downloaded data from Google Drive (revision {rrev})")
            elif force == "local":
                try:
                    _push(token, remote, rrev + 1)
                except StaleRevision:
                    _save(status="conflict", error="")
                    _event("Conflict — the Drive copy changed again; please choose again")
                    return public_state(include_internal=True)
                _save(base_rev=rrev + 1, dirty=False, dirty_since=0)
                _event(f"Uploaded this laptop's data to Google Drive (revision {rrev + 1})")
            elif rrev > s["base_rev"]:
                if s["dirty"]:
                    _save(status="conflict", error="")
                    if s.get("status") != "conflict":
                        _event("Conflict detected — two versions of your data exist")
                    return public_state(include_internal=True)
                _pull(token, remote, started)
                _event(f"Downloaded data from Google Drive (revision {rrev})")
            elif s["dirty"] or not remote:
                dirty_since = s.get("dirty_since") or s["changed_at"]
                quiet = time.time() - s["changed_at"]
                waiting = time.time() - dirty_since
                if not manual and quiet < 8 and waiting < 60:
                    return public_state(include_internal=True)
                try:
                    _push(token, remote, rrev + 1)
                except StaleRevision:
                    _save(status="conflict", error="")
                    _event("Conflict — the Drive copy changed again; please choose again")
                    return public_state(include_internal=True)
                if _state()["changed_at"] == started:
                    _save(base_rev=rrev + 1, dirty=False, dirty_since=0)
                else:
                    _save(base_rev=rrev + 1)
                _event(f"Uploaded changes to Google Drive (revision {rrev + 1})")
            _save(status="synced", error="", oauth_error="", last_sync=datetime.now().strftime("%d %b %Y %H:%M"))
        except ConnectionError:
            if _state().get("status") != "offline":
                _event("Offline — will retry automatically")
            _save(status="offline", error="")
        except Exception as exc:
            if _state().get("status") != "error":
                _event(f"Sync problem: {exc}")
            _save(status="error", error=str(exc))
        return public_state(include_internal=True)


def _loop():
    while True:
        try:
            sync_now()
        except Exception:
            pass
        time.sleep(30)


def start_sync():
    global SYNC_STARTED
    with STATE_LOCK:
        if SYNC_STARTED:
            return
        SYNC_STARTED = True
    threading.Thread(target=_loop, daemon=True).start()


# ---------- status ----------
def public_state(*, authenticated: bool = False, include_internal: bool = False) -> dict:
    s, t = _state(), _tokens()
    connected = bool(t.get("refresh_token"))
    result = {
        "supported": True,
        "configured": is_configured(),
        "connected": connected,
        "status": s["status"] if connected else "off",
        "pending": bool(s["dirty"]),
        "version": s["version"],
        "needs_setup": _user_count() == 0,
        "accounts_sync": _accounts_sync_enabled(),
    }
    if authenticated and connected and t.get("email"):
        result["email"] = t["email"]
    if include_internal:
        result["error"] = s.get("oauth_error") or s["error"]
        result["last_sync"] = s["last_sync"]
        result["history"] = s.get("history") or []
    return result


@public_router.get("/status")
def status(user=Depends(get_optional_user)):
    # The desktop UI (Settings and the setup "restore from Drive" screen) reads
    # ``error``/``last_sync`` from this endpoint to show whether sync is
    # working. Those fields used to be stripped here, so failures were silent.
    return public_state(authenticated=bool(user), include_internal=True)


# ---------- Google sign-in ----------
def _cleanup_pending():
    cutoff = time.time() - OAUTH_TIMEOUT
    for key, (_, created) in list(PENDING.items()):
        if created < cutoff:
            PENDING.pop(key, None)


def _start_oauth() -> str:
    if not is_configured():
        raise HTTPException(500, "Google is not configured. Add the OAuth credentials in Settings.")
    _cleanup_pending()
    verifier, state = secrets.token_urlsafe(64), secrets.token_urlsafe(16)
    PENDING[state] = (verifier, time.time())
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
        "client_id": client_id(), "redirect_uri": sync_redirect_uri(), "response_type": "code", "scope": SCOPE,
        "state": state, "code_challenge": challenge, "code_challenge_method": "S256",
        "access_type": "offline", "prompt": "consent"})
    _save(oauth_error="", status="waiting")
    webbrowser.open(url)
    return url


def _callback_page(title: str, message: str) -> str:
    return (
        "<body style='font-family:sans-serif;text-align:center;margin-top:20vh'>"
        f"<h2>{html.escape(title)}</h2><p>{html.escape(message)}</p></body>"
    )


@public_router.get("/google/callback", response_class=HTMLResponse)
def callback(code: str = "", state: str = "", error: str = ""):
    if error:
        message = "Google sign-in was rejected. Please try again."
        _save(oauth_error=message, status="error")
        return HTMLResponse(_callback_page("Connection failed", message), 400)

    pending = PENDING.pop(state, None)
    if not code or not pending:
        message = "The sign-in request expired or was already used. Try again in the app."
        _save(oauth_error=message, status="error")
        return HTMLResponse(_callback_page("Connection failed", message), 400)

    verifier, created = pending
    if time.time() - created > OAUTH_TIMEOUT:
        message = "The sign-in request expired. Try again in the app."
        _save(oauth_error=message, status="error")
        return HTMLResponse(_callback_page("Connection failed", message), 400)

    try:
        r = _form("https://oauth2.googleapis.com/token", {
            "client_id": client_id(), "client_secret": client_secret(), "code": code,
            "code_verifier": verifier, "grant_type": "authorization_code",
            "redirect_uri": sync_redirect_uri()})
        if not r.get("access_token"):
            raise RuntimeError("Google did not return an access token")
        info = _call("https://openidconnect.googleapis.com/v1/userinfo", token=r["access_token"])
    except Exception:
        message = "Could not finish Google sign-in. Please try again."
        _save(oauth_error=message, status="error")
        return HTMLResponse(_callback_page("Connection failed", message), 502)

    previous = _tokens()
    token = {
        "refresh_token": r.get("refresh_token") or previous.get("refresh_token", ""),
        "access_token": r["access_token"],
        "expires_at": time.time() + int(r.get("expires_in", 3600)),
        "email": info.get("email") or previous.get("email"),
    }
    if not token["refresh_token"]:
        message = "Google did not allow offline access. Disconnect any previous grant and try again."
        _save(oauth_error=message, status="error")
        return HTMLResponse(_callback_page("Connection failed", message), 400)

    with TOKEN_LOCK:
        TOKEN_FILE.write_text(json.dumps(token))
    _save(status="connected", error="", oauth_error="")
    if _state()["base_rev"] == 0:
        mark_dirty()
    return HTMLResponse(_callback_page(
        "Google account connected", "You can close this tab and go back to the app."
    ))


def _user_count() -> int:
    db = SessionLocal()
    try:
        return db.query(User).count()
    finally:
        db.close()


class SetupRequest(BaseModel):
    setup_token: str | None = None


def _setup_token(value: str | None, header: str | None) -> str | None:
    return value or header


def _is_local_request(request: Request) -> bool:
    host = request.client.host if request.client else ""
    return host in {"127.0.0.1", "::1", "localhost", "testclient"}


def _require_setup_auth(request: Request, value: str | None, header: str | None) -> None:
    # On the device itself (the desktop app) the setup token is redundant —
    # mirror create_first_admin: only non-local callers must present it.
    if not _is_local_request(request):
        require_setup_token(_setup_token(value, header))


class GoogleConfigRequest(BaseModel):
    setup_token: str | None = None
    client_id: str = ""
    client_secret: str = ""


@public_router.post("/setup/google-config")
def setup_google_config(
    payload: GoogleConfigRequest,
    request: Request,
    x_setup_token: str | None = Header(default=None, alias="X-Setup-Token"),
):
    """Save Google OAuth credentials during first-time setup on a new laptop.

    Without this, restore can never start on a fresh install: credentials
    live in this laptop's config file and there was no way to enter them
    before first sign-in.
    """
    if _user_count() > 0:
        raise HTTPException(403, "Already set up")
    sync_setup_token(True)
    _require_setup_auth(request, payload.setup_token, x_setup_token)
    try:
        status = save_google_config(payload.client_id, payload.client_secret)
    except ValueError as exc:
        raise HTTPException(400, str(exc)) from exc
    return {"configured": bool(status.get("configured"))}


@public_router.post("/setup/connect")
def setup_connect(
    payload: SetupRequest | None = None,
    request: Request = None,
    x_setup_token: str | None = Header(default=None, alias="X-Setup-Token"),
):
    if _user_count() > 0:
        raise HTTPException(403, "Already set up")
    sync_setup_token(True)
    _require_setup_auth(request, payload.setup_token if payload else None, x_setup_token)
    _start_oauth()
    return {"status": "waiting"}


@public_router.post("/setup/pull")
def setup_pull(
    payload: SetupRequest | None = None,
    request: Request = None,
    x_setup_token: str | None = Header(default=None, alias="X-Setup-Token"),
):
    if _user_count() > 0:
        raise HTTPException(403, "Already set up")
    sync_setup_token(True)
    _require_setup_auth(request, payload.setup_token if payload else None, x_setup_token)
    s = sync_now(force="drive", manual=True)
    if not s.get("connected"):
        raise HTTPException(400, "Google sign-in is not connected yet. Complete the Google sign-in first.")
    if s["status"] == "error":
        raise HTTPException(400, s["error"])
    if s["status"] == "offline":
        raise HTTPException(502, "No internet connection")
    return public_state()


# Admin actions
class Resolve(BaseModel):
    keep: Literal["local", "drive"]


@router.post("/connect")
def connect():
    url = _start_oauth()
    return {"status": "waiting", "url": url}


@router.post("/disconnect")
def disconnect():
    TOKEN_FILE.unlink(missing_ok=True)
    _save(base_rev=0, dirty=False, status="idle", error="", oauth_error="")
    return public_state()


@router.post("/now")
def now():
    sync_now(manual=True)
    return public_state()


@router.post("/resolve")
def resolve(data: Resolve):
    sync_now(force="drive" if data.keep == "drive" else "local", manual=True)
    return public_state()


class AccountsSyncSetting(BaseModel):
    enabled: bool


@router.post("/accounts")
def set_accounts_sync(data: AccountsSyncSetting):
    """Toggle whether sign-in accounts travel in the Drive snapshot."""
    value = "1" if data.enabled else "0"
    os.environ["SYNC_ACCOUNTS"] = value
    try:
        write_env({"SYNC_ACCOUNTS": value})
    except OSError:
        pass
    if data.enabled:
        # Push promptly so the other laptops receive the accounts.
        mark_dirty()
    return public_state(include_internal=True)