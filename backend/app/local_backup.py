import shutil
import sqlite3
import tempfile
import zipfile
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from app.auth import require_admin
from app.database import engine
from app.sync import UPLOADS, mark_dirty

router = APIRouter(prefix="/api/backup", tags=["Backup"], dependencies=[Depends(require_admin)])

MAX_RESTORE_BYTES = 300 * 1024 * 1024


def _sqlite_backup_to(dest: Path) -> None:
    """Consistent copy of the live SQLite database via the backup API."""
    src = sqlite3.connect(engine.url.database)
    try:
        with sqlite3.connect(dest) as dst:
            src.backup(dst)
    finally:
        src.close()


@router.get("/download")
def download_backup():
    tmp = Path(tempfile.mkdtemp(prefix="gst-backup-"))
    db_copy = tmp / "gst_client.db"
    _sqlite_backup_to(db_copy)
    archive = tmp / "gst-backup.zip"
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(db_copy, "gst_client.db")
        if UPLOADS.exists():
            for f in UPLOADS.rglob("*"):
                if f.is_file():
                    zf.write(f, "uploads/" + f.relative_to(UPLOADS).as_posix())
    return FileResponse(
        archive,
        media_type="application/zip",
        filename="gst-office-backup.zip",
        background=BackgroundTask(shutil.rmtree, tmp, True),
    )


@router.post("/restore")
async def restore_backup(file: UploadFile = File(...)):
    if engine.dialect.name != "sqlite" or not engine.url.database:
        raise HTTPException(400, "Local restore is available for the desktop (SQLite) database only")

    tmp = Path(tempfile.mkdtemp(prefix="gst-restore-"))
    archive = tmp / "upload.zip"
    try:
        size = 0
        with archive.open("wb") as out:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_RESTORE_BYTES:
                    raise HTTPException(413, "Backup file is too large (max 300 MB)")
                out.write(chunk)

        with zipfile.ZipFile(archive) as zf:
            names = zf.namelist()
            if "gst_client.db" not in names:
                raise HTTPException(400, "This file is not a GST Office backup (gst_client.db missing)")
            for name in names:
                target = (tmp / name).resolve()
                if not str(target).startswith(str(tmp.resolve())):
                    raise HTTPException(400, "Backup contains an unsafe path")
            with zipfile.ZipFile(archive) as zf2:
                for name in names:
                    if name == "gst_client.db" or (name.startswith("uploads/") and not name.endswith("/")):
                        zf2.extract(name, tmp)
            staged_db = tmp / "gst_client.db"
            # Sanity: restored DB must at least have a clients table.
            probe = sqlite3.connect(staged_db)
            try:
                found = probe.execute(
                    "SELECT name FROM sqlite_master WHERE type='table' AND name='clients'"
                ).fetchone()
            finally:
                probe.close()
            if not found:
                raise HTTPException(400, "The backup database does not look valid")

            # Swap the live database contents, then replace uploads.
            engine.dispose()
            src = sqlite3.connect(staged_db)
            try:
                with sqlite3.connect(engine.url.database) as dst:
                    src.backup(dst)
            finally:
                src.close()

            if UPLOADS.exists():
                shutil.rmtree(UPLOADS)
            extracted = tmp / "uploads"
            if extracted.exists():
                shutil.copytree(extracted, UPLOADS)
            else:
                UPLOADS.mkdir(parents=True, exist_ok=True)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    mark_dirty()
    return {"status": "restored"}
