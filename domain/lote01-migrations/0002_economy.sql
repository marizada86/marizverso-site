
CREATE TABLE catalog_products (
 id TEXT PRIMARY KEY NOT NULL, sku TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('game','character','campaign','seat','support')),
 status TEXT NOT NULL CHECK(status IN ('draft','active','retired'))
) STRICT;
CREATE TABLE wallet_accounts (user_id TEXT PRIMARY KEY NOT NULL REFERENCES site_users(id), created_at INTEGER NOT NULL) STRICT;
CREATE TABLE wallet_ledger (
 id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES wallet_accounts(user_id),
 delta INTEGER NOT NULL CHECK(delta<>0 AND abs(delta)<=1000000000),
 source TEXT NOT NULL CHECK(source IN ('payment','support','purchase','refund','adjustment')),
 reference TEXT NOT NULL UNIQUE, actor_id TEXT REFERENCES site_users(id),
 occurred_at INTEGER NOT NULL, receipt_id TEXT UNIQUE REFERENCES payment_receipts(id), reverses_id TEXT UNIQUE REFERENCES wallet_ledger(id),
 CHECK((source='payment')=(receipt_id IS NOT NULL)),
 CHECK((source='refund' AND reverses_id IS NOT NULL) OR (source<>'refund' AND reverses_id IS NULL)),
 CHECK((source='purchase' AND delta<0) OR (source IN ('payment','support','refund') AND delta>0) OR source='adjustment')
) STRICT;
CREATE VIEW wallet_balances AS SELECT w.user_id,COALESCE(SUM(l.delta),0) AS balance FROM wallet_accounts w LEFT JOIN wallet_ledger l ON l.user_id=w.user_id GROUP BY w.user_id;
CREATE TRIGGER ledger_nonnegative BEFORE INSERT ON wallet_ledger
WHEN NEW.delta<0 AND COALESCE((SELECT balance FROM wallet_balances WHERE user_id=NEW.user_id),0)+NEW.delta<0
BEGIN SELECT RAISE(ABORT,'insufficient balance'); END;
CREATE TRIGGER refund_same_purchase BEFORE INSERT ON wallet_ledger WHEN NEW.reverses_id IS NOT NULL
AND NOT EXISTS(SELECT 1 FROM wallet_ledger l WHERE l.id=NEW.reverses_id AND l.user_id=NEW.user_id AND l.source='purchase' AND l.delta=-NEW.delta)
BEGIN SELECT RAISE(ABORT,'invalid refund reference'); END;
CREATE TRIGGER ledger_no_update BEFORE UPDATE ON wallet_ledger BEGIN SELECT RAISE(ABORT,'ledger immutable'); END;
CREATE TRIGGER ledger_no_delete BEFORE DELETE ON wallet_ledger BEGIN SELECT RAISE(ABORT,'ledger immutable'); END;
CREATE TABLE payment_receipts (
 id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES site_users(id),
 provider TEXT NOT NULL, provider_reference TEXT NOT NULL, amount_minor INTEGER NOT NULL CHECK(amount_minor>0),
 currency TEXT NOT NULL CHECK(length(currency)=3 AND currency=upper(currency)),
 status TEXT NOT NULL CHECK(status IN ('pending','confirmed','failed','refunded')), confirmed_at INTEGER,
 CHECK(status NOT IN ('confirmed','refunded') OR confirmed_at IS NOT NULL),
 UNIQUE(provider,provider_reference)
) STRICT;
CREATE TRIGGER ledger_confirmed_receipt BEFORE INSERT ON wallet_ledger WHEN NEW.source='payment' AND NOT EXISTS(
 SELECT 1 FROM payment_receipts p WHERE p.id=NEW.receipt_id AND p.user_id=NEW.user_id AND p.status='confirmed')
 BEGIN SELECT RAISE(ABORT,'payment receipt not confirmed'); END;
CREATE TABLE purchases (
 id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES site_users(id),
 product_id TEXT NOT NULL REFERENCES catalog_products(id), price_units INTEGER NOT NULL CHECK(price_units>0),
 ledger_id TEXT NOT NULL UNIQUE REFERENCES wallet_ledger(id), created_at INTEGER NOT NULL,
 UNIQUE(id,user_id,product_id)
) STRICT;
CREATE TRIGGER purchase_matching_ledger BEFORE INSERT ON purchases WHEN NOT EXISTS(
 SELECT 1 FROM wallet_ledger l WHERE l.id=NEW.ledger_id AND l.user_id=NEW.user_id AND l.delta=-NEW.price_units AND l.source='purchase')
 BEGIN SELECT RAISE(ABORT,'purchase must match debit'); END;
CREATE TABLE entitlements (
 id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES site_users(id), product_id TEXT NOT NULL REFERENCES catalog_products(id),
 purchase_id TEXT, source TEXT NOT NULL CHECK(source IN ('purchase','external','staff')),
 granted_at INTEGER NOT NULL, revoked_at INTEGER, CHECK(revoked_at IS NULL OR revoked_at>=granted_at),
 CHECK((source='purchase' AND purchase_id IS NOT NULL) OR (source<>'purchase' AND purchase_id IS NULL)),
 FOREIGN KEY(purchase_id,user_id,product_id) REFERENCES purchases(id,user_id,product_id)
) STRICT;
CREATE UNIQUE INDEX entitlement_active_unique ON entitlements(user_id,product_id) WHERE revoked_at IS NULL;
