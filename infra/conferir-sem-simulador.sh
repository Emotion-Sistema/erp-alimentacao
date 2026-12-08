#!/usr/bin/env bash
# Trava do Pix (decisão 0043): a configuração de PRODUÇÃO nunca pode ligar o provedor de simulação.
# O simulador liga com ERP_PIX_PROVEDOR=simulador junto de ERP_AMBIENTE=homologacao (ou desenvolvimento). Copiar essas
# linhas do compose da homologação para a produção LIGARIA o simulador lá; por isso este script falha se achar
# qualquer uma delas fora da homologação.
#
# Uso: bash infra/conferir-sem-simulador.sh [arquivo-ou-pasta ...]
# Sem argumentos confere o que é (ou será) de produção: tudo em infra/ menos infra/homologacao/ e este script, e o
# fluxo de implantação da produção. Roda no CI (pnpm teste, pix-producao.teste.ts), no fluxo implantar-producao.yml e
# no passo 1 da skill publicar.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$#" -gt 0 ]; then
  alvos=("$@")
else
  alvos=()
  while IFS= read -r -d '' f; do alvos+=("$f"); done < <(find infra -type f ! -path 'infra/homologacao/*' ! -path 'infra/conferir-sem-simulador.sh' -print0)
  [ -f .github/workflows/implantar-producao.yml ] && alvos+=(.github/workflows/implantar-producao.yml)
fi

# ERP_PIX_PROVEDOR: simulador | ERP_PIX_PROVEDOR=simulador | ERP_AMBIENTE: homologacao | ERP_AMBIENTE="desenvolvimento" ...
padrao='ERP_PIX_PROVEDOR[[:space:]]*[:=][[:space:]]*["'"'"']?simulador|ERP_AMBIENTE[[:space:]]*[:=][[:space:]]*["'"'"']?(homologacao|desenvolvimento)'
achados=""
if [ "${#alvos[@]}" -gt 0 ]; then
  achados="$(grep -rnIiE "$padrao" "${alvos[@]}" || true)"
fi
if [ -n "$achados" ]; then
  echo "ERRO: configuração de produção liga o simulador Pix ou se declara homologação/desenvolvimento (decisão 0043):" >&2
  echo "$achados" >&2
  exit 1
fi
echo "ok: nenhuma configuração de produção liga o simulador Pix (${#alvos[@]} arquivo(s) conferido(s))."
