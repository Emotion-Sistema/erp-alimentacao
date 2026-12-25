#!/usr/bin/env bash
# Trava do Pix (decisão 0043), do emissor fiscal (decisão 0048), do envio do código da conta do cliente (decisão 0053) e
# do cartão da loja online (decisão 0058), da busca de CEP do Clube (decisão 0072) e do cartão presencial do totem
# (decisão 0066, H87):
# a PRODUÇÃO nunca liga um simulador.
#
# A regra que vale é a do código: com ERP_AMBIENTE=producao os simuladores são recusados sempre (ambientePermiteSimulador
# e ambientePermiteEmissorSimulado).
# Por isso a configuração de produção PRECISA declarar ERP_AMBIENTE=producao, literal, numa linha só. Este script:
#   1. EXIGE essa declaração em cada arquivo de configuração de produção (os que dão variáveis aos serviços);
#   2. como reforço, RECUSA em qualquer arquivo conferido ERP_PIX_PROVEDOR=simulador, ERP_FISCAL_PROVEDOR=simulador,
#      ERP_CARTAO_PROVEDOR=simulador, ERP_CEP_PROVEDOR=simulador, ERP_CARTAO_PRESENCIAL_PROVEDOR=simulador e
#      ERP_AMBIENTE diferente de
#      producao (homologacao, desenvolvimento, ${VARIAVEL}, valor em várias linhas: tudo que não for o literal).
# Busca de texto não entende YAML ou JSON por inteiro; por isso a exigência (1) é o que protege, e a dúvida reprova.
#
# Uso:
#   bash infra/conferir-sem-simulador.sh                 confere o repositório: os arquivos de infra/producao/ (se
#                                                        existirem; nascem na E23) e, só com a recusa, o resto de infra/
#                                                        fora da homologação e o fluxo implantar-producao.yml.
#   bash infra/conferir-sem-simulador.sh --exigir ARQ... exige a declaração em ARQ (ex.: no servidor, o arquivo de
#                                                        segredos /opt/erp/segredos/erp.env, que NÃO está no Git; a
#                                                        skill publicar manda conferir).
#   bash infra/conferir-sem-simulador.sh ARQ...          só a recusa, nos arquivos dados.
# Roda no CI (pnpm teste, pix-producao.teste.ts), como passo do implantar-producao.yml e no passo 1 da skill publicar.
set -euo pipefail
cd "$(dirname "$0")/.."

exigir=()
recusar=()
if [ "${1:-}" = "--exigir" ]; then
  shift
  [ "$#" -gt 0 ] || { echo "uso: $0 --exigir ARQUIVO..." >&2; exit 2; }
  exigir=("$@")
  recusar=("$@")
elif [ "$#" -gt 0 ]; then
  recusar=("$@")
else
  if [ -d infra/producao ]; then
    while IFS= read -r -d '' f; do exigir+=("$f"); done < <(find infra/producao -type f \( -name '*.yml' -o -name '*.yaml' -o -name '*.env' -o -name '*.json' -o -name '*.env.*' \) -print0)
  fi
  while IFS= read -r -d '' f; do recusar+=("$f"); done < <(find infra -type f ! -path 'infra/homologacao/*' ! -path 'infra/conferir-sem-simulador.sh' -print0)
  [ -f .github/workflows/implantar-producao.yml ] && recusar+=(.github/workflows/implantar-producao.yml)
fi

erros=""
# Aspas opcionais em volta do nome e do valor (YAML, .env, JSON, shell).
q="[\"']?"
nome_amb="${q}ERP_AMBIENTE${q}"
nome_prov="${q}ERP_PIX_PROVEDOR${q}"
nome_fiscal="${q}ERP_FISCAL_PROVEDOR${q}"
nome_codigo="${q}ERP_CODIGO_ENVIO${q}"
nome_cartao="${q}ERP_CARTAO_PROVEDOR${q}"
nome_cep="${q}ERP_CEP_PROVEDOR${q}"
nome_presencial="${q}ERP_CARTAO_PRESENCIAL_PROVEDOR${q}"
sep="[[:space:]]*[:=][[:space:]]*"

# Tudo depois de # é comentário: não declara nem atribui nada (nem "... # ERP_AMBIENTE: producao" no fim da linha).
# Os números de linha continuam os do arquivo.
sem_comentario() { sed -E 's/#.*$//' "$1"; }
valor_producao="${nome_amb}${sep}${q}producao${q}[[:space:]]*,?[[:space:]]*$"

# 1. Exigência: cada arquivo de produção declara ERP_AMBIENTE=producao, literal, numa linha.
for f in "${exigir[@]}"; do
  if ! sem_comentario "$f" | grep -qE "$valor_producao"; then
    erros+="$f: falta declarar ERP_AMBIENTE=producao (literal, numa linha só)."$'\n'
  fi
done

# 2. Recusa: simulador, ou ERP_AMBIENTE com qualquer valor que não seja o literal producao.
for f in "${recusar[@]}"; do
  [ -f "$f" ] || continue
  achados="$(sem_comentario "$f" | grep -nIiE "${nome_prov}${sep}${q}simulador" || true)"
  [ -n "$achados" ] && erros+="$f: liga o simulador Pix:"$'\n'"$achados"$'\n'
  achados="$(sem_comentario "$f" | grep -nIiE "${nome_fiscal}${sep}${q}simulador" || true)"
  [ -n "$achados" ] && erros+="$f: liga o emissor fiscal de simulação:"$'\n'"$achados"$'\n'
  achados="$(sem_comentario "$f" | grep -nIiE "${nome_codigo}${sep}${q}simulador" || true)"
  [ -n "$achados" ] && erros+="$f: liga o envio simulado do código da conta do cliente (decisão 0053):"$'\n'"$achados"$'\n'
  achados="$(sem_comentario "$f" | grep -nIiE "${nome_cartao}${sep}${q}simulador" || true)"
  [ -n "$achados" ] && erros+="$f: liga o simulador de cartão da loja online (decisão 0058):"$'\n'"$achados"$'\n'
  achados="$(sem_comentario "$f" | grep -nIiE "${nome_cep}${sep}${q}simulador" || true)"
  [ -n "$achados" ] && erros+="$f: liga a busca de CEP simulada do Clube (decisão 0072):"$'\n'"$achados"$'\n'
  achados="$(sem_comentario "$f" | grep -nIiE "${nome_presencial}${sep}${q}simulador" || true)"
  [ -n "$achados" ] && erros+="$f: liga o simulador de cartão presencial do totem (decisão 0066, H87):"$'\n'"$achados"$'\n'
  # Toda linha que atribui ERP_AMBIENTE precisa atribuir exatamente producao.
  while IFS= read -r linha; do
    [ -z "$linha" ] && continue
    if ! grep -qE "$valor_producao" <<<"${linha#*:}"; then
      erros+="$f: ERP_AMBIENTE diferente do literal producao (homologação, desenvolvimento, variável ou várias linhas):"$'\n'"$linha"$'\n'
    fi
  done < <(sem_comentario "$f" | grep -nE "${nome_amb}${sep}" || true)
done

if [ -n "$erros" ]; then
  echo "ERRO: a configuração de produção pode ligar um simulador (Pix, decisão 0043; fiscal, decisão 0048):" >&2
  printf '%s' "$erros" >&2
  exit 1
fi
echo "ok: produção sem simulador Pix nem fiscal (${#exigir[@]} arquivo(s) com ERP_AMBIENTE=producao exigido, ${#recusar[@]} conferido(s))."
