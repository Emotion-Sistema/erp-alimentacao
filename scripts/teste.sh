#!/usr/bin/env bash
# pnpm teste: a suíte do vitest. Os argumentos passam direto (ex.: pnpm teste arquivo.teste.ts --sequence.seed=123).
#
# Sem DATABASE_URL_TESTE (e fora do CI), usa o erp_teste, o banco de teste compartilhado das sessões de uma pessoa só,
# e liga ERP_TESTE_COMPARTILHADO=1, que a guarda do globalSetup exige para apagá-lo (packages/banco/src/banco-de-teste.ts).
# Com DATABASE_URL_TESTE, usa o banco dela (sessões em paralelo: um banco só seu, terminado em _teste).
# Rodar o vitest direto (npx vitest), sem a variável, para com erro antes de tocar em qualquer banco.
set -euo pipefail
if [ -z "${DATABASE_URL_TESTE:-}" ] && [ "${CI:-}" != "true" ]; then
  export DATABASE_URL_TESTE="postgres://erp:erp@localhost:5432/erp_teste"
  export ERP_TESTE_COMPARTILHADO=1
  echo "pnpm teste: usando o banco de teste compartilhado erp_teste (ele é apagado e recriado). Com outra sessão nesta máquina, use um banco só seu: DATABASE_URL_TESTE=postgres://erp:erp@localhost:5432/erp_<seu_nome>_teste pnpm teste" >&2
fi
exec vitest run "$@"
