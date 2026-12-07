import sqlite3
from pathlib import Path
from contextlib import contextmanager
import json

SCHEMA="""
CREATE TABLE IF NOT EXISTS questions(id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS exams(code TEXT PRIMARY KEY,title TEXT NOT NULL, questions TEXT NOT NULL, duration INTEGER NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS attempts(token TEXT PRIMARY KEY,code TEXT NOT NULL REFERENCES exams(code),name TEXT NOT NULL, class_name TEXT NOT NULL, started REAL NOT NULL, submitted REAL, answers TEXT, score REAL);
"""
@contextmanager
def connect(path):
    db=sqlite3.connect(path,timeout=20)
    db.row_factory=sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback();raise
    finally:db.close()

def init(path):
    Path(path).parent.mkdir(parents=True,exist_ok=True)
    with connect(path) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.executescript(SCHEMA)

def import_rows(path,rows):
    with connect(path) as db:
        db.executemany("INSERT INTO questions VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",[(q["id"],json.dumps(q,ensure_ascii=False)) for q in rows])

def backup(path,target):
    if Path(target).exists():raise ValueError("Backup already exists")
    with connect(path) as source:
        with connect(target) as dest:
            source.backup(dest)
            if dest.execute("PRAGMA integrity_check").fetchone()[0]!="ok":raise RuntimeError("Backup failed")
