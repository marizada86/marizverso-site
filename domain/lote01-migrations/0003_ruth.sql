
CREATE TABLE ruth_campaigns (
 id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL REFERENCES site_users(id), name TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('active','archived')), seats INTEGER NOT NULL CHECK(seats>=4),
 created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE ruth_campaign_members (
 campaign_id TEXT NOT NULL REFERENCES ruth_campaigns(id), user_id TEXT NOT NULL REFERENCES site_users(id),
 role TEXT NOT NULL CHECK(role IN ('owner','gm','player','observer')), joined_at INTEGER NOT NULL, removed_at INTEGER,
 CHECK(removed_at IS NULL OR removed_at>=joined_at), PRIMARY KEY(campaign_id,user_id)
) STRICT;
CREATE UNIQUE INDEX campaign_owner_unique ON ruth_campaign_members(campaign_id) WHERE role='owner' AND removed_at IS NULL;
CREATE TRIGGER campaign_member_owner BEFORE INSERT ON ruth_campaign_members WHEN
 (NEW.role='owner')<>(NEW.user_id=(SELECT owner_id FROM ruth_campaigns WHERE id=NEW.campaign_id))
 BEGIN SELECT RAISE(ABORT,'campaign owner mismatch'); END;
CREATE TRIGGER campaign_member_seats BEFORE INSERT ON ruth_campaign_members WHEN NEW.removed_at IS NULL AND
 (SELECT count(*) FROM ruth_campaign_members WHERE campaign_id=NEW.campaign_id AND removed_at IS NULL)>=(SELECT seats FROM ruth_campaigns WHERE id=NEW.campaign_id)
 BEGIN SELECT RAISE(ABORT,'campaign capacity'); END;
CREATE TABLE ruth_character_sheets (
 id TEXT PRIMARY KEY NOT NULL, campaign_id TEXT NOT NULL, member_id TEXT NOT NULL, name TEXT NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('active','archived')), system_key TEXT NOT NULL, created_at INTEGER NOT NULL,
 FOREIGN KEY(campaign_id,member_id) REFERENCES ruth_campaign_members(campaign_id,user_id)
) STRICT;
CREATE TABLE ruth_sheet_revisions (
 sheet_id TEXT NOT NULL REFERENCES ruth_character_sheets(id), revision INTEGER NOT NULL CHECK(revision>0),
 author_id TEXT NOT NULL REFERENCES site_users(id), payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
 created_at INTEGER NOT NULL, PRIMARY KEY(sheet_id,revision)
) STRICT;

CREATE TRIGGER campaign_autocreate_owner AFTER INSERT ON ruth_campaigns BEGIN
 INSERT INTO ruth_campaign_members(campaign_id,user_id,role,joined_at) VALUES(NEW.id,NEW.owner_id,'owner',NEW.created_at);
END;
CREATE TRIGGER campaign_owner_fixed BEFORE UPDATE OF owner_id ON ruth_campaigns WHEN NEW.owner_id<>OLD.owner_id BEGIN SELECT RAISE(ABORT,'owner transfer needs separate workflow'); END;
CREATE TRIGGER campaign_member_update BEFORE UPDATE ON ruth_campaign_members WHEN
 NEW.campaign_id<>OLD.campaign_id OR NEW.user_id<>OLD.user_id OR
 ((NEW.role='owner')<>(NEW.user_id=(SELECT owner_id FROM ruth_campaigns WHERE id=NEW.campaign_id))) OR
 (NEW.role='owner' AND NEW.removed_at IS NOT NULL)
 BEGIN SELECT RAISE(ABORT,'invalid membership change'); END;
CREATE TRIGGER campaign_member_restore_capacity BEFORE UPDATE ON ruth_campaign_members WHEN OLD.removed_at IS NOT NULL AND NEW.removed_at IS NULL AND
 (SELECT count(*) FROM ruth_campaign_members WHERE campaign_id=NEW.campaign_id AND removed_at IS NULL)>=(SELECT seats FROM ruth_campaigns WHERE id=NEW.campaign_id)
 BEGIN SELECT RAISE(ABORT,'campaign capacity'); END;
CREATE TRIGGER campaign_seats_floor BEFORE UPDATE OF seats ON ruth_campaigns WHEN NEW.seats<(SELECT count(*) FROM ruth_campaign_members WHERE campaign_id=NEW.id AND removed_at IS NULL)
 BEGIN SELECT RAISE(ABORT,'campaign capacity'); END;
CREATE TRIGGER campaign_owner_no_delete BEFORE DELETE ON ruth_campaign_members WHEN OLD.role='owner'
 BEGIN SELECT RAISE(ABORT,'owner required'); END;
CREATE TRIGGER sheet_active_member BEFORE INSERT ON ruth_character_sheets WHEN NOT EXISTS(
 SELECT 1 FROM ruth_campaign_members m WHERE m.campaign_id=NEW.campaign_id AND m.user_id=NEW.member_id AND m.removed_at IS NULL)
 BEGIN SELECT RAISE(ABORT,'active member required'); END;
CREATE TRIGGER sheet_revision_sequence BEFORE INSERT ON ruth_sheet_revisions WHEN NEW.revision<>COALESCE((SELECT max(revision) FROM ruth_sheet_revisions WHERE sheet_id=NEW.sheet_id),0)+1
 BEGIN SELECT RAISE(ABORT,'revision sequence'); END;
CREATE TRIGGER sheet_revision_no_update BEFORE UPDATE ON ruth_sheet_revisions BEGIN SELECT RAISE(ABORT,'revision immutable'); END;
CREATE TRIGGER sheet_revision_no_delete BEFORE DELETE ON ruth_sheet_revisions BEGIN SELECT RAISE(ABORT,'revision immutable'); END;
