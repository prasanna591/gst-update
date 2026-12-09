import json
import os
import re
import stat
import subprocess
import sys
from pathlib import Path

from dotenv import dotenv_values, load_dotenv

FROZEN = getattr(sys, "frozen", False)
_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _windows_sid() -> str | None:
    try:
        output = subprocess.run(
            ["whoami", "/user"],
            capture_output=True,
            text=True,
            check=True,
            timeout=10,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    for line in output.splitlines():
        if "S-1-" in line:
            return line.strip().split()[-1]
    return None


def restrict_path(path: Path) -> None:
    if not path.exists():
        return
    if os.name == "nt":
        try:
            sid = _windows_sid()
            if not sid:
                return
            rights = "(OI)(CI)F" if path.is_dir() else "F"
            subprocess.run(
                ["icacls", str(path), "/inheritance:r", "/grant:r", f"*{sid}:{rights}"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                check=False,
                timeout=10,
            )
        except (OSError, subprocess.SubprocessError):
            pass
    else:
        try:
            mode = stat.S_IRUSR | stat.S_IWUSR
            if path.is_dir():
                mode |= stat.S_IXUSR
            path.chmod(mode)
        except OSError:
            pass


def user_config_dir() -> Path:
    if os.name == "nt":
        base = os.getenv("APPDATA") or str(Path.home())
        folder = Path(base) / "GSTClientApp"
    else:
        folder = Path.home() / ".gstclientapp"
    folder.mkdir(parents=True, exist_ok=True)
    restrict_path(folder)
    return folder


def config_path() -> Path:
    primary = user_config_dir() / ".env"
    legacy = Path.home() / ".gstclientapp" / ".env"
    if not primary.exists() and legacy.exists():
        restrict_path(legacy)
        return legacy
    if not primary.exists():
        primary.touch()
    restrict_path(primary)
    return primary


def _packaged_env_candidates() -> list[Path]:
    if not FROZEN:
        return []
    exe_dir = Path(sys.executable).resolve().parent
    roots = [exe_dir, exe_dir.parent, exe_dir.parent.parent]
    bundle = getattr(sys, "_MEIPASS", None)
    if bundle:
        roots.append(Path(bundle))
    candidates: list[Path] = []
    for root in roots:
        candidates.extend((root / ".env", root / "resources" / ".env", root / "backend" / ".env"))
    return candidates


def write_env(updates: dict, path: Path | None = None, overwrite: bool = True) -> Path:
    target = path or config_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    restrict_path(target.parent)
    existing = dict(dotenv_values(target)) if target.exists() else {}
    for key, value in updates.items():
        if not isinstance(key, str) or not _KEY_RE.fullmatch(key):
            continue
        text = str(value)
        if "\x00" in text:
            continue
        if overwrite or key not in existing:
            existing[key] = text
    temp = target.with_name(target.name + ".tmp")
    with temp.open("w", encoding="utf-8", newline="\n") as handle:
        if os.name != "nt":
            os.chmod(temp, stat.S_IRUSR | stat.S_IWUSR)
        for key, value in existing.items():
            if _KEY_RE.fullmatch(key):
                handle.write(f"{key}={json.dumps(str(value), ensure_ascii=True)}\n")
    os.replace(temp, target)
    restrict_path(target)
    return target


def load_user_env() -> Path:
    path = config_path()
    if FROZEN:
        for source in _packaged_env_candidates():
            try:
                if not source.is_file():
                    continue
                values = dotenv_values(source)
                if values:
                    write_env(
                        {key: value for key, value in values.items() if value is not None},
                        path=path,
                        overwrite=False,
                    )
                source.unlink(missing_ok=True)
            except (OSError, ValueError):
                continue
    load_dotenv(path, override=False)
    return path
