import importlib.util
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("backup_safe",
    Path(__file__).resolve().parents[1] / "tools" / "storage_backup_safe.py")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

class BackupTests(unittest.TestCase):
    def test_backup_and_tamper(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            root.mkdir()
            (root / "members.json").write_text(json.dumps({"members": []}))
            race = root / "race.sqlite3"
            with closing(sqlite3.connect(race)) as conn, conn:
                conn.execute("CREATE TABLE sample (id INTEGER PRIMARY KEY)")
                conn.execute("INSERT INTO sample VALUES (1)")
            out = Path(tmp) / "backup"
            report = mod.backup(root, out, race)
            self.assertIn("members.json", report["files"])
            self.assertIn("attempts_runtime.json", report["missing"])
            self.assertEqual(mod.verify(out), report)
            with closing(sqlite3.connect(out / "practice-race.sqlite3")) as conn:
                self.assertEqual(conn.execute("SELECT id FROM sample").fetchall(), [(1,)])
            with self.assertRaises(ValueError):
                mod.restore_postgres(out)
            (out / "members.json").write_text("changed")
            with self.assertRaises(ValueError):
                mod.verify(out)

    def test_no_repo_backup_or_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "repo"
            root.mkdir()
            with self.assertRaises(ValueError):
                mod.backup(root, root / "backup", root / "missing.db")
            out = Path(tmp) / "existing"
            out.mkdir()
            with self.assertRaises(FileExistsError):
                mod.backup(root, out, root / "missing.db")

    def test_restore_dry_run_no_write(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            dump = out / "postgres.dump"
            dump.write_bytes(b"fake archive")
            (out / "manifest.json").write_text(json.dumps({
                "files": {"postgres.dump": mod.digest(dump)}, "missing": []}))
            with patch.object(mod.subprocess, "run") as run:
                self.assertIn("no database changes", mod.restore_postgres(out))
                self.assertEqual(run.call_count, 1)
                self.assertIn("--list", run.call_args.args[0])

if __name__ == "__main__":
    unittest.main()
