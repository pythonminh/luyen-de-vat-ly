CREATE TABLE IF NOT EXISTS vip_codes (id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, vip_id TEXT NOT NULL REFERENCES vip_codes(id), expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_vip ON sessions(vip_id);
CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, answer TEXT NOT NULL, solution TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS vip_devices (vip_id TEXT PRIMARY KEY REFERENCES vip_codes(id),device_hash TEXT NOT NULL UNIQUE,device_label TEXT NOT NULL DEFAULT '',bound_at INTEGER NOT NULL,last_seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS vip_device_sessions (token_hash TEXT PRIMARY KEY,vip_id TEXT NOT NULL REFERENCES vip_codes(id),device_hash TEXT NOT NULL,expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS vip_device_sessions_vip ON vip_device_sessions(vip_id);
CREATE INDEX IF NOT EXISTS vip_device_sessions_expiry ON vip_device_sessions(expires);

CREATE TABLE IF NOT EXISTS vip_phones (vip_id TEXT PRIMARY KEY REFERENCES vip_codes(id), phone TEXT NOT NULL UNIQUE);

CREATE TABLE IF NOT EXISTS vip_phones (vip_id TEXT PRIMARY KEY REFERENCES vip_codes(id), phone TEXT NOT NULL UNIQUE);
CREATE TABLE IF NOT EXISTS vip_requests (
 id TEXT PRIMARY KEY,
 device_hash TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL,
 phone TEXT NOT NULL,
 device_label TEXT NOT NULL,
 created INTEGER NOT NULL,
 expires INTEGER NOT NULL,
 approved_vip_id TEXT REFERENCES vip_codes(id)
);
