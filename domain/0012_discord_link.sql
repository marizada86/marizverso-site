-- SPEC-DISCORD-DOTINHA-20261203 (PLAN-DOTA86-034 r2, B-C): vínculo conta Marizverso <-> Discord do Dotinha86.
-- Só o ID e o nome do Discord. Um Discord por conta e uma conta por Discord. Apagar a conta apaga o vínculo.
-- role_granted_at NULL = vínculo reservado, mas o cargo ainda não foi confirmado (a página não mostra "vinculado").
CREATE TABLE discord_links(
 user_id TEXT PRIMARY KEY NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
 discord_id TEXT NOT NULL UNIQUE CHECK(length(discord_id) BETWEEN 17 AND 20 AND discord_id NOT GLOB '*[^0-9]*'),
 discord_name TEXT NOT NULL CHECK(length(discord_name) BETWEEN 1 AND 80),
 linked_at INTEGER NOT NULL,
 role_granted_at INTEGER
) STRICT;
-- Estado temporário do OAuth (10 min, uso único), preso à sessão que o abriu. O state é guardado só como hash.
CREATE TABLE discord_oauth_flows(
 state_hash TEXT PRIMARY KEY NOT NULL,
 session_id TEXT NOT NULL REFERENCES auth_sessions(id) ON DELETE CASCADE,
 user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
 verifier TEXT NOT NULL,
 lang TEXT NOT NULL CHECK(lang IN ('pt','en')),
 expires_at INTEGER NOT NULL
) STRICT;
