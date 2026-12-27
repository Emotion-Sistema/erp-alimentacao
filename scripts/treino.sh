#!/usr/bin/env bash
# Ambiente de treino na máquina local (E24, decisão 0050). Banco próprio (erp_treino), dados fictícios, Pix e nota
# só no simulador, faixa AMBIENTE DE TREINO em todas as telas.
#   pnpm treino          zera e recria o treino e sobe gestão (:3300), loja (:3301) e worker. Abra pelo 127.0.0.1, não
#                        pelo localhost: o navegador guarda o login pelo nome da máquina (sem olhar o número da porta), e o
#                        localhost é o do `pnpm dev`; assim o login do treino e o do desenvolvimento não se misturam.
#   pnpm treino:zerar    só zera e recria (quem já fez o roteiro continua registrado)
# No servidor de homologação o comando é outro: `erp treino zerar` (docs/treinamento/servidor.md).
set -euo pipefail
cd "$(dirname "$0")/.."
if [ "${ERP_AMBIENTE:-}" = "producao" ]; then
  echo "Treino recusado: ERP_AMBIENTE=producao (o treino nunca liga na produção)." >&2
  exit 1
fi
export ERP_AMBIENTE=treino
export DATABASE_URL_TREINO="${DATABASE_URL_TREINO:-postgres://erp:erp@localhost:5432/erp_treino}"
export DATABASE_URL="$DATABASE_URL_TREINO"
[ -d node_modules ] || pnpm install

# Chave de mentira, só para esta máquina (o servidor de treino tem a dele, no cofre do servidor). ANTES da semente: os
# CPFs fictícios da semente são cifrados com ela; com outra chave, a gestão do treino mostraria "CPF ilegível".
export ERP_CHAVE_SEGREDOS="${ERP_CHAVE_SEGREDOS:-$(node -e "process.stdout.write(Buffer.alloc(32, 5).toString('base64'))")}"

# A trava vem primeiro (scripts/treino.ts): banco com nome de treino e a marca de treino; nunca o banco real.
pnpm -s exec tsx scripts/treino.ts zerar
[ "${1:-}" = "zerar" ] && exit 0

# A loja do treino usa o papel restrito da loja pública (E27 parte 3, decisão 0059), como no servidor: o login e as
# permissões neste banco de treino (recriado agora). Os outros aplicativos continuam no DATABASE_URL.
DATABASE_URL_LOJA="$(pnpm -s --filter @erp/banco papel-da-loja)"
export DATABASE_URL_LOJA

PORTA="${PORTA_TREINO:-3300}"
echo
echo "AMBIENTE DE TREINO: gestão http://127.0.0.1:$PORTA   loja (QR da mesa) http://127.0.0.1:$((PORTA + 1))"
echo "(use 127.0.0.1 e não localhost: o login do treino não se mistura com o do pnpm dev)"
echo "Roteiros para imprimir: docs/treinamento/"
echo
trap 'kill 0' EXIT
# A chave do link do "Acompanhe" (decisão 0076): de mentira, só para esta máquina, e só na gestão (a loja não a recebe).
ERP_CHAVE_ACOMPANHE="${ERP_CHAVE_ACOMPANHE:-$(node -e "process.stdout.write(Buffer.alloc(32, 4).toString('base64'))")}" \
  pnpm --filter @erp/gestao exec next dev -p "$PORTA" &
pnpm --filter @erp/loja exec next dev -p "$((PORTA + 1))" &
pnpm --filter @erp/worker exec tsx src/index.ts &
wait
