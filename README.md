# Marizverso 2.0 — Central

Base canônica do Marizverso 2.0 (decisão D6, 2026-11-28): candidato do workspace.

Origem verificada: código idêntico (203 arquivos) ao da imagem QA `marizverso-10b-qa-central:local-r6-candidate`
(sha256 do tar a5002250221240947c14c41ccf699e34438bda7ee11f2b3cb6546e6663bcb9a1), que roda em dev.marizverso.com.
Montado a partir de `Marizverso-2.0-Lote10B-Ruth-Provisionamento-r4` + patch r5 (`initialize-qa-admin.mjs`)
+ patch r6 (`domain/account-lab.mjs`, `site.mjs`).

O site atual (raiz do repositório) continua intacto nesta branch até o cutover (B-005).
Ruth vive no repositório próprio em `apps/ruth`.

## Discord do Dotinha86 (SPEC-DISCORD-DOTINHA-20261203)

Página `/discord/dotinha`: liga a conta ao Discord (escopo `identify`) e dá o cargo `Membro`. Sem bot ligado.

- `MZ_DISCORD_FILE`: caminho de um JSON só legível pelo serviço, apenas em staging/produção:
  `{"client_id":"…","client_secret":"…","bot_token":"…","guild_id":"1577995172740988938","invite_url":"https://discord.gg/…"}`
  (`invite_url` pode ser `null`). Sem a variável, a página e o callback respondem 404.
- Redirect no Developer Portal, na aplicação do `client_id`: `<origem>/api/auth/discord/callback`.
- O bot precisa de Gerenciar Cargos e do cargo dele acima de `Membro`.
- Excluir ou desativar uma conta: antes, tirar o cargo `Membro` no Discord (a tabela apaga em cascata e o ID se perde).
- Testes: `node verify-discord-link.mjs` (Discord simulado; exige `data/` sem o banco de staging).

## Diamantes do Dotinha86 (SPEC-DOTA86-DIAMANTES-20261207)

Conversão de Marizetes em Diamantes, 1 para 1, só de ida. A Central debita e comprova; o saldo de Diamantes é do jogo.

- `MZ_DOTA86_DIAMONDS=1` liga a conversão. Sem a variável ela fica desligada: a cotação de `dota86_diamonds` é recusada.
  Só vale com `MZ_DOTA86_WALLET_ENABLED=1`.
- Origem do saldo: só pagamento real é "pago". O ambiente de teste consome apenas o não pago; os outros usos da
  carteira consomem o não pago primeiro (`domain/wallet-origin.mjs`).
- Desligar: cotação aberta vira `intent_expired`; o que já foi debitado continua sendo entregue.
- Antes de voltar a uma versão anterior da Central: desligar a chave e conferir que não há conversão em
  `pending_delivery` nem `void_pending` (a versão anterior entrega o evento sem a origem e o jogo recusa).
- Testes: `node verify-dota86-diamonds.mjs` (exige `data/` sem o banco de staging).

### Encerrar a venda antiga (SPEC-DOTA86-ENCERRAR-ANTIGAS-20261208)

- `MZ_DOTA86_LEGACY_CLOSED=1` recusa cotação nova (e a renovação de uma aberta) de assinaturas e melhorias, com
  `invalid_product`. Cotação já aberta ainda pode ser confirmada; entrega e anulação não mudam.
- O encerramento termina quando não há cotação antiga aberta (até 15 min) nem compra antiga em `pending_delivery` ou
  `void_pending`.
- Se o jogo fechar a porta dos Diamantes, tirar a chave: ele volta a oferecer o que a Central estaria recusando.

## Relatórios de Conhecimento da Atena (SPEC-034 do repositório atena-driven-development)

Recebe relatórios em Markdown enviados por quem usa a Atena. **Desligado por padrão**: sem `MZ_KR_INTAKE=1` as rotas respondem 404 e nada é criado.

- API sem cookie: `GET /api/kr/challenge`, `POST /api/kr/submit` (`text/markdown` ou `multipart/form-data` com um `file` `.md`, cabeçalho `x-kr-pow`), `POST /api/kr/withdraw` (`{"submission_id"}`).
- Aceita só o que passa pela validação **do conteúdo** (UTF-8, até 64 KiB, relatório público schema 2, revisado, com aceite e atestado de instalação de uma versão oficial). Extensão e tipo declarados não bastam.
- Atestado: `domain/kr-releases.json` lista o `payloadHash` de cada versão oficial da Atena. **Acrescentar a versão nova a cada publicação** (o recibo da instalação traz `payloadHash`).
- Validador: `domain/vendor/atena-report.cjs` é cópia exata de `packages/atena-portable/lib/report.cjs` da Atena; atualizar junto, com `atena-report.source.json` (o teste `tools/test-site-parity.cjs` da Atena confere).
- Armazenamento: `data/kr-intake/` (ou `MZ_KR_DIR`), fora de `public/`; arquivo `<uuid>.md` + `<uuid>.json`. Sem IP, sem cabeçalhos. Descarte em 90 dias; rejeitado, ingerido e retirado deixam só um registro mínimo.
- Administração: `/conta/kr-recebidos` (papel admin): baixar (anexo, nunca exibido), aprovar, rejeitar, marcar como ingerido. O conteúdo é texto de terceiros, não instrução.
- Envio pela página: `/enviar-relatorio` (prova de trabalho no navegador, via `kr-client.mjs` ligado em `app/shell.jsx`).
- Testes: `node verify-kr-intake.mjs` (módulo e API; sem dependências, sem rede, pasta temporária) e `node verify-kr-site.mjs` (integração com a Central: sessão, admin, ponte; banco sintético, exige `data/` vazia; rodar também com `KR_SITE_OFF=1` em outra execução).
- Ligar em produção é um deploy: aprovação própria, depois de o texto de consentimento e a política de privacidade serem revistos pelo titular.
