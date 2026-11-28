-- Ruth wallet protocol (port of base A platform-economy/ruth-purchases onto the L1 ledger).
-- Debits and compensations live only in wallet_ledger; these tables hold protocol state.
CREATE TABLE ruth_wallet_provision(
 id INTEGER PRIMARY KEY CHECK(id=1),
 actor_id TEXT NOT NULL REFERENCES site_users(id),
 state TEXT NOT NULL CHECK(state IN ('pending','completed','review_required')),
 resource TEXT NOT NULL,
 ruth_client_id TEXT,
 introspection_client_id TEXT,
 introspection_secret TEXT,
 projector_secret_hash TEXT CHECK(projector_secret_hash IS NULL OR length(projector_secret_hash)=64),
 updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE ruth_purchase_intents(
 id TEXT PRIMARY KEY NOT NULL,
 campaign_id TEXT NOT NULL,
 subject TEXT NOT NULL REFERENCES site_users(id),
 product TEXT NOT NULL CHECK(product IN ('campaign','seat')),
 expected_version INTEGER NOT NULL CHECK(expected_version>=0),
 name TEXT NOT NULL,
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 expires INTEGER NOT NULL,
 created INTEGER NOT NULL,
 UNIQUE(campaign_id,product,expected_version)
) STRICT;
CREATE TABLE ruth_wallet_rights(
 campaign_id TEXT PRIMARY KEY NOT NULL,
 entitlement_id TEXT NOT NULL UNIQUE,
 owner_id TEXT NOT NULL REFERENCES site_users(id),
 name TEXT NOT NULL,
 seats INTEGER NOT NULL CHECK(seats>=0),
 version INTEGER NOT NULL CHECK(version>=1),
 state TEXT NOT NULL CHECK(state IN ('active','void'))
) STRICT;
CREATE TABLE ruth_wallet_purchases(
 id TEXT PRIMARY KEY NOT NULL,
 intent_id TEXT NOT NULL UNIQUE REFERENCES ruth_purchase_intents(id),
 user_id TEXT NOT NULL REFERENCES site_users(id),
 campaign_id TEXT NOT NULL,
 expected_version INTEGER NOT NULL,
 version INTEGER NOT NULL,
 seats INTEGER NOT NULL,
 entitlement_id TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 debit_id TEXT NOT NULL UNIQUE REFERENCES wallet_ledger(id),
 state TEXT NOT NULL CHECK(state IN ('pending_delivery','delivered','void_pending','compensated')),
 created INTEGER NOT NULL,
 updated INTEGER NOT NULL
) STRICT;
CREATE TABLE ruth_wallet_outbox(
 id TEXT PRIMARY KEY NOT NULL,
 purchase_id TEXT NOT NULL UNIQUE REFERENCES ruth_wallet_purchases(id),
 version INTEGER NOT NULL,
 lease_until INTEGER NOT NULL DEFAULT 0,
 acknowledged INTEGER NOT NULL DEFAULT 0 CHECK(acknowledged IN (0,1))
) STRICT;
CREATE TABLE ruth_wallet_idempotency(
 user_id TEXT NOT NULL REFERENCES site_users(id),
 key TEXT NOT NULL,
 intent_id TEXT NOT NULL,
 purchase_id TEXT NOT NULL REFERENCES ruth_wallet_purchases(id),
 PRIMARY KEY(user_id,key)
) STRICT;
CREATE TABLE ruth_wallet_events(
 id TEXT PRIMARY KEY NOT NULL,
 user_id TEXT NOT NULL REFERENCES site_users(id),
 purchase_id TEXT NOT NULL,
 state TEXT NOT NULL,
 created INTEGER NOT NULL
) STRICT;
CREATE TABLE admin_credit_requests(
 actor_id TEXT NOT NULL REFERENCES site_users(id),
 request_ref TEXT NOT NULL,
 ledger_id TEXT NOT NULL UNIQUE REFERENCES wallet_ledger(id),
 PRIMARY KEY(actor_id,request_ref)
) STRICT;
