-- Dota86 wallet protocol (rc6b; PLAN-MZ-FECHAMENTO-20261201 B-D1). Mirrors 0008_ruth_wallet.sql for the Dota86 contract
-- (SPEC-DOTA86-006): intent -> confirmation -> outbox -> delivery. Debits and compensations live only in wallet_ledger.
CREATE TABLE dota86_wallet_provision(
 id INTEGER PRIMARY KEY CHECK(id=1),
 actor_id TEXT NOT NULL REFERENCES site_users(id),
 state TEXT NOT NULL CHECK(state IN ('pending','completed','review_required')),
 introspection_client_id TEXT,
 introspection_secret TEXT,
 projector_secret_hash TEXT CHECK(projector_secret_hash IS NULL OR length(projector_secret_hash)=64),
 updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE dota86_purchase_intents(
 id TEXT PRIMARY KEY NOT NULL,
 subject TEXT NOT NULL REFERENCES site_users(id),
 product TEXT NOT NULL CHECK(product IN ('dota86_vip','dota86_vip_3m','dota86_vip_6m','dota86_vip_12m')),
 quantity INTEGER NOT NULL CHECK(quantity=1),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 expires INTEGER NOT NULL,
 created INTEGER NOT NULL
) STRICT;
CREATE TABLE dota86_wallet_purchases(
 id TEXT PRIMARY KEY NOT NULL,
 intent_id TEXT NOT NULL UNIQUE REFERENCES dota86_purchase_intents(id),
 user_id TEXT NOT NULL REFERENCES site_users(id),
 product TEXT NOT NULL,
 quantity INTEGER NOT NULL,
 fingerprint TEXT NOT NULL,
 debit_id TEXT NOT NULL UNIQUE REFERENCES wallet_ledger(id),
 state TEXT NOT NULL CHECK(state IN ('pending_delivery','delivered','void_pending','compensated')),
 created INTEGER NOT NULL,
 updated INTEGER NOT NULL
) STRICT;
CREATE TABLE dota86_wallet_outbox(
 id TEXT PRIMARY KEY NOT NULL,
 purchase_id TEXT NOT NULL UNIQUE REFERENCES dota86_wallet_purchases(id),
 lease_until INTEGER NOT NULL DEFAULT 0,
 acknowledged INTEGER NOT NULL DEFAULT 0 CHECK(acknowledged IN (0,1))
) STRICT;
CREATE TABLE dota86_wallet_idempotency(
 user_id TEXT NOT NULL REFERENCES site_users(id),
 key TEXT NOT NULL,
 intent_id TEXT NOT NULL,
 purchase_id TEXT NOT NULL REFERENCES dota86_wallet_purchases(id),
 PRIMARY KEY(user_id,key)
) STRICT;
CREATE TABLE dota86_wallet_events(
 id TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL REFERENCES site_users(id),
 purchase_id TEXT NOT NULL,
 state TEXT NOT NULL,
 created INTEGER NOT NULL
) STRICT;
