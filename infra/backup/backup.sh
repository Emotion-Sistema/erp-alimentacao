#!/usr/bin/env bash
# Backup do banco (E22, decisão 0049). Roda no servidor pelos timers do systemd (erp-backup@.service) ou à mão
# (erp backup agora). Uso: backup.sh completo | diferencial | verificar | situacao | proteger
#   completo     cópia inteira do banco (domingo de madrugada)
#   diferencial  só o que mudou desde o último completo (os outros dias)
#   verificar    lê o destino inteiro, confere cada arquivo e procura buraco no registro (quarta de madrugada)
#   situacao     o que há no destino (datas dos backups e do registro contínuo)
#   proteger     depois de uma restauração conferida: liga o sistema todo, volta a mandar o registro ao destino (com o
#                histórico da linha do tempo nova), faz um backup completo novo, liga os timers e tira a trava
# O registro contínuo (WAL) não depende daqui: o próprio PostgreSQL manda cada pedaço.
# Cada execução grava o resultado em $ERP_RAIZ/estado/backup-<tarefa>.json: o vigia leva aos sócios (B3).
set -euo pipefail
. "$(dirname "$0")/comum.sh"
log() { echo "[erp-backup] $*"; }

tipo="${1:-}"
case "$tipo" in completo | diferencial | verificar | situacao | proteger) ;; *) echo "uso: backup.sh completo | diferencial | verificar | situacao | proteger"; exit 2 ;; esac
backup_ligado || { log "backup desligado: falta $ERP_BACKUP_ENV (veja infra/backup/LEIA-ME.md)"; exit 1; }

if [ "$tipo" = situacao ]; then pgbr info; exit 0; fi
if [ -f "$PENDENTE" ] && [ "$tipo" != proteger ]; then
  log "restauração pendente ($(cat "$PENDENTE")): nada de backup até 'erp backup proteger' (o vigia avisa os sócios)"
  exit 0
fi

# Um de cada vez (o pgBackRest também trava, mas assim a mensagem é clara).
mkdir -p "$ERP_RAIZ/estado"
exec 8>"$ERP_RAIZ/estado/backup.trava"
flock -n 8 || { log "outro backup em andamento; saindo"; exit 0; }

tarefa="$tipo"
falhou() {
  log "FALHOU: $*"
  registrar_resultado "$tarefa" false "$*"
  exit 1
}
STANZA="$(grep -E '^PGBACKREST_STANZA=' "$ERP_BACKUP_ENV" | cut -d= -f2)"
STANZA="${STANZA:-erp}"

# Buraco no registro (o pgbackrest verify 2.60.1 não acusa pedaço apagado; revisor):
#  - desde o ÚLTIMO backup completo: falha (o "voltar até o último dado" depende disso). Decide o resultado e o proteger.
#  - antes dele (até o backup mais antigo guardado): só aviso de atenção, separado ("historico"), que não bloqueia. Ex.: o
#    banco restaurado trabalhou com o envio desligado até o proteger; esses pedaços nunca chegaram ao destino, e o
#    completo novo do proteger é o ponto de partida.
conferir_buracos() {
  local info inicio_completo fim_completo inicio_antigo arq json lista r h buraco ant antes
  info="$(pgbr info --output=json)" || falhou "não consegui ler o destino para conferir o registro"
  inicio_completo="$(jq -r '[.[0].backup[] | select((.error | not) and .type == "full")][-1].archive.start // empty' <<<"$info")"
  fim_completo="$(jq -r '[.[0].backup[] | select((.error | not) and .type == "full")][-1].timestamp.stop // empty' <<<"$info")"
  inicio_antigo="$(jq -r '[.[0].backup[] | select(.error | not)][0].archive.start // empty' <<<"$info")"
  arq="$(jq -r '.[0].archive[-1].id // empty' <<<"$info")"
  [ -n "$inicio_completo" ] && [ -n "$arq" ] || falhou "o destino não tem backup completo para conferir o registro"
  # Em JSON: cada arquivo do registro com a hora em que chegou ao destino (para dizer a janela em horário da loja).
  json="$(pgbr repo-ls --recurse --output=json "archive/$STANZA/$arq")" || falhou "não consegui listar o registro no destino"
  lista="$(jq -r 'keys[]' <<<"$json")"
  r="$(conferir_registro "$inicio_completo" <<<"$lista")"
  case "$r" in
    ok\ *) log "registro contínuo inteiro desde o último backup completo: ${r#ok } pedaço(s)" ;;
    *)
      if [ -f "$PENDENTE" ]; then h="rode 'erp backup proteger' de novo"; else h="faça um backup completo novo (erp backup agora completo)"; fi
      falhou "falta o pedaço ${r#buraco } do registro no destino, depois do último backup completo: não dá para voltar até o último dado. Para fechar o risco, $h e avise o suporte" ;;
  esac
  r="$(conferir_registro "$inicio_antigo" <<<"$lista")"
  case "$r" in
    ok\ *) registrar_resultado historico true "janela inteira desde o backup mais antigo guardado" ;;
    *)
      buraco="${r#buraco }"
      # A janela começa quando chegou ao destino o último pedaço antes do buraco (de qualquer linha do tempo) e termina
      # no fim do backup completo seguinte. Horário da loja.
      ant="$(printf '%016X' $((16#${buraco:8:16} - 1)))"
      antes="$(jq -r --arg s "$ant" '[to_entries[] | select(.key | test("[0-9A-F]{8}" + $s + "-")) | .value.time] | max // empty' <<<"$json")"
      [ -n "$antes" ] || { log "(sem a hora do pedaço anterior no destino; a janela começa no backup mais antigo)"; antes="$(jq -r '[.[0].backup[] | select(.error | not)][0].timestamp.stop' <<<"$info")"; }
      quando() { TZ="${ERP_FUSO:-America/Sao_Paulo}" date -d "@$1" '+%d/%m/%Y %H:%M'; }
      log "AVISO: falta o pedaço $buraco antes do último backup completo (não bloqueia)"
      registrar_resultado historico false "Não dá para voltar a um minuto entre $(quando "$antes") e $(quando "$fim_completo") (horário da loja): falta um pedaço do registro nesse trecho. Antes e depois dele, está inteiro" aviso "$buraco" ;;
  esac
}

inicio=$(agora_s)
if [ "$tipo" = verificar ]; then
  # O pgBackRest 2.60.1 sai com código 0 mesmo achando arquivo estragado (medido no ensaio): o resultado está no texto.
  resultado="$(pgbr verify 2>&1)" || { echo "$resultado"; falhou "não consegui verificar o destino (mensagem acima)"; }
  echo "$resultado"
  if grep -qE 'status: error|invalid|missing' <<<"$resultado"; then
    falhou "o destino tem arquivo estragado ou faltando ($(grep -oE '(checksum invalid|missing)[^,]*' <<<"$resultado" | head -1)). Faça um backup completo novo (erp backup agora completo) e avise o suporte"
  fi
  conferir_buracos
  log "verificação ok em $(duracao $(($(agora_s) - inicio)))"
  registrar_resultado verificar true "arquivos e registro conferidos"
  exit 0
fi

if [ "$tipo" = proteger ]; then
  # Restauração que não terminou bem (o volume pode estar vazio): proteger subiria um banco vazio. Recusa.
  if [ -f "$PENDENTE" ] && [ "$(jq -r '.terminou // false' "$PENDENTE" 2>/dev/null)" != true ]; then
    falhou "a última restauração não terminou bem ($(cat "$PENDENTE")): o banco pode estar vazio. Rode a restauração de novo até ela terminar; só depois o proteger"
  fi
  export ERP_BACKUP_ARQUIVAR=on
  compose up -d --wait banco || falhou "o banco não subiu com o envio ligado"
  # A promoção do banco restaurado aconteceu com o envio desligado: o histórico da linha do tempo nova (.history) não
  # foi marcado para envio. Manda agora (o pgBackRest recusa se o destino já tiver um diferente).
  lista="$(pgbr repo-ls --recurse "archive/$STANZA")" || falhou "não consegui ler o destino"
  for h in $(compose exec -T banco sh -c 'cd "$PGDATA/pg_wal" && ls *.history 2>/dev/null' || true); do
    if ! grep -q "/$h" <<<"$lista"; then
      compose exec -T -u postgres banco sh -c "pgbackrest archive-push \"\$PGDATA/pg_wal/$h\"" || falhou "não consegui mandar o histórico $h ao destino"
      log "histórico da linha do tempo $h mandado ao destino"
    fi
  done
  compose up -d || falhou "não consegui ligar os aplicativos"
  tipo=completo
fi
# Primeira vez cria a área do banco no destino; depois só confere que o destino é deste banco (o pgBackRest recusa
# um destino de outro banco, e recusa ler sem a chave certa).
pgbr stanza-create || falhou "não consegui preparar o destino (fora do ar? chave errada? mensagem acima)"
# Confere que o registro contínuo está chegando ao destino (força o envio de um pedaço e espera chegar).
pgbr check || falhou "o registro contínuo (WAL) não está chegando ao destino (mensagem acima)"
if [ "$tipo" = completo ]; then t="full"; else t="diff"; fi
pgbr backup --type="$t" || falhou "backup $tipo (mensagem acima)"
conferir_buracos
log "backup $tipo ok em $(duracao $(($(agora_s) - inicio)))"
registrar_resultado "$tarefa" true "backup $tipo ok"
if [ "$tarefa" = proteger ]; then
  instalar_timers || falhou "o backup está feito, mas não consegui ligar os timers (backup diário e vigia)"
  rm -f "$PENDENTE"
  log "protegido: envio contínuo ligado, backup completo novo, timers ligados; a trava de restauração saiu"
fi
pgbr info
