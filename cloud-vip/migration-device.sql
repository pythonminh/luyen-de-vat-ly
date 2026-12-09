CREATE TABLE IF NOT EXISTS vip_devices (vip_id TEXT PRIMARY KEY REFERENCES vip_codes(id),device_hash TEXT NOT NULL UNIQUE,device_label TEXT NOT NULL DEFAULT '',bound_at INTEGER NOT NULL,last_seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS vip_device_sessions (token_hash TEXT PRIMARY KEY,vip_id TEXT NOT NULL REFERENCES vip_codes(id),device_hash TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS vip_device_sessions_vip ON vip_device_sessions(vip_id);
CREATE INDEX IF NOT EXISTS vip_device_sessions_expiry ON vip_device_sessions(expires);
