# Safe storage and cost optimisation — review only

This branch is not approved for production. Do not merge or deploy until the
backup, migration and integration checks below are complete.

## Findings and scope
- Render has multiple web services using this repository. `wsgi.py` is an alias
  for `app.py`; this is evidence of possible duplicate compute, not proof of
  duplicate data or configuration.
- `practice_records.py` uses PostgreSQL for practice attempts.
- `practice_race.py` uses SQLite; `race_archive.py` / `race_history.py` implement
  encrypted remote race snapshots. Preserve the existing archive and its key.
- `admin_manager.py` stores runtime attempts in a JSON file. Membership modules
  and the main app also use JSON/GitHub. A local clone alone is not a backup of
  runtime files.
- The repository is public. Treat member files and historical Git objects as
  potentially sensitive. Do not commit backups or student data. Audit access,
  existing history, password recovery code and rotate affected secrets when
  necessary. The new session-key guard does not migrate passwords or remove old
  reversible password fields. Do not enable it or rotate keys before checking
  compatibility with existing sessions and encrypted records.
- This branch intentionally leaves current membership and race data formats,
  routes and database schema unchanged. No connection pooling, cross-store
  migration or automatic replay of locally stored attempts is included yet.
- The PostgreSQL retry cooldown is per process; it does not guarantee durable
  writes during an outage.

## Backup before any configuration changes

1. Resolve Render billing suspension separately. Confirm actual invoice amount.
2. Inventory each service's environment variable NAMES, database targets, disk
   mounts and runtime files without copying secret values into GitHub. Inspect
   old service and archive data before retiring any service.
3. Temporarily stop writes in a planned maintenance window, then run the backup
   utility on a trusted machine that can read the actual runtime files and
   connect to the source PostgreSQL. Use the appropriate PostgreSQL client
   version (pg_dump must support the source server version).
4. Set standard libpq variables privately (PGHOST, PGPORT, PGDATABASE, PGUSER,
   PGPASSFILE, PGSSLMODE as appropriate). Do not put credentials in commands,
   shell history, screenshots or this repository.
5. Example (replace all example paths with actual paths):

```sh
python tools/storage_backup_safe.py backup --root /actual/runtime/root --race-db /actual/runtime/race.sqlite3 --out /private/backups/2026-12-03 --postgres
python tools/storage_backup_safe.py verify --out /private/backups/2026-12-03
python tools/storage_backup_safe.py restore-postgres --out /private/backups/2026-12-03
```

The last command is dry-run/archive inspection, not a database restore.
Missing files appear in the manifest; a successful checksum verification is
not a proof of completeness. Save each service's data separately. Also preserve
the encrypted archive branch, key, any other discovered files and the relevant
configuration in a private, access-controlled backup. JSON copies are not
transactionally consistent with PostgreSQL or SQLite unless writes are stopped.
The backup output contains sensitive information; protect it with encryption at
rest and restricted permissions (including Windows ACLs where applicable).

## Restore and migration checklist

- Provision a separate empty staging PostgreSQL only after cost approval.
- Point libpq variables to staging, not production. Verify host and database
  manually before running the explicit restore command:
  `python tools/storage_backup_safe.py restore-postgres --out /private/backups/2026-12-03 --apply-to-empty-target`.
- Compare schemas, row counts, primary keys, sample records and aggregate scores
  against the source, using read-only checks. Verify SQLite and JSON separately.
- Validate login, permissions, admin, practice completion, exam/race history,
  archive decryption, device restrictions and handling of database outages.
- Plan a separate reviewed schema and reconciliation for consolidating JSON and
  SQLite into PostgreSQL if appropriate. Do not assume IDs or user names can be
  merged without conflicts. This utility does not do that consolidation.
- Keep original stores intact until acceptance and rollback are verified.
- Measure peak memory and request latency before changing Gunicorn worker
  settings or instance plan. Retire redundant services only after checking
  redirects, QR links, data, environment configuration and usage.
- No merge, deploy, service deletion, billing changes or database writes are
  authorised by this document.

## Local tests

```sh
python -W error::ResourceWarning -m unittest discover -s tests -p test_storage_backup_safe.py -v
```

Synthetic tests check file/SQLite backups, checksum mismatch, destination
protection and the dry-run path using a mocked PostgreSQL command. A real
PostgreSQL backup/restore and full application regression test are still needed.
