-- V57: add recovery requests and audited atomic device transfer. No existing rows removed.
CREATE TABLE IF NOT EXISTS vip_recovery (
 id TEXT PRIMARY KEY,
 vip_id TEXT NOT NULL REFERENCES vip_codes(id),
 old_hash TEXT NOT NULL,
 new_hash TEXT NOT NULL,
 new_label TEXT NOT NULL,
 code_hash TEXT NOT NULL,
 created INTEGER NOT NULL,
 expires INTEGER NOT NULL,
 approved_at INTEGER,
 CHECK(old_hash<>new_hash)
);
CREATE UNIQUE INDEX IF NOT EXISTS vip_recovery_pending ON vip_recovery(vip_id) WHERE approved_at IS NULL;
CREATE TRIGGER IF NOT EXISTS vip_recovery_approve_v57
BEFORE UPDATE OF approved_at ON vip_recovery
WHEN OLD.approved_at IS NULL AND NEW.approved_at IS NOT NULL
BEGIN
 SELECT CASE WHEN NEW.approved_at>=OLD.expires OR NOT EXISTS (
 SELECT 1 FROM vip_codes v JOIN vip_devices b ON b.vip_id=v.id
 WHERE v.id=OLD.vip_id AND v.code_hash=OLD.code_hash AND v.revoked=0
 AND v.expires>NEW.approved_at AND b.device_hash=OLD.old_hash
 ) THEN RAISE(ABORT,'stale recovery') END;
 SELECT CASE WHEN EXISTS (SELECT 1 FROM vip_devices WHERE device_hash=OLD.new_hash)
 THEN RAISE(ABORT,'target already bound') END;
 UPDATE vip_devices SET device_hash=OLD.new_hash, device_label=OLD.new_label,
 bound_at=NEW.approved_at,last_seen=NEW.approved_at WHERE vip_id=OLD.vip_id;
 DELETE FROM vip_device_sessions WHERE vip_id=OLD.vip_id;
 DELETE FROM sessions WHERE vip_id=OLD.vip_id;
END;
