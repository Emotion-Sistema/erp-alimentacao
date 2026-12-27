#!/usr/bin/env bash
# Teste de carga do Portão 3, de ponta a ponta, só na máquina local:
#   1) prepara o banco PRÓPRIO (erp_carga_teste: apaga e recria) com dados fictícios;
#   2) faz o build da gestão, da loja, do site e do totem (pule com CARGA_SEM_BUILD=1 se já fez);
#   3) sobe gestão :3580, loja :3581, site :3582, totem :3583 (next start) e o worker, com os simuladores;
#   4) roda os cenários (scripts/carga/carga.ts) e gera o relatório em Markdown (scripts/carga/relatorio.ts);
#   5) derruba só o que subiu (pelos PIDs), mesmo se der erro.
# Nunca toca na homologação nem na produção. Leia scripts/carga/LEIA-ME.md antes.
set -euo pipefail
cd "$(dirname "$0")/../.."
RAIZ="$PWD"

# shellcheck source=scripts/carga/ambiente.sh
source scripts/carga/ambiente.sh
mkdir -p "$CARGA_SAIDA"
LOGS="${CARGA_LOGS:-$CARGA_SAIDA}"
mkdir -p "$LOGS"

if ! pg_isready -h localhost -q; then
  echo "PostgreSQL local não responde. Na sessão na nuvem: service postgresql start" >&2
  exit 1
fi
for porta in 3580 3581 3582 3583; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$porta") 2>/dev/null; then
    echo "A porta $porta já está em uso. Pare o que estiver nela (ou troque as portas em scripts/carga/config.ts)." >&2
    exit 1
  fi
done

echo "== 1) banco de carga e dados fictícios"
pnpm exec tsx scripts/carga/preparar.ts 2>&1 | tee "$LOGS/carga-preparar.log"

if [ "${CARGA_SEM_BUILD:-}" != "1" ]; then
  echo "== 2) build (gestão, loja, site, totem)"
  # O totem com a fonte de verdade (as rotas /api/totem), como na homologação.
  export NEXT_PUBLIC_TOTEM_FONTE=servidor
  for app in gestao loja site totem; do pnpm --filter "@erp/$app" build >"$LOGS/carga-build-$app.log" 2>&1 || { echo "build de $app falhou: $LOGS/carga-build-$app.log" >&2; exit 1; }; done
fi

PIDS=()
derrubar() {
  for p in "${PIDS[@]}"; do kill -TERM -- "-$p" 2>/dev/null || kill -TERM "$p" 2>/dev/null || true; done
  sleep 2
  for p in "${PIDS[@]}"; do kill -KILL -- "-$p" 2>/dev/null || true; done
}
trap derrubar EXIT

# Onde o log do PostgreSQL está agora: o relatório lê só o que veio depois (deadlock, consulta lenta, espera de trava),
# filtrando pelas linhas do banco de carga.
LOG_PG="${CARGA_LOG_PG:-/var/log/postgresql/postgresql-16-main.log}"
INICIO_LOG_PG=0
if [ -r "$LOG_PG" ]; then INICIO_LOG_PG="$(stat -c %s "$LOG_PG")"; fi

echo "== 3) subindo a pilha"
# A cada `next start` um grupo de processos próprio (setsid): derrubar o grupo derruba só o que este script subiu.
setsid env DATABASE_URL="$DATABASE_URL" bash -c "cd apps/gestao && exec node_modules/.bin/next start -p 3580" >"$LOGS/carga-gestao.log" 2>&1 &
PIDS+=($!)
setsid env DATABASE_URL="$DATABASE_URL_LOJA" bash -c "cd apps/loja && exec node_modules/.bin/next start -p 3581" >"$LOGS/carga-loja.log" 2>&1 &
PIDS+=($!)
setsid env DATABASE_URL="" bash -c "cd apps/site && exec node_modules/.bin/next start -p 3582" >"$LOGS/carga-site.log" 2>&1 &
PIDS+=($!)
# O totem e a TV de retirada (decisões 0066 e 0077), pelo papel restrito erp_totem.
setsid env DATABASE_URL="" DATABASE_URL_TOTEM="$DATABASE_URL_TOTEM" bash -c "cd apps/totem && exec node_modules/.bin/next start -p 3583" >"$LOGS/carga-totem.log" 2>&1 &
PIDS+=($!)
# O worker como no desenvolvimento (tsx, sem NODE_ENV de produção: ele cria o esquema da fila no banco de carga).
setsid env DATABASE_URL="$DATABASE_URL" bash -c "cd apps/worker && exec $RAIZ/node_modules/.bin/tsx src/index.ts" >"$LOGS/carga-worker.log" 2>&1 &
PIDS+=($!)
echo "PIDs: ${PIDS[*]}"

esperar() {
  for _ in $(seq 1 120); do
    if curl -fs -o /dev/null -H "x-forwarded-for: 198.18.250.9" "$1"; then return 0; fi
    sleep 1
  done
  echo "Não respondeu: $1" >&2
  return 1
}
esperar "http://localhost:3580/api/saude"
esperar "http://localhost:3581/"
esperar "http://localhost:3582/"
esperar "http://localhost:3583/"

echo "== 4) cenários"
set +e
pnpm exec tsx scripts/carga/carga.ts 2>&1 | tee "$LOGS/carga-cenarios.log"
STATUS=${PIPESTATUS[0]}
set -e

# O que o PostgreSQL registrou para o banco de carga durante a rodada.
# Cada registro começa com a data; as linhas seguintes (o texto da consulta) vêm sem prefixo e ficam com o registro.
if [ -r "$LOG_PG" ]; then
  NOME_DO_BANCO="$(node -e 'console.log(new URL(process.argv[1]).pathname.slice(1))' "$CARGA_DATABASE_URL")"
  tail -c +"$((INICIO_LOG_PG + 1))" "$LOG_PG" |
    awk -v db="@$NOME_DO_BANCO " '/^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9] /{ dentro = index($0, db) > 0 } dentro { print }' >"$CARGA_SAIDA/postgres.log" || true
fi
# Erros dos aplicativos (uma linha por erro, sem dado pessoal: o código já não escreve dado pessoal no registro).
grep -h '"nivel":"erro"' "$LOGS/carga-gestao.log" "$LOGS/carga-loja.log" "$LOGS/carga-site.log" "$LOGS/carga-totem.log" "$LOGS/carga-worker.log" >"$CARGA_SAIDA/erros-dos-apps.log" 2>/dev/null || true

echo "== 5) relatório"
pnpm exec tsx scripts/carga/relatorio.ts
exit "$STATUS"
