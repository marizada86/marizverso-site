
CREATE TABLE catalog_fixture_prices (
 product_id TEXT PRIMARY KEY REFERENCES catalog_products(id),
 price_units INTEGER NOT NULL CHECK(price_units>=0)
) STRICT;
CREATE TABLE support_intents (
 user_id TEXT NOT NULL REFERENCES site_users(id),
 request_ref TEXT NOT NULL,
 receipt_id TEXT NOT NULL UNIQUE REFERENCES payment_receipts(id),
 PRIMARY KEY(user_id,request_ref)
) STRICT;
CREATE TABLE wallet_order_receipts (
 user_id TEXT NOT NULL REFERENCES site_users(id),
 request_ref TEXT NOT NULL,
 product_id TEXT NOT NULL REFERENCES catalog_products(id),
 entitlement_id TEXT NOT NULL REFERENCES entitlements(id),
 purchase_id TEXT REFERENCES purchases(id),
 campaign_id TEXT REFERENCES ruth_campaigns(id),
 PRIMARY KEY(user_id,request_ref)
) STRICT;
CREATE TABLE catalog_free_claims (
 user_id TEXT NOT NULL REFERENCES site_users(id),product_id TEXT NOT NULL REFERENCES catalog_products(id),
 entitlement_id TEXT NOT NULL UNIQUE REFERENCES entitlements(id),claimed_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,product_id)
) STRICT;
CREATE TABLE ruth_campaign_entitlement_links (
 campaign_id TEXT PRIMARY KEY REFERENCES ruth_campaigns(id),
 user_id TEXT NOT NULL REFERENCES site_users(id),
 product_id TEXT NOT NULL REFERENCES catalog_products(id),
 entitlement_id TEXT NOT NULL UNIQUE REFERENCES entitlements(id),
 purchase_id TEXT NOT NULL UNIQUE,
 FOREIGN KEY(purchase_id,user_id,product_id) REFERENCES purchases(id,user_id,product_id)
) STRICT;
