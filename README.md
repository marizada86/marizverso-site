# Marizverso 2.0 — Central

Base canônica do Marizverso 2.0 (decisão D6, 2026-11-28): candidato do workspace.

Origem verificada: código idêntico (203 arquivos) ao da imagem QA `marizverso-10b-qa-central:local-r6-candidate`
(sha256 do tar a5002250221240947c14c41ccf699e34438bda7ee11f2b3cb6546e6663bcb9a1), que roda em dev.marizverso.com.
Montado a partir de `Marizverso-2.0-Lote10B-Ruth-Provisionamento-r4` + patch r5 (`initialize-qa-admin.mjs`)
+ patch r6 (`domain/account-lab.mjs`, `site.mjs`).

O site atual (raiz do repositório) continua intacto nesta branch até o cutover (B-005).
Ruth vive no repositório próprio em `apps/ruth`.
