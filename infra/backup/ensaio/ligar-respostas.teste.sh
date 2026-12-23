#!/usr/bin/env bash
# Teste das respostas do ligar.sh (ler_destino_do_backup, comum.sh), sem servidor e sem Docker: espaço, tabulação e
# fim de linha do Windows (\r) colados no começo ou no fim saem; "https://" e "/" no fim do endereço saem; o que é
# estranho no meio continua recusado; o segredo nunca aparece na saída. Todos os dados são de mentira.
set -euo pipefail
cd "$(dirname "$0")/../../.."
. infra/backup/comum.sh
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP"' EXIT
CR=$'\r'
falhou() { echo "FALHOU: $*"; exit 1; }

# responder <texto da entrada> [sem-enter]: roda a leitura com essa entrada (com fim de linha no fim, ou sem, com
# "sem-enter"); guarda o código de saída em $codigo e a saída em $TEMP/saida.
responder() {
  unset endpoint regiao balde chave segredo
  codigo=0
  local fim=$'\n'
  [ "${2:-}" = sem-enter ] && fim=""
  ler_destino_do_backup < <(printf '%s%s' "$1" "$fim") >"$TEMP/saida" 2>&1 || codigo=$?
}
igual() { [ "${!1}" = "$2" ] || falhou "$3: $1 veio '${!1}', esperava '$2'"; }
# recusou <mensagem esperada> <caso>: a leitura recusou com exatamente essa mensagem.
recusou() {
  if [ "$codigo" != 1 ] || ! grep -qxF -- "$1" "$TEMP/saida"; then falhou "$2: esperava '$1', veio '$(cat "$TEMP/saida")'"; fi
}
sem_segredo() { ! grep -qF -- "$1" "$TEMP/saida" || falhou "$2: o segredo apareceu na saída"; }

# 1. Tudo limpo: fica igual.
responder "s3.us-east-005.backblazeb2.com
us-east-005
erp-backup
005aBcD
K005segredo+/=abc"
[ "$codigo" = 0 ] || falhou "limpo: recusou ($(cat "$TEMP/saida"))"
igual endpoint s3.us-east-005.backblazeb2.com limpo
igual segredo K005segredo+/=abc limpo
sem_segredo K005segredo limpo
echo "ok: respostas limpas ficam iguais"

# 2. Coladas com espaço, tabulação e \r no começo e no fim; endereço com https:// e / no fim.
responder "  https://s3.us-east-005.backblazeb2.com/ $CR
	us-east-005 $CR
 erp-backup	$CR
 005aBcD $CR
  K005segredo+/=abc	 $CR"
[ "$codigo" = 0 ] || falhou "coladas: recusou ($(cat "$TEMP/saida"))"
igual endpoint s3.us-east-005.backblazeb2.com coladas
igual regiao us-east-005 coladas
igual balde erp-backup coladas
igual chave 005aBcD coladas
igual segredo K005segredo+/=abc coladas
sem_segredo K005segredo coladas
printf '%s\n' 'ok: espaço, tabulação e \r no começo e no fim saem; https:// e / do endereço saem'

# 3. HTTPS:// em maiúsculas e mais de uma / no fim; a última linha termina em \r, sem fim de linha.
responder "HTTPS://s3.exemplo.com.br//
sa-east-1
balde
chave
segredo-sem-enter$CR"
[ "$codigo" = 0 ] || falhou "maiúsculas: recusou ($(cat "$TEMP/saida"))"
igual endpoint s3.exemplo.com.br maiúsculas
igual segredo segredo-sem-enter maiúsculas
echo "ok: HTTPS:// em maiúsculas e // no fim saem"

# 4. Espaço NO MEIO do segredo: continua recusado, sem mostrar o segredo.
responder "s3.exemplo.com
sa-east-1
balde
chave
K005meio com-espaco"
recusou "Caractere estranho em segredo (copie de novo do painel)." "espaço no meio"
sem_segredo K005meio "espaço no meio"
echo "ok: espaço no meio do segredo continua recusado, sem mostrar o segredo"

# 5. \r no meio (duas linhas coladas numa) e aspas: recusados.
responder "s3.exemplo.com
sa-east-1
balde
ch${CR}ave
segredo"
recusou "Caractere estranho em chave (copie de novo do painel)." "\\r no meio"
responder "s3.exemplo.com
sa-east-1
\"balde\"
chave
segredo"
recusou "Caractere estranho em balde (copie de novo do painel)." "aspas"
printf '%s\n' 'ok: \r no meio e aspas continuam recusados'

# 6. Só espaço e \r: conta como não preenchido. Só "https://" no endereço também.
responder "s3.exemplo.com
   $CR
balde
chave
segredo"
recusou "Faltou preencher: regiao" "região vazia"
responder " https:// $CR
sa-east-1
balde
chave
segredo"
recusou "Faltou preencher: endpoint" "só https://"
printf '%s\n' 'ok: resposta só com espaço, \r ou https:// conta como não preenchida'

# 7. A entrada acabou antes do segredo: recusa, não segue com o segredo vazio.
responder "s3.exemplo.com
sa-east-1
balde"
recusou "Faltou preencher: chave" "entrada curta"
echo "ok: entrada que acaba antes do fim é recusada"
