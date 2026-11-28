
CREATE TABLE catalog_games (
 id TEXT PRIMARY KEY NOT NULL, product_id TEXT NOT NULL UNIQUE REFERENCES catalog_products(id), slug TEXT NOT NULL UNIQUE
) STRICT;
CREATE TABLE game_builds (
 id TEXT PRIMARY KEY NOT NULL, game_id TEXT NOT NULL REFERENCES catalog_games(id),
 version TEXT NOT NULL, platform TEXT NOT NULL CHECK(platform='windows-x64'),
 channel TEXT NOT NULL CHECK(channel IN ('public','playtest')), state TEXT NOT NULL CHECK(state IN ('draft','released','withdrawn')),
 artifact_sha256 TEXT NOT NULL CHECK(length(artifact_sha256)=64 AND artifact_sha256 NOT GLOB '*[^0-9a-f]*'),
 artifact_bytes INTEGER NOT NULL CHECK(artifact_bytes>0), released_at INTEGER,
 CHECK(state<>'released' OR released_at IS NOT NULL), UNIQUE(game_id,version,platform,channel), UNIQUE(id,game_id)
) STRICT;
CREATE TABLE playtest_applications (
 id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL UNIQUE REFERENCES site_users(id),
 status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','revoked')),
 notice_version TEXT NOT NULL, consent_at INTEGER NOT NULL, updated_at INTEGER NOT NULL CHECK(updated_at>=consent_at),
 decided_by TEXT REFERENCES site_users(id), decided_at INTEGER,
 CHECK((status='pending' AND decided_at IS NULL AND decided_by IS NULL) OR
 (status<>'pending' AND decided_at IS NOT NULL AND decided_by IS NOT NULL))
) STRICT;
CREATE TABLE playtest_decisions (
 id TEXT PRIMARY KEY NOT NULL, application_id TEXT NOT NULL REFERENCES playtest_applications(id),
 prior_status TEXT NOT NULL CHECK(prior_status IN ('pending','approved','rejected','revoked')),
 next_status TEXT NOT NULL CHECK(next_status IN ('pending','approved','rejected','revoked')),
 reviewer_id TEXT NOT NULL REFERENCES site_users(id), decided_at INTEGER NOT NULL, reason_code TEXT NOT NULL,
 CHECK(prior_status<>next_status)
) STRICT;
CREATE VIEW active_playtesters AS SELECT a.user_id,a.id AS application_id FROM playtest_applications a JOIN site_users u ON u.id=a.user_id WHERE a.status='approved' AND u.status='active' AND u.email_verified_at IS NOT NULL;
CREATE VIEW playtest_build_access AS SELECT t.user_id,b.id AS build_id,b.game_id FROM active_playtesters t CROSS JOIN game_builds b WHERE b.channel='playtest' AND b.state='released';
CREATE TABLE playtest_cycles (
 id TEXT PRIMARY KEY NOT NULL, game_id TEXT NOT NULL REFERENCES catalog_games(id), name TEXT NOT NULL,
 starts_at INTEGER NOT NULL, ends_at INTEGER NOT NULL CHECK(ends_at>starts_at), UNIQUE(id,game_id)
) STRICT;
CREATE TABLE playtest_tasks (
 id TEXT PRIMARY KEY NOT NULL, cycle_id TEXT NOT NULL, game_id TEXT NOT NULL, title TEXT NOT NULL,
 FOREIGN KEY(cycle_id,game_id) REFERENCES playtest_cycles(id,game_id), UNIQUE(id,game_id,cycle_id)
) STRICT;
CREATE TABLE playtest_sessions_new (
 id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES site_users(id),
 build_id TEXT NOT NULL, game_id TEXT NOT NULL, cycle_id TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER,
 state TEXT NOT NULL CHECK(state IN ('started','completed','aborted')), CHECK(ended_at IS NULL OR ended_at>=started_at),
 CHECK((state='started')=(ended_at IS NULL)),
 FOREIGN KEY(build_id,game_id) REFERENCES game_builds(id,game_id),
 FOREIGN KEY(cycle_id,game_id) REFERENCES playtest_cycles(id,game_id), UNIQUE(id,user_id,game_id,cycle_id), UNIQUE(id,user_id,build_id)
) STRICT;
CREATE TRIGGER playtest_session_eligible BEFORE INSERT ON playtest_sessions_new WHEN NOT EXISTS(
 SELECT 1 FROM playtest_build_access v WHERE v.user_id=NEW.user_id AND v.build_id=NEW.build_id)
 BEGIN SELECT RAISE(ABORT,'playtester and released build required'); END;
CREATE TABLE playtest_feedback (
 id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, user_id TEXT NOT NULL, game_id TEXT NOT NULL, cycle_id TEXT NOT NULL,
 task_id TEXT, kind TEXT NOT NULL CHECK(kind IN ('bug','suggestion','general')), status TEXT NOT NULL CHECK(status IN ('submitted','accepted','rejected')),
 body TEXT NOT NULL, submitted_at INTEGER NOT NULL, reviewer_id TEXT REFERENCES site_users(id), reviewed_at INTEGER,
 CHECK((status='submitted' AND reviewer_id IS NULL AND reviewed_at IS NULL) OR (status<>'submitted' AND reviewer_id IS NOT NULL AND reviewed_at IS NOT NULL)),
 FOREIGN KEY(session_id,user_id,game_id,cycle_id) REFERENCES playtest_sessions_new(id,user_id,game_id,cycle_id),
 FOREIGN KEY(task_id,game_id,cycle_id) REFERENCES playtest_tasks(id,game_id,cycle_id), UNIQUE(id,user_id,game_id,cycle_id)
) STRICT;
CREATE TABLE playtest_audio_metadata (
 id TEXT PRIMARY KEY NOT NULL, feedback_id TEXT NOT NULL REFERENCES playtest_feedback(id),
 consent_at INTEGER NOT NULL, object_ref TEXT NOT NULL UNIQUE, mime TEXT NOT NULL CHECK(mime IN ('audio/wav','audio/mpeg','audio/mp4','audio/webm','audio/ogg')),
 bytes INTEGER NOT NULL CHECK(bytes>0), duration_ms INTEGER NOT NULL CHECK(duration_ms>0),
 retention_until INTEGER NOT NULL CHECK(retention_until>consent_at),
 state TEXT NOT NULL CHECK(state IN ('retained','deleted')), deleted_at INTEGER,
 CHECK((state='deleted')=(deleted_at IS NOT NULL)), CHECK(deleted_at IS NULL OR deleted_at>=consent_at)
) STRICT;
