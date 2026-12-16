#!/usr/bin/env bash
# Funções comuns dos ensaios da homologação: ensaio-local.sh, treino/ensaio-treino.sh e ensaio-atualizador.sh.
# Só ensaios (CI e sessão do Claude): o servidor não usa este arquivo (atualizar.sh, erp e treino.sh não o leem).
# Lido com "." depois de "set -euo pipefail" e de ir para a raiz do repositório.
#
# Por quê: o registro de imagens (o Docker Hub ou o espelho mirror.gcr.io) às vezes recusa por alguns minutos
# (429 Too Many Requests, 16/12/2026, PRs 320 e 321). O compose e o "docker run" baixam a imagem que falta UMA vez, sem
# nova tentativa. Por isso os ensaios baixam antes, com tentativas e espera crescente (como a montagem do ensaio do
# backup, infra/backup/ensaio/comum-ensaio.sh), e montam a imagem do mesmo jeito. Se todas as tentativas falharem, o
# ensaio para vermelho com a mensagem: nada é pulado nem vira "pode falhar".
#   ERP_ENSAIO_ESPERAS  segundos de espera entre as tentativas (padrão "10 30 60": 4 tentativas)

# ensaio_tentar <o que é> <comando...>: roda o comando até dar certo. 0 se deu certo; 1, com mensagem, se todas as
# tentativas falharam. As mensagens vão para a saída de erro (a saída do comando fica para quem chamou).
ensaio_tentar() {
  local oque="$1" esperas espera n=1 total
  shift
  read -r -a esperas <<<"${ERP_ENSAIO_ESPERAS:-10 30 60}"
  total=$((${#esperas[@]} + 1))
  for espera in "${esperas[@]}" ""; do
    if "$@"; then
      [ "$n" = 1 ] || echo "ok: $oque deu certo na tentativa $n de $total" >&2
      return 0
    fi
    [ -n "$espera" ] || break
    echo "$oque: tentativa $n de $total falhou; de novo em $espera s (o registro de imagens pode estar recusando por um tempo)" >&2
    sleep "$espera"
    n=$((n + 1))
  done
  echo "$oque: as $total tentativas falharam (veja os erros acima)" >&2
  return 1
}

# ensaio_baixar <imagem...>: baixa, com tentativas, cada imagem que ainda não está nesta máquina. Com a imagem aqui, o
# compose e o "docker run" não consultam o registro. 1 na primeira que não vier (quem chama para o ensaio).
ensaio_baixar() {
  local imagem docker="${ERP_ENSAIO_DOCKER:-docker}"
  for imagem in "$@"; do
    "$docker" image inspect "$imagem" >/dev/null 2>&1 && continue
    ensaio_tentar "baixar $imagem" "$docker" pull -q "$imagem" >/dev/null || return 1
  done
}

# ensaio_imagens_de <compose.yml>: as imagens de fora que o compose usa (banco, Caddy), já com o prefixo do espelho
# (ERP_ENSAIO_ESPELHO) quando houver. A do sistema (erp-app:<versão>) não entra: ela é montada, não baixada.
ensaio_imagens_de() {
  local imagem
  while read -r imagem; do
    # shellcheck disable=SC2016 # o texto ${ERP_ENSAIO_ESPELHO:-} do compose, literal, trocado pelo valor
    printf '%s\n' "${imagem//'${ERP_ENSAIO_ESPELHO:-}'/${ERP_ENSAIO_ESPELHO:-}}"
  done < <(sed -nE 's/^ +image: *((\$\{ERP_ENSAIO_ESPELHO:-\})?[^$ #]+) *(#.*)?$/\1/p' "$1")
}
