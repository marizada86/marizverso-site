-- Melhorias do Dotinha86 por 1 Marizete (PLAN-DOTA86-038). A intenção só aceitava os produtos da assinatura.
-- O CHECK aceita a família dota86_perk_*; quem decide o que está à venda (e o preço) é PRICES no código.
-- SQLite não altera CHECK: a tabela é recriada com o mesmo nome. dota86_wallet_purchases aponta para ela, então a
-- conferência da chave estrangeira fica para o fim da transação e as linhas voltam por inserção.
PRAGMA defer_foreign_keys=ON;
CREATE TEMP TABLE dota86_intents_copy AS SELECT * FROM dota86_purchase_intents;
DROP TABLE dota86_purchase_intents;
CREATE TABLE dota86_purchase_intents(
 id TEXT PRIMARY KEY NOT NULL,
 subject TEXT NOT NULL REFERENCES site_users(id),
 product TEXT NOT NULL CHECK(product IN ('dota86_vip','dota86_vip_3m','dota86_vip_6m','dota86_vip_12m') OR product GLOB 'dota86_perk_*'),
 quantity INTEGER NOT NULL CHECK(quantity=1),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 expires INTEGER NOT NULL,
 created INTEGER NOT NULL
) STRICT;
INSERT INTO dota86_purchase_intents SELECT id,subject,product,quantity,fingerprint,expires,created FROM dota86_intents_copy;
DROP TABLE dota86_intents_copy;
