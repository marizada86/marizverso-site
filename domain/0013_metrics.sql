-- PLAN-MZ-PENDENCIAS-20261203 B-006b (contrato metrics/v1): só agregados diários por jogo e ambiente.
CREATE TABLE metrics_snapshots(
 game_id TEXT NOT NULL,
 env TEXT NOT NULL CHECK(env IN ('dev','staging','prod')),
 day TEXT NOT NULL,
 data_epoch TEXT,
 partial INTEGER NOT NULL DEFAULT 0 CHECK(partial IN (0,1)),
 generated_at INTEGER NOT NULL,
 received_at INTEGER NOT NULL,
 payload TEXT NOT NULL,
 PRIMARY KEY(game_id,env,day)
) STRICT;
CREATE TABLE metrics_collector_runs(
 id INTEGER PRIMARY KEY,
 game_id TEXT NOT NULL,
 env TEXT NOT NULL,
 day TEXT NOT NULL,
 started_at INTEGER NOT NULL,
 ok INTEGER NOT NULL CHECK(ok IN (0,1)),
 code TEXT
) STRICT;
