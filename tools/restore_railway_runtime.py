"""Restore private runtime files into a NEW empty volume directory.
Dry run by default. No PostgreSQL writes; use storage_backup_safe separately.
"""
import argparse
import json
import os
from pathlib import Path
import shutil
from storage_backup_safe import verify

NAMES = ("members.json", "lesson_access.json", "attempts_runtime.json",
         "practice-race.sqlite3", "dynamic-practice.sqlite3")

def restore_runtime(backup, target, apply=False):
    backup, target = Path(backup).resolve(), Path(target).resolve()
    manifest = verify(backup)
    if target == backup or backup in target.parents or target in backup.parents:
        raise ValueError("Source and target must be separate")
    required = {"members.json", "lesson_access.json"}
    names = [n for n in NAMES if n in manifest["files"]]
    if not required.issubset(names):
        raise ValueError("Missing required private data")
    if target.exists() and (not target.is_dir() or any(target.iterdir())):
        raise ValueError("Target must be an empty directory")
    for n in names:
        if n.endswith(".json"):
            json.loads((backup / n).read_text(encoding="utf-8"))
    if apply:
        target.mkdir(mode=0o700, parents=True, exist_ok=True)
        for n in names:
            with (target / n).open("xb") as dest, (backup / n).open("rb") as src:
                shutil.copyfileobj(src, dest)
            (target / n).chmod(0o600)
    return {"applied": apply, "files": names, "missing": [n for n in NAMES if n not in names]}

if __name__ == "__main__":
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--backup", required=True)
    p.add_argument("--target", required=True)
    p.add_argument("--apply", action="store_true")
    a = p.parse_args()
    print(json.dumps(restore_runtime(a.backup, a.target, a.apply), indent=2))
