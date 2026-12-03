"""Offline backup and restore preparation. Never run automatically at startup.
Use a private directory outside Git. PostgreSQL credentials via standard PG* env.
"""
import argparse
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess

FILES = ("members.json", "lesson_access.json", "attempts_runtime.json",
         "bank_index.json")

def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def backup(root, out, race_db, postgres=False):
    root, out = Path(root).resolve(), Path(out).resolve()
    if out == root or root in out.parents:
        raise ValueError("Backup must be outside the source repository")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    missing = []
    for name in FILES:
        src = root / name
        if not src.is_file():
            missing.append(name)
            continue
        shutil.copyfile(src, out / name)
        (out / name).chmod(0o600)
    source = Path(race_db).resolve()
    if source.is_file():
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as src:
            dest = sqlite3.connect(out / "practice-race.sqlite3")
            try:
                src.backup(dest)
                if dest.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise RuntimeError("SQLite integrity check failed")
            finally:
                dest.close()
        (out / "practice-race.sqlite3").chmod(0o600)
    else:
        missing.append("practice-race.sqlite3")
    # Dynamic practice tokens are stored in a separate SQLite database.
    dynamic = root / "dynamic-practice.sqlite3"
    if not dynamic.is_file():
        dynamic = root / "data" / "dynamic-practice.sqlite3"
    if dynamic.is_file():
        with closing(sqlite3.connect(dynamic.resolve().as_uri() + "?mode=ro", uri=True)) as src:
            with closing(sqlite3.connect(out / "dynamic-practice.sqlite3")) as dest:
                src.backup(dest)
                if dest.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise RuntimeError("Dynamic practice SQLite integrity check failed")
        (out / "dynamic-practice.sqlite3").chmod(0o600)
    else:
        missing.append("dynamic-practice.sqlite3")
    if postgres:
        if not os.getenv("PGDATABASE") or not os.getenv("PGHOST"):
            raise ValueError("Set PGHOST and PGDATABASE explicitly")
        subprocess.run(["pg_dump", "--format=custom", "--no-owner",
                        "--no-privileges", "--file", str(out / "postgres.dump")],
                       check=True)
        (out / "postgres.dump").chmod(0o600)
        subprocess.run(["pg_restore", "--list", str(out / "postgres.dump")],
                       check=True, stdout=subprocess.DEVNULL)
    else:
        missing.append("postgres.dump (not requested)")
    manifest = {"files": {p.name: digest(p) for p in sorted(out.iterdir())},
                "missing": missing}
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    (out / "manifest.json").chmod(0o600)
    return manifest

def verify(out):
    out = Path(out).resolve()
    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    for name, expected in manifest["files"].items():
        if Path(name).name != name or not (out / name).is_file():
            raise ValueError("Missing or invalid backup entry")
        if digest(out / name) != expected:
            raise ValueError("Checksum mismatch: " + name)
    return manifest

def restore_postgres(out, apply=False):
    out = Path(out).resolve()
    manifest = verify(out)
    if "postgres.dump" not in manifest["files"]:
        raise ValueError("PostgreSQL dump not present")
    dump = str(out / "postgres.dump")
    subprocess.run(["pg_restore", "--list", dump], check=True,
                   stdout=subprocess.DEVNULL)
    if not apply:
        return "Archive verified; no database changes"
    if not os.getenv("PGHOST") or not os.getenv("PGDATABASE"):
        raise ValueError("Set destination PGHOST and PGDATABASE")
    count = subprocess.check_output(["psql", "-X", "-A", "-t", "-v",
        "ON_ERROR_STOP=1", "-c",
        "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace "
        "WHERE n.nspname NOT IN ('pg_catalog','information_schema') "
        "AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN ('r','p','v','m','S','f')"],
        text=True).strip()
    if count != "0":
        raise RuntimeError("Destination must be a new empty database")
    subprocess.run(["pg_restore", "--dbname", os.environ["PGDATABASE"],
                    "--single-transaction", "--exit-on-error", "--no-owner",
                    "--no-privileges", dump], check=True)
    return "Restore committed; compare source and destination before switching"

def main():
    os.umask(0o077)
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("backup")
    b.add_argument("--root", required=True)
    b.add_argument("--out", required=True)
    b.add_argument("--race-db", required=True)
    b.add_argument("--postgres", action="store_true")
    v = sub.add_parser("verify")
    v.add_argument("--out", required=True)
    r = sub.add_parser("restore-postgres")
    r.add_argument("--out", required=True)
    r.add_argument("--apply-to-empty-target", action="store_true")
    a = p.parse_args()
    if a.cmd == "backup":
        print(json.dumps(backup(a.root, a.out, a.race_db, a.postgres), indent=2))
    elif a.cmd == "verify":
        print(json.dumps(verify(a.out), indent=2))
    else:
        print(restore_postgres(a.out, a.apply_to_empty_target))

if __name__ == "__main__":
    main()
