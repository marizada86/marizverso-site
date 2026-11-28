
CREATE TABLE site_users (
 id TEXT PRIMARY KEY NOT NULL, display_name TEXT NOT NULL CHECK(length(trim(display_name))>0),
 email_normalized TEXT NOT NULL UNIQUE CHECK(email_normalized=lower(trim(email_normalized)) AND length(email_normalized)>0),
 email_verified_at INTEGER, status TEXT NOT NULL CHECK(status IN ('active','disabled','closed')),
 created_at INTEGER NOT NULL CHECK(created_at>=0), updated_at INTEGER NOT NULL CHECK(updated_at>=created_at)
) STRICT;
CREATE TABLE site_identity_links (
 provider TEXT NOT NULL CHECK(provider IN ('credential','google')), provider_subject TEXT NOT NULL,
 user_id TEXT NOT NULL REFERENCES site_users(id), linked_at INTEGER NOT NULL,
 PRIMARY KEY(provider,provider_subject), UNIQUE(user_id,provider)
) STRICT;
CREATE TABLE site_role_grants (
 id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES site_users(id),
 role TEXT NOT NULL CHECK(role IN ('staff','admin','finance','ruth_moderator','playtest_reviewer')),
 granted_by TEXT REFERENCES site_users(id), granted_at INTEGER NOT NULL,
 revoked_at INTEGER, CHECK(revoked_at IS NULL OR revoked_at>=granted_at)
) STRICT;
CREATE UNIQUE INDEX role_active_unique ON site_role_grants(user_id,role) WHERE revoked_at IS NULL;
CREATE TABLE audit_events (
 id TEXT PRIMARY KEY NOT NULL, actor_id TEXT REFERENCES site_users(id), action TEXT NOT NULL,
 subject_type TEXT NOT NULL, subject_id TEXT NOT NULL, occurred_at INTEGER NOT NULL,
 correlation_id TEXT NOT NULL UNIQUE, result TEXT NOT NULL CHECK(result IN ('accepted','denied','failed'))
) STRICT;
CREATE TRIGGER audit_no_update BEFORE UPDATE ON audit_events BEGIN SELECT RAISE(ABORT,'audit immutable'); END;
CREATE TRIGGER audit_no_delete BEFORE DELETE ON audit_events BEGIN SELECT RAISE(ABORT,'audit immutable'); END;
CREATE VIEW active_role_grants AS SELECT g.user_id,g.role FROM site_role_grants g JOIN site_users u ON u.id=g.user_id WHERE g.revoked_at IS NULL AND u.status='active' AND u.email_verified_at IS NOT NULL;

CREATE TRIGGER user_id_immutable BEFORE UPDATE OF id ON site_users WHEN NEW.id<>OLD.id BEGIN SELECT RAISE(ABORT,'identity key immutable'); END;
