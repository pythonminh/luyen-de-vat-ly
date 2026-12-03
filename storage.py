"""Private runtime paths. No automatic copying of public repository account files."""
import os
from pathlib import Path
import tempfile

ROOT = Path(__file__).resolve().parent
PRIVATE = bool(os.getenv("APP_DATA_DIR"))
DATA = Path(os.getenv("APP_DATA_DIR") or ROOT / "data").resolve()

def runtime_path(name, default=None):
    if Path(name).name != name:
        raise ValueError("Invalid runtime filename")
    return DATA / name if PRIVATE else Path(default or DATA / name)

def validate_private_storage():
    if os.getenv("REQUIRE_PRIVATE_DATA") != "1":
        return
    if not PRIVATE or DATA == ROOT or ROOT in DATA.parents:
        raise RuntimeError("Configure a private APP_DATA_DIR outside the application")
    if not DATA.is_dir():
        raise RuntimeError("Mount and restore private data before starting")
    for name in ("members.json", "lesson_access.json"):
        p = DATA / name
        if not p.is_file():
            raise RuntimeError("Restore private runtime files before starting: " + name)
        import json
        d = json.loads(p.read_text(encoding="utf-8"))
        if not isinstance(d, dict) or (name == "members.json" and not isinstance(d.get("members"), list)):
            raise RuntimeError("Invalid restored data: " + name)

def atomic_write(path, raw):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".write-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(raw)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)
