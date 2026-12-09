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

# Buraco no registro desde o backup mais antigo guardado: o pgbackrest verify 2.60.1 não acusa pedaço apagado (revisor).
conferir_buracos() {
  local info inicio arq r
  info="$(pgbr info --output=json)" || falhou "não consegui ler o destino para conferir o registro"
  inicio="$(jq -r '[.[0].backup[] | select(.error | not)][0].archive.start // empty' <<<"$info")"
  arq="$(jq -r '.[0].archive[-1].id // empty' <<<"$info")"
  [ -n "$inicio" ] && [ -n "$arq" ] || falhou "o destino não tem backup para conferir o registro"
  r="$(pgbr repo-ls --recurse "archive/$STANZA/$arq" | conferir_registro "$inicio")"
  case "$r" in
    ok\ *) log "registro contínuo inteiro no destino: ${r#ok } pedaço(s) desde o backup mais antigo guardado" ;;
    *) falhou "falta o pedaço ${r#buraco } do registro no destino: não dá para voltar a qualquer minuto depois dele até o próximo backup completo. Faça um backup completo novo (erp backup agora completo) e avise o suporte" ;;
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
