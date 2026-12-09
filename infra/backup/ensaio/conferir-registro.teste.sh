#!/usr/bin/env bash
# Teste da conferência de buracos no registro (conferir_registro, comum.sh), sem Docker: linha do tempo inteira,
# buraco, troca de linha numa restauração, pedaço de linha mais velha que não tapa buraco, passagem de log. (E22, 0049)
set -euo pipefail
cd "$(dirname "$0")/../../.."
. infra/backup/comum.sh
seg() { printf '16-1/%08X%08X/%08X%08X%08X-abc.zst\n' "$1" "$2" "$1" "$2" "$3"; }
t() { local esperado="$1"; shift; local r; r="$(printf '%s\n' "$@" | conferir_registro 000000010000000000000003)"; [ "$r" = "$esperado" ] && echo "ok: $esperado" || { echo "FALHOU: esperava '$esperado', veio '$r'"; exit 1; }; }
t "ok 3" "$(seg 1 0 3)" "$(seg 1 0 4)" "$(seg 1 0 5)"
t "buraco 000000010000000000000004" "$(seg 1 0 3)" "$(seg 1 0 5)"
# Restaurou no 5: linha 2 começa no 5 (o 5 da linha 1 ficou .partial) e segue.
t "ok 5" "$(seg 1 0 3)" "$(seg 1 0 4)" "16-1/0000000100000000/000000010000000000000005.partial-abc.zst" "$(seg 2 0 5)" "$(seg 2 0 6)" "$(seg 2 0 7)" "16-1/00000002.history"
# Buraco na linha 2: o 6 só existe na linha 1 (mais velha), que não vale depois da troca.
t "buraco 000000020000000000000006" "$(seg 1 0 3)" "$(seg 1 0 4)" "$(seg 2 0 5)" "$(seg 1 0 6)" "$(seg 2 0 7)"
# A linha 1 segue no destino além do ponto da troca (futuro abandonado: 5 a 8); a linha 2 começa no 5 e perdeu o 7.
# O 7 da linha 1 NÃO tapa o buraco da linha 2.
t "buraco 000000020000000000000007" "$(seg 1 0 3)" "$(seg 1 0 4)" "$(seg 1 0 5)" "$(seg 1 0 6)" "$(seg 1 0 7)" "$(seg 1 0 8)" "$(seg 2 0 5)" "$(seg 2 0 6)" "$(seg 2 0 8)"
t "ok 6" "$(seg 1 0 3)" "$(seg 1 0 4)" "$(seg 1 0 5)" "$(seg 1 0 6)" "$(seg 1 0 7)" "$(seg 2 0 5)" "$(seg 2 0 6)" "$(seg 2 0 7)" "$(seg 2 0 8)"
# Passagem de log (00000000000000FF -> 0000000100000000).
t2="$(printf "%s\n" "16-1/0000000100000000/0000000100000000000000FF-a.zst" "16-1/0000000100000001/000000010000000100000000-a.zst" | conferir_registro 0000000100000000000000FF)"
[ "$t2" = "ok 2" ] && echo "ok: passagem de log" || { echo "FALHOU: passagem de log ($t2)"; exit 1; }
