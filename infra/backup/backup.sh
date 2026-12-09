#!/usr/bin/env bash
# Backup do banco (E22, decisão 0049). Roda no servidor pelos timers do systemd (erp-backup@.service) ou à mão
# (erp backup agora). Uso: backup.sh completo | diferencial | verificar | situacao | proteger
#   completo     cópia inteira do banco (domingo de madrugada)
#   diferencial  só o que mudou desde o último completo (os outros dias)
#   verificar    lê o destino inteiro e confere cada arquivo (quarta de madrugada): acha backup corrompido cedo
#   situacao     o que há no destino (datas dos backups e do registro contínuo)
#   proteger     depois de uma restauração conferida: liga o sistema todo, volta a mandar o registro ao destino e faz
#                um backup completo novo (o ponto de partida do banco restaurado)
# O registro contínuo (WAL) não depende daqui: o próprio PostgreSQL manda a cada minuto com movimento.
set -euo pipefail
. "$(dirname "$0")/comum.sh"
log() { echo "[erp-backup] $*"; }

tipo="${1:-}"
case "$tipo" in completo | diferencial | verificar | situacao | proteger) ;; *) echo "uso: backup.sh completo | diferencial | verificar | situacao | proteger"; exit 2 ;; esac
backup_ligado || { log "backup desligado: falta $ERP_BACKUP_ENV (veja infra/backup/LEIA-ME.md)"; exit 1; }

if [ "$tipo" = situacao ]; then pgbr info; exit 0; fi

# Um de cada vez (o pgBackRest também trava, mas assim a mensagem é clara).
mkdir -p "$ERP_RAIZ/estado"
exec 8>"$ERP_RAIZ/estado/backup.trava"
flock -n 8 || { log "outro backup em andamento; saindo"; exit 0; }

inicio=$(agora_s)
if [ "$tipo" = verificar ]; then
  # O pgBackRest 2.60 sai com código 0 mesmo achando arquivo estragado (medido no ensaio): o resultado está no texto.
  resultado="$(pgbr verify 2>&1)" || { echo "$resultado"; log "FALHOU: não consegui verificar o destino (mensagem acima)"; exit 1; }
  echo "$resultado"
  if grep -qE 'status: error|invalid|missing' <<<"$resultado"; then
    log "FALHOU: o destino tem arquivo estragado ou faltando (acima). Faça um backup completo novo (erp backup agora completo) e avise o suporte."
    exit 1
  fi
  log "verificação ok em $(duracao $(($(agora_s) - inicio)))"
  exit 0
fi

if [ "$tipo" = proteger ]; then
  export ERP_BACKUP_ARQUIVAR=on
  compose up -d --wait banco || { log "FALHOU: o banco não subiu com o envio ligado"; exit 1; }
  compose up -d || { log "FALHOU: não consegui ligar os aplicativos"; exit 1; }
  tipo=completo
fi
# Primeira vez cria a área do banco no destino; depois só confere que o destino é deste banco (o pgBackRest recusa
# um destino de outro banco, e recusa ler sem a chave certa).
pgbr stanza-create || { log "FALHOU: não consegui preparar o destino (fora do ar? chave errada? mensagem acima)"; exit 1; }
# Confere que o registro contínuo está chegando ao destino (força o envio de um pedaço e espera chegar).
pgbr check || { log "FALHOU: o registro contínuo (WAL) não está chegando ao destino (mensagem acima)"; exit 1; }
if [ "$tipo" = completo ]; then t="full"; else t="diff"; fi
pgbr backup --type="$t" || { log "FALHOU: backup $tipo (mensagem acima)"; exit 1; }
log "backup $tipo ok em $(duracao $(($(agora_s) - inicio)))"
pgbr info
