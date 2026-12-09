import base64
import json
import string

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from app.auth import require_admin
from app.database import data_dir

FILE = data_dir() / "branding.json"
DEFAULTS = {"name": "GST Office", "tagline": "Client management system", "logo": ""}
ALLOWED = {
    "image/png": b"\x89PNG\r\n\x1a\n",
    "image/jpeg": b"\xff\xd8\xff",
    "image/gif": b"GIF",
    "image/webp": b"RIFF",
}
BASE64_ALPHABET = set(string.ascii_letters + string.digits + "+/=")
MAX_LOGO_BYTES = 2 * 1024 * 1024
MAX_DATA_URL = (MAX_LOGO_BYTES + 2) // 3 * 4 + 128

public_router = APIRouter(prefix="/api/branding", tags=["Branding"])
router = APIRouter(prefix="/api/branding", tags=["Branding"])


class BrandingIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    tagline: str = Field(max_length=120)


def read_branding() -> dict:
    result = dict(DEFAULTS)
    try:
        raw = json.loads(FILE.read_text())
        if isinstance(raw, dict):
            for key in DEFAULTS:
                if key in raw and isinstance(raw[key], str):
                    result[key] = raw[key]
    except Exception:
        pass
    return result


def write_branding(data: dict) -> dict:
    current = read_branding()
    current.update({key: value for key, value in data.items() if key in DEFAULTS})
    FILE.write_text(json.dumps(current))
    return current


def safe_logo(value: str) -> str:
    if not isinstance(value, str) or not value or len(value) > MAX_DATA_URL:
        return ""
    header, separator, payload = value.partition(",")
    if not separator or not header.startswith("data:") or not header.endswith(";base64"):
        return ""
    mime = header[len("data:"):-len(";base64")].lower()
    if mime not in ALLOWED or header != f"data:{mime};base64":
        return ""
    if not payload or len(payload) % 4 or not set(payload).issubset(BASE64_ALPHABET):
        return ""
    try:
        raw = base64.b64decode(payload, validate=True)
    except ValueError:
        return ""
    if not raw or len(raw) > MAX_LOGO_BYTES or not raw.startswith(ALLOWED[mime]):
        return ""
    if mime == "image/webp" and raw[8:12] != b"WEBP":
        return ""
    if mime == "image/gif" and raw[3:6] not in {b"87a", b"89a"}:
        return ""
    if base64.b64encode(raw).decode("ascii") != payload:
        return ""
    return value


@public_router.get("")
def get_branding():
    return read_branding()


@router.put("")
def update_branding(data: BrandingIn, user=Depends(require_admin)):
    return write_branding({"name": data.name.strip(), "tagline": data.tagline.strip()})


@router.post("/logo")
async def upload_logo(file: UploadFile = File(...), user=Depends(require_admin)):
    chunks = []
    size = 0
    while chunk := await file.read(64 * 1024):
        size += len(chunk)
        if size > MAX_LOGO_BYTES:
            raise HTTPException(status_code=413, detail="The logo must be under 2 MB.")
        chunks.append(chunk)
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in ALLOWED:
        raise HTTPException(status_code=400, detail="Upload a PNG, JPEG, GIF or WebP image under 2 MB.")
    data_url = f"data:{content_type};base64,{base64.b64encode(b''.join(chunks)).decode('ascii')}"
    if not safe_logo(data_url):
        raise HTTPException(status_code=400, detail="Upload a valid PNG, JPEG, GIF or WebP image under 2 MB.")
    return write_branding({"logo": data_url})


@router.delete("/logo")
def remove_logo(user=Depends(require_admin)):
    return write_branding({"logo": ""})
