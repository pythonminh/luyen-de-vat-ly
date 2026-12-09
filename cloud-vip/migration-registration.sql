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
