
CREATE TABLE ranking_boards (
 id TEXT PRIMARY KEY NOT NULL, game_id TEXT NOT NULL REFERENCES catalog_games(id), title TEXT NOT NULL,
 platform TEXT NOT NULL CHECK(platform='windows-x64'), scoring_method TEXT NOT NULL, compatibility_group TEXT NOT NULL,
 UNIQUE(game_id,platform,scoring_method,compatibility_group), UNIQUE(id,game_id)
) STRICT;
CREATE TABLE ranking_board_builds (
 board_id TEXT NOT NULL, game_id TEXT NOT NULL, build_id TEXT NOT NULL,
 FOREIGN KEY(board_id,game_id) REFERENCES ranking_boards(id,game_id), FOREIGN KEY(build_id,game_id) REFERENCES game_builds(id,game_id),
 PRIMARY KEY(board_id,build_id)
) STRICT;
CREATE TABLE public_rank_aliases (
 user_id TEXT PRIMARY KEY NOT NULL REFERENCES site_users(id), alias TEXT NOT NULL UNIQUE, consent_at INTEGER NOT NULL, revoked_at INTEGER
) STRICT;
CREATE TABLE game_run_results (
 id TEXT PRIMARY KEY NOT NULL, user_id TEXT NOT NULL REFERENCES site_users(id), board_id TEXT NOT NULL,
 build_id TEXT NOT NULL, source TEXT NOT NULL CHECK(source IN ('normal','playtest')),
 score INTEGER NOT NULL CHECK(score>=0), completed_at INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('submitted','verified','rejected')),
 evidence_ref TEXT NOT NULL UNIQUE, playtest_session_id TEXT,
 CHECK((source='playtest')=(playtest_session_id IS NOT NULL)),
 FOREIGN KEY(playtest_session_id,user_id,build_id) REFERENCES playtest_sessions_new(id,user_id,build_id),
 FOREIGN KEY(board_id,build_id) REFERENCES ranking_board_builds(board_id,build_id)
) STRICT;
CREATE VIEW ranking_public AS WITH scores AS (
 SELECT x.board_id,a.alias,MAX(x.score) AS score FROM game_run_results x JOIN public_rank_aliases a ON a.user_id=x.user_id JOIN site_users u ON u.id=x.user_id
 WHERE x.status='verified' AND a.revoked_at IS NULL AND u.status='active' GROUP BY x.board_id,a.alias)
 SELECT board_id,alias,score,RANK() OVER(PARTITION BY board_id ORDER BY score DESC) AS rank FROM scores;
CREATE TABLE playtest_rank_credits (
 id TEXT PRIMARY KEY NOT NULL, feedback_id TEXT NOT NULL, user_id TEXT NOT NULL, game_id TEXT NOT NULL, cycle_id TEXT NOT NULL,
 reason TEXT NOT NULL CHECK(reason IN ('useful','accepted_bug','accepted_suggestion','eligible_build')),
 points INTEGER NOT NULL, linked_build_id TEXT, awarded_at INTEGER NOT NULL, reviewer_id TEXT NOT NULL REFERENCES site_users(id),
 FOREIGN KEY(feedback_id,user_id,game_id,cycle_id) REFERENCES playtest_feedback(id,user_id,game_id,cycle_id),
 FOREIGN KEY(linked_build_id,game_id) REFERENCES game_builds(id,game_id),
 CHECK((reason='useful' AND points=1 AND linked_build_id IS NULL) OR
 (reason IN ('accepted_bug','accepted_suggestion') AND points=3 AND linked_build_id IS NULL) OR
 (reason='eligible_build' AND points=2 AND linked_build_id IS NOT NULL)),
 UNIQUE(feedback_id,reason)
) STRICT;
CREATE UNIQUE INDEX credit_one_base ON playtest_rank_credits(feedback_id) WHERE reason<>'eligible_build';
CREATE TRIGGER credit_accepted_feedback BEFORE INSERT ON playtest_rank_credits WHEN NOT EXISTS(
 SELECT 1 FROM playtest_feedback f WHERE f.id=NEW.feedback_id AND f.status='accepted')
 BEGIN SELECT RAISE(ABORT,'accepted feedback required'); END;
CREATE TRIGGER credit_released_build BEFORE INSERT ON playtest_rank_credits WHEN NEW.reason='eligible_build' AND NOT EXISTS(
 SELECT 1 FROM game_builds b WHERE b.id=NEW.linked_build_id AND b.game_id=NEW.game_id AND b.state='released')
 BEGIN SELECT RAISE(ABORT,'eligible released build required'); END;
CREATE TRIGGER credit_no_update BEFORE UPDATE ON playtest_rank_credits BEGIN SELECT RAISE(ABORT,'credit immutable'); END;
CREATE TRIGGER credit_no_delete BEFORE DELETE ON playtest_rank_credits BEGIN SELECT RAISE(ABORT,'credit immutable'); END;
CREATE VIEW ranking_playtest_private AS WITH scores AS (
 SELECT c.game_id,c.cycle_id,c.user_id,SUM(c.points) AS points FROM playtest_rank_credits c JOIN active_playtesters p ON p.user_id=c.user_id GROUP BY c.game_id,c.cycle_id,c.user_id)
 SELECT game_id,cycle_id,user_id,points,RANK() OVER(PARTITION BY game_id,cycle_id ORDER BY points DESC) AS rank FROM scores;
