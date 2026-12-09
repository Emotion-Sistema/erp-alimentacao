#!/usr/bin/env bash
# Vigia da operação (E22, decisão 0049). O servidor roda a cada 5 min (erp-vigia.timer). Junta o que só o servidor sabe
# e entrega ao infra/backup/vigia.ts, que grava os alertas para os sócios e o administrador na gestão:
#   - backup: datas no destino (pgbackrest info) e o resultado da última execução de cada tarefa do backup.sh
#     (estado/backup-<tarefa>.json: backup que falhou, arquivo estragado, buraco no registro);
#   - restauração pendente (estado/restauracao-pendente): até o "erp backup proteger";
#   - registro contínuo (WAL): pedaços esperando para ir ao destino e há quanto tempo;
#   - disco: uso de "/" e da pasta do Docker (ERP_VIGIA_PONTOS troca a lista);
#   - worker: o contêiner está rodando? Parado só depois de duas leituras, com 10 s entre elas (a batida dele no banco o
#     vigia.ts confere, também em duas leituras).
# Se o banco não responde, não há onde gravar alerta: o vigia escreve no registro do servidor (journalctl -u erp-vigia)
# e no arquivo $ERP_RAIZ/estado/vigia, e o "erp situacao" mostra. Código de saída: 0 bem; 1 problema; 2 banco fora.
set -uo pipefail
. "$(dirname "$0")/comum.sh"
log() { echo "[erp-vigia] $*"; }
mkdir -p "$ERP_RAIZ/estado"
# ERP_VIGIA_AGORA (só ensaio): simula o relógio lá na frente ("backup atrasado" sem esperar 26 h). Os limites não mudam.
if [ -n "${ERP_VIGIA_AGORA:-}" ]; then AGORA="$(date -d "$ERP_VIGIA_AGORA" +%s)"; else AGORA="$(agora_s)"; fi
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP"' EXIT

# ---- backup ----
backup='{"ligado":false}'
if backup_ligado; then
  if timeout 120 bash -c '. "$1"; pgbr info --output=json' _ "$(dirname "$0")/comum.sh" >"$TEMP/info" 2>"$TEMP/erro"; then
    backup="$(jq -c '{ligado: true, info: .}' "$TEMP/info" 2>/dev/null || jq -nc --arg e "resposta ilegível do pgbackrest info" '{ligado: true, erro: $e}')"
  else
    erro="$(grep -E 'ERROR|error|Error' "$TEMP/erro" | tail -2 | tr '\n' ' ')"
    backup="$(jq -nc --arg e "${erro:-$(tail -c 300 "$TEMP/erro")}" '{ligado: true, erro: ($e | if . == "" then "o banco não respondeu" else . end)}')"
  fi
fi

# Resultado das tarefas do backup (B3).
if backup_ligado && compgen -G "$ERP_RAIZ/estado/backup-*.json" >/dev/null; then
  execucoes="$(jq -cs '[.[] | select(type == "object" and (.tipo | type) == "string")]' "$ERP_RAIZ"/estado/backup-*.json 2>/dev/null || echo '[]')"
  backup="$(jq -c --argjson e "$execucoes" '. + {execucoes: $e}' <<<"$backup")"
fi
pendente='null'
[ -f "$PENDENTE" ] && pendente="$(jq -c '{desde: (.desde // "?"), detalhe: (.detalhe // "")}' "$PENDENTE" 2>/dev/null || echo '{"desde":"?","detalhe":"arquivo ilegível"}')"

# ---- registro contínuo (WAL) esperando para sair ----
wal='null'
if backup_ligado; then
  # Arquivos .ready = pedaços que o PostgreSQL fechou e ainda não conseguiu mandar ao destino.
  linha="$(compose exec -T banco sh -c 'cd "$PGDATA/pg_wal/archive_status" 2>/dev/null && n=$(find . -name "*.ready" | wc -l) && v=$(find . -name "*.ready" -printf "%T@\n" | sort -n | head -1) && echo "$n ${v:-}"' 2>/dev/null)"
  if [ -n "$linha" ]; then
    read -r n mais_antigo <<<"$linha"
    if [ -n "${mais_antigo:-}" ]; then idade=$((AGORA - ${mais_antigo%.*})); else idade=null; fi
    wal="$(jq -nc --argjson n "$n" --argjson i "$idade" '{prontosParaEnviar: $n, maisAntigoSegundos: $i}')"
  fi
fi

# ---- disco ----
pontos="${ERP_VIGIA_PONTOS:-/ $(docker info -f '{{.DockerRootDir}}' 2>/dev/null)}"
discos="$(for p in $pontos; do df -P -m "$p" 2>/dev/null | awk -v p="$p" 'NR==2 {gsub("%","",$5); print $6, p, $5, $4}'; done |
  sort -u -k1,1 | jq -Rnc '[inputs | split(" ") | {ponto: .[1], usoPorcento: (.[2] | tonumber), livreMb: (.[3] | tonumber)}]')"

# ---- worker ----
worker_rodando() { compose ps --status running --services 2>/dev/null | grep -qx worker; }
if worker_rodando || { sleep "${ERP_VIGIA_CONFIRMAR_S:-10}"; worker_rodando; }; then
  reinicios="$(docker inspect -f '{{.RestartCount}}' "$(compose ps -q worker)" 2>/dev/null || echo 0)"
  worker="$(jq -nc --argjson r "${reinicios:-0}" '{conteiner: "rodando", reinicios: $r}')"
elif compose ps --services 2>/dev/null | grep -qx worker || compose ps -a --services 2>/dev/null | grep -qx worker; then
  worker='{"conteiner":"parado"}'
else
  worker='{"conteiner":"desconhecido"}'
fi

jq -nc --arg em "$(date -Iseconds -d "@$AGORA")" --argjson backup "$backup" --argjson wal "$wal" --argjson discos "$discos" --argjson worker "$worker" \
  --argjson pendente "$pendente" \
  '{coletadoEm: $em, backup: $backup, discos: $discos, worker: $worker, restauracaoPendente: $pendente} + (if $wal == null then {} else {wal: $wal} end)' >"$TEMP/fatos.json"

compose run --rm --no-deps -T -e "ERP_VIGIA_CONFIRMAR_S=${ERP_VIGIA_CONFIRMAR_S:-10}" ferramentas node_modules/.bin/tsx infra/backup/vigia.ts <"$TEMP/fatos.json" >"$TEMP/saida" 2>"$TEMP/saida-erro"
codigo=$?
saida="$(tail -1 "$TEMP/saida")"
if [ -z "$saida" ]; then
  saida="{\"processo\":\"vigia\",\"erro\":\"não consegui rodar o vigia no contêiner\"}"
  tail -5 "$TEMP/saida-erro" | sed 's/^/[erp-vigia] /'
  codigo=2
fi
echo "$(date -Iseconds) $saida" >"$ERP_RAIZ/estado/vigia"
log "$saida"
[ "$codigo" = 2 ] && log "ATENÇÃO: o banco não respondeu; os alertas não puderam ser gravados na gestão."
exit "$codigo"
