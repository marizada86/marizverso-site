
-- Local laboratory only: targeted invitation associated with central identity.
CREATE TABLE ruth_local_invites (
 id TEXT PRIMARY KEY NOT NULL,
 campaign_id TEXT NOT NULL REFERENCES ruth_campaigns(id),
 target_user_id TEXT NOT NULL REFERENCES site_users(id),
 issuer_id TEXT NOT NULL REFERENCES site_users(id),
 status TEXT NOT NULL CHECK(status IN ('pending','accepted','revoked')),
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at),
 resolved_at INTEGER,
 CHECK((status='pending')=(resolved_at IS NULL)),
 CHECK(resolved_at IS NULL OR resolved_at>=created_at)
) STRICT;
CREATE UNIQUE INDEX ruth_invite_pending_unique ON ruth_local_invites(campaign_id,target_user_id) WHERE status='pending';
