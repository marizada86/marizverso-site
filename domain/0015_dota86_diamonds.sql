-- Conversão de Marizetes em Diamantes do Dotinha86 (PLAN-DOTA86-073). Na tabela de intenções só mudam as travas:
-- entra o produto dota86_diamonds, com quantidade de 1 a 32767. As 7 colunas ficam iguais, porque a versão anterior
-- da Central grava nesta tabela por posição e precisa continuar funcionando numa volta. A origem de cada conversão
-- fica numa tabela à parte, que a versão anterior ignora.
PRAGMA defer_foreign_keys=ON;
CREATE TEMP TABLE dota86_intents_copy AS SELECT * FROM dota86_purchase_intents;
DROP TABLE dota86_purchase_intents;
CREATE TABLE dota86_purchase_intents(
 id TEXT PRIMARY KEY NOT NULL,
 subject TEXT NOT NULL REFERENCES site_users(id),
 product TEXT NOT NULL CHECK(product IN ('dota86_vip','dota86_vip_3m','dota86_vip_6m','dota86_vip_12m','dota86_diamonds') OR product GLOB 'dota86_perk_*'),
 quantity INTEGER NOT NULL CHECK(quantity=1 OR (product='dota86_diamonds' AND quantity BETWEEN 1 AND 32767)),
 fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 expires INTEGER NOT NULL,
 created INTEGER NOT NULL
) STRICT;
INSERT INTO dota86_purchase_intents SELECT id,subject,product,quantity,fingerprint,expires,created FROM dota86_intents_copy;
DROP TABLE dota86_intents_copy;
CREATE TABLE dota86_conversion_funding(
 intent_id TEXT PRIMARY KEY NOT NULL REFERENCES dota86_purchase_intents(id),
 funding TEXT NOT NULL CHECK(funding IN ('sandbox','paid'))
) STRICT;
