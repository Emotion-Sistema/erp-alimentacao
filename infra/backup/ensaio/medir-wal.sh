#!/usr/bin/env bash
# SÓ ENSAIO (E22, decisão 0049, ajuste 6 do revisor): quanto registro (WAL) e quantos envios ao destino o sistema PARADO
# (worker ligado, ninguém usando) gera por dia, com o batimento do worker como está e com o batimento sem gerar WAL
# (tabela UNLOGGED). Cada medição dura ERP_MEDIR_MINUTOS (padrão 5) e é projetada para 24 h.
# Uso: bash infra/backup/ensaio/medir-wal.sh   (na sessão: ERP_CA_EXTRA=... ERP_ENSAIO_ESPELHO=... ERP_ENSAIO_REAPROVEITAR=1)
set -euo pipefail
cd "$(dirname "$0")/../../.."
. infra/backup/ensaio/comum-ensaio.sh
P=e22-medir
MIN="${ERP_MEDIR_MINUTOS:-5}"

preparar_ensaio
subir_original "$P"
script_no "$P" backup.sh completo >/dev/null 2>&1 || falha "backup completo"
sleep 60 # o worker acaba de subir: deixa assentar

medir() { # medir <rótulo>
  local l0 a0 l1 a1 bytes envios
  read -r l0 a0 <<<"$(sql_no "$P" "SELECT pg_current_wal_lsn() - '0/0', archived_count FROM pg_stat_archiver" | tr '|' ' ')"
  sleep $((MIN * 60))
  read -r l1 a1 <<<"$(sql_no "$P" "SELECT pg_current_wal_lsn() - '0/0', archived_count FROM pg_stat_archiver" | tr '|' ' ')"
  bytes=$(((${l1%.*} - ${l0%.*}) * 1440 / MIN))
  envios=$(((a1 - a0) * 1440 / MIN))
  echo "$1: registro gerado ~$((bytes / 1024 / 1024)) MB/dia; envios ao destino ~$envios/dia (em $MIN min: $(((${l1%.*} - ${l0%.*}) / 1024)) KB, $((a1 - a0)) envio(s))"
}
titulo "Sistema parado, batimento como está (tabela normal)"
medir "com batimento"
titulo "Sistema parado, batimento sem gerar WAL (UNLOGGED)"
sql_no "$P" "ALTER TABLE processo_batimento SET UNLOGGED" >/dev/null
medir "batimento UNLOGGED"
titulo "Sistema parado, sem worker (o que sobra é do próprio PostgreSQL e do aplicativo)"
no "$P" stop worker >/dev/null
medir "sem worker"
echo
echo "Tamanho real de um envio no destino (zstd, criptografado): $(no_destino "
import statistics
k = [x for x in todos('erp-ensaio/archive/erp/') if x.split('/')[-1][:24].isalnum() and '.history' not in x and '.backup' not in x]
t = [c.head_object(Bucket=B, Key=x)['ContentLength'] for x in k]
print(f'{len(t)} pedaços, mediana {int(statistics.median(t)) // 1024} KB, maior {max(t) // 1024} KB')")"
