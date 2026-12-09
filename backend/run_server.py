import faulthandler
import multiprocessing
import os
from pathlib import Path

import uvicorn

from app.main import app


def _rotate_log(path: Path, max_bytes: int = 5 * 1024 * 1024) -> None:
    try:
        if not path.exists() or path.stat().st_size <= max_bytes:
            return
        old = path.with_suffix(path.suffix + ".old")
        if old.exists():
            old.unlink()
        path.replace(old)
    except OSError:
        pass


if __name__ == "__main__":
    multiprocessing.freeze_support()
    fault_path = Path(os.getenv("APPDATA") or Path.home()) / "GSTClientApp" / "backend_fault.log"
    fault_path.parent.mkdir(parents=True, exist_ok=True)
    _rotate_log(fault_path)
    fault_file = fault_path.open("a", encoding="utf-8")
    faulthandler.enable(file=fault_file, all_threads=True)
    uvicorn.run(app, host="127.0.0.1", port=8077, log_level="info")