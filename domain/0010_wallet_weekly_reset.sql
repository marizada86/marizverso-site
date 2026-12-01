-- Weekly Marizete renewal while Marizverso is in testing (rc6b; PLAN-MZ-FECHAMENTO-20261201 B-W).
-- The ledger stays immutable: each renewal is ONE 'adjustment' entry (reference weekly-reset:<user>:<week>), so a repeated
-- or concurrent attempt can never credit twice. These tables only record that a week was applied and which app already
-- showed the notice.
CREATE TABLE wallet_weekly_resets(
 user_id TEXT NOT NULL REFERENCES site_users(id),
 week TEXT NOT NULL CHECK(week GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
 ledger_id TEXT REFERENCES wallet_ledger(id),
 previous_balance INTEGER NOT NULL CHECK(previous_balance>=0),
 balance_after INTEGER NOT NULL CHECK(balance_after>=0),
 applied_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,week)
) STRICT;
CREATE TABLE wallet_reset_notices(
 user_id TEXT NOT NULL REFERENCES site_users(id),
 client TEXT NOT NULL CHECK(client IN ('site','ruth','dota86')),
 week TEXT NOT NULL,
 seen_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,client,week),
 FOREIGN KEY(user_id,week) REFERENCES wallet_weekly_resets(user_id,week)
) STRICT;
