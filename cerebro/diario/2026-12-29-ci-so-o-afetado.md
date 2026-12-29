# 29/12/2026: CI roda só o afetado (menos trabalhos por PR)

- Assunto: o GitHub limita os trabalhos ao mesmo tempo (20 no plano gratuito; o responsável assinou o Pro em 29/12, que
  dá 40); cada PR pedia 14 e, com 8 a 10 PRs abertos, a fila travava. Agora cada PR roda só as telas e os ensaios da área que ele muda.
- Branch: `ci/rodar-so-o-afetado`.

## O que foi feito
- `scripts/ci/areas.sh` (no estilo do `so-texto.sh`): compara o PR com a main e responde 4 áreas e a lista das partes da tela.
  - gestão/loja/site (tela 1 a 4 e treino): `apps/gestao`, `apps/loja`, `apps/site`. Conferido: a tela 1 a 4 sobe a gestão,
    a loja e o site; o treino sobe a gestão e a loja e usa o `conferente.ts` de `testes-tela`. Então mexer só no site ou só
    na loja NÃO pula a tela 1 a 4; pula só a do totem.
  - totem: `apps/totem` (a tela do totem sobe só o totem).
  - homologação: os 5 aplicativos (fora das pastas de teste), `infra/homologacao`, `infra/backup` e a decisão 0011 (lida
    por `conferir-pessoas-de-teste.sh`). Conferido: o ensaio monta a imagem inteira (`COPY . .`), sobe gestão, loja, site,
    totem e worker atrás do Caddy e confere os papéis do banco; por isso qualquer código de aplicativo conta.
  - backup: `infra/homologacao` e `infra/backup` (o ensaio do backup carrega `ensaio-comum.sh` e o compose da homologação).
    O ensaio de restauração continua com a regra própria dentro do trabalho.
  - Tudo (todas as áreas): `packages/` (migrações incluídas), `scripts/`, o próprio CI, a configuração da raiz
    (`package.json`, `pnpm-lock.yaml`, `tsconfig*`, `docker-compose.yml`, `.dockerignore`...), o resto de `infra/`, aplicativo
    novo, pasta desconhecida, link ou submódulo, PR empilhado, lista vazia, push na main.
  - Nenhuma área: texto de `cerebro/` e `docs/`, `.claude/` e os testes do vitest dos aplicativos (`apps/*/testes/`).
- Revisão do PR 704 (aprovado, com 5 ajustes): a regra que falha ou dá resposta desconhecida, a criação dos temporários e a
  gravação da lista que falham, tudo isso agora roda tudo (antes, uma regra quebrada pulava as telas e a homologação em
  silêncio); o teste confere as condições exatas dos trabalhos e o "verificar" inteiro (sabotagens ficaram vermelhas).
- `scripts/ci/areas.teste.sh` (roda na base): 45 casos de lista, 14 de PR de mentira e conferências que ficam vermelhas se a
  regra ficar para trás: destinos dos imports das 3 suítes de tela, nenhum aplicativo importa de outro, quais aplicativos
  cada tela sobe, quem lê `docs/` ou `cerebro/`, e que o `ci.yml` usa a lista inteira no push da main. Sabotagens feitas
  (site sem área, import do totem na loja, tela lendo docs): ficaram vermelhas e foram desfeitas.
- Achado: a cada junção na main o CI anterior da main era CANCELADO (`cancel-in-progress: true`); na manhã de 29/12, 7
  rodadas seguidas da main foram canceladas e a última que terminou foi a `e92ad246`. A "rede de segurança" quase nunca
  terminava. Agora só o PR cancela a rodada antiga; na main fica uma em andamento e só a mais nova esperando.
- `.github/workflows/ci.yml`: a matriz da tela vem do "O que mudou" num PR (lista inteira no push na main); homologação e
  backup são pulados quando a área deles não muda. O "Lint, tipos, testes e build" aceita a tela pulada só num PR com a
  lista vazia. No push na main as condições conferem o evento: roda tudo, sem filtro.

## Trabalhos por PR (que ocupam máquina; pulado não ocupa)
| Tipo de PR | Antes | Depois |
|---|---|---|
| Só texto (`cerebro/`, `docs/`) | 5 | 3 |
| Só `apps/site`, `apps/loja` ou `apps/gestao` | 14 | 12 (sem totem e backup) |
| Só testes de tela da gestão | 14 | 11 |
| Só `apps/totem` | 14 | 8 |
| Só testes de tela do totem | 14 | 7 |
| Só `apps/worker` | 14 | 7 |
| Só testes do vitest de um aplicativo, ou `.claude/` | 14 | 6 |
| Só `infra/homologacao` ou `infra/backup` | 14 | 8 |
| `packages/` (domínio, migração, interface), `scripts/`, configuração, `.github/` | 14 | 14 |

Amostra dos últimos 40 PRs para a main (regra aplicada aos arquivos de cada um): 14 só de texto, 21 "tudo" (quase todos
mexem em `packages/dominio`), 2 só do totem, 1 só de teste de tela do totem, 1 só de teste de tela da gestão, 1 só de
`.claude/` e decisão, 1 só do backup. Total: 434 trabalhos antes, 384 depois (cerca de 12% menos). O ganho maior vem dos
PRs de totem e de testes de tela (6 a 7 trabalhos a menos cada). `packages/` continua rodando tudo de propósito (as telas e
a imagem usam o domínio e o banco).

## O que ficou pendente
- A falha da `Testes de tela (1)` no 1º head (`avisos.spec.ts:33`, "Li e entendi" sem efeito) não era deste PR: causa
  achada e corrigida no PR 702 (`resolverAviso` com `greatest(now(), visto_em)`).
- Pendência conhecida (revisão do PR 704, L5): no push na main, o ensaio de restauração do backup só olha o último commit
  (`HEAD~1`). Com a fila da main (as rodadas do meio saem), uma migração que entrou numa rodada que saiu da fila não liga o
  ensaio na rodada seguinte. Não mexido aqui.
- Ver o próprio PR rodar tudo (mexe em `.github/`) e o primeiro PR de totem ou de texto rodar só a sua parte.
- Se a fila ainda travar: o próximo passo é olhar `packages/` (hoje sempre "tudo"), não afrouxar esta regra.
