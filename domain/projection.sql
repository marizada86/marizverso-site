
-- Local same-ID logical projection, one-way; Better Auth owns login.
CREATE TABLE account_notice_receipts(
 user_id TEXT PRIMARY KEY REFERENCES site_users(id), notice_version TEXT NOT NULL, accepted_at INTEGER NOT NULL
) STRICT;
CREATE TRIGGER auth_projection_create AFTER INSERT ON auth_users BEGIN
 INSERT INTO site_users(id,display_name,email_normalized,email_verified_at,status,created_at,updated_at)
 VALUES(NEW.id,NEW.name,lower(trim(NEW.email)),CASE WHEN NEW.emailVerified THEN unixepoch()*1000 ELSE NULL END,'active',unixepoch()*1000,unixepoch()*1000);
 INSERT INTO account_notice_receipts VALUES(NEW.id,'fixture-notice-v1',unixepoch()*1000);
END;
CREATE TRIGGER auth_projection_update AFTER UPDATE OF name,email,emailVerified ON auth_users BEGIN
 UPDATE site_users SET display_name=NEW.name,email_normalized=lower(trim(NEW.email)),
 email_verified_at=CASE WHEN NOT NEW.emailVerified THEN NULL WHEN email_normalized<>lower(trim(NEW.email)) THEN unixepoch()*1000 ELSE COALESCE(email_verified_at,unixepoch()*1000) END,
 updated_at=unixepoch()*1000 WHERE id=NEW.id;
END;
