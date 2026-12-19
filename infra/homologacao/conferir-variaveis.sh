#!/usr/bin/env bash
# Conferência rápida da CI (decisão 0067), sem Docker: toda variável exigida com ":?" no compose da homologação e no do
# treino precisa ser criada no servidor, senão o "compose up" recusa o arquivo inteiro e a versão não sobe.
#  - Servidor ANTIGO: roda o atualizar.sh de verdade, numa pasta temporária, com o erp.env que todo servidor tem desde
#    o primeiro dia; ele cria as senhas que faltam e para no "git fetch" (não há código ali). Confere o erp.env.
#    O mesmo com o treino.sh ("erp treino atualizar") e um treino.env antigo, com um docker de mentira.
#  - Servidor NOVO: o preparar-servidor.sh (só roda como root num Ubuntu) tem de escrever cada variável.
# Uso: bash infra/homologacao/conferir-variaveis.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
AQUI="$PWD/infra/homologacao"
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP"' EXIT
erros=0
falta() { echo "FALTA: $*"; erros=$((erros + 1)); }

# As que todo servidor tem desde o primeiro preparar-servidor.sh. NUNCA aumente estas listas: variável nova vai para o
# atualizar.sh (ou o treino.sh, "também num treino.env antigo") E para o preparar-servidor.sh.
ORIGINAIS_HOMOLOGACAO="ERP_DOMINIO ERP_SENHA_POSTGRES ERP_SENHA_DONO ERP_SENHA_APP ERP_SENHA_WORKER ERP_CHAVE_SEGREDOS"
ORIGINAIS_TREINO="ERP_DOMINIO ERP_TREINO_SENHA_POSTGRES ERP_TREINO_SENHA_DONO ERP_TREINO_SENHA_APP ERP_TREINO_SENHA_WORKER ERP_TREINO_CHAVE_SEGREDOS"
# ERP_VERSAO não é segredo: quem chama o compose passa a versão.
exigidas() { grep -oE '\$\{[A-Za-z0-9_]+:\?' "$1" | sed -E 's/^\$\{//; s/:\?$//' | grep -vx ERP_VERSAO | sort -u; }
antigo() { for v in "$@"; do echo "$v=valor-antigo"; done; }

# 1. Servidor antigo: o atualizador. Um docker de mentira que recusa tudo e o comando erp numa pasta temporária: se um
#    dia o atualizador chamar o docker antes do "git fetch", nada de verdade é tocado nesta máquina.
mkdir -p "$TEMP/homologacao/segredos" "$TEMP/docker-recusa" "$TEMP/bin"
printf '#!/usr/bin/env bash\nexit 1\n' > "$TEMP/docker-recusa/docker"
chmod 755 "$TEMP/docker-recusa/docker"
# shellcheck disable=SC2086
antigo $ORIGINAIS_HOMOLOGACAO > "$TEMP/homologacao/segredos/erp.env"
saida="$(PATH="$TEMP/docker-recusa:$PATH" ERP_RAIZ="$TEMP/homologacao" ERP_BIN="$TEMP/bin" bash "$AQUI/atualizar.sh" 2>&1)" && { echo "$saida"; echo "o atualizar.sh devia parar no git fetch"; exit 1; }
# O git diz que não achou a pasta do código: sinal de que o atualizador chegou ao fetch (as senhas vêm antes).
grep -qF "$TEMP/homologacao/codigo" <<<"$saida" || { echo "$saida"; echo "o atualizar.sh parou antes do git fetch (mensagem acima)"; exit 1; }
while read -r v; do
  grep -q "^$v=" "$TEMP/homologacao/segredos/erp.env" || falta "$v: exigida em infra/homologacao/compose.yml e o atualizar.sh não cria num servidor antigo"
  grep -qE "^$v=|'\^$v='" "$AQUI/preparar-servidor.sh" || falta "$v: exigida em infra/homologacao/compose.yml e o preparar-servidor.sh não cria"
done < <(exigidas "$AQUI/compose.yml")
# Avisos no celular (decisão 0071): as chaves do Web Push são opcionais no compose (sem elas, os avisos ficam desligados e
# nada mais para), então não entram na lista acima; mas o atualizador e o preparo do servidor têm de criá-las.
for v in ERP_WEB_PUSH_CHAVE_PRIVADA:43 ERP_WEB_PUSH_CHAVE_PUBLICA:87; do
  valor="$(sed -n "s/^${v%%:*}=//p" "$TEMP/homologacao/segredos/erp.env")"
  [ "${#valor}" = "${v##*:}" ] || falta "${v%%:*}: o atualizar.sh não criou (ou criou com outro tamanho) num servidor antigo"
done
grep -q 'chaves_web_push >> "$RAIZ/segredos/erp.env"' "$AQUI/preparar-servidor.sh" || falta "ERP_WEB_PUSH_CHAVE_*: o preparar-servidor.sh não cria"

# 1b. O kit de recuperação (revisão do PR 363, item 3): leva a chave dos segredos e o par do Web Push; colado num servidor
#     novo (que o preparo criou com chaves novas), deixa as três iguais às do original e não mexe em mais nada.
# shellcheck source=infra/backup/kit.sh
. "$PWD/infra/backup/kit.sh"
original="$TEMP/homologacao/segredos/erp.env"
for v in ERP_CHAVE_SEGREDOS ERP_WEB_PUSH_CHAVE_PRIVADA ERP_WEB_PUSH_CHAVE_PUBLICA; do
  linhas_do_kit "$original" | grep -q "^$v=" || falta "$v: não vai no kit de recuperação (infra/backup/kit.sh)"
done
grep -q 'linhas_do_kit "$RAIZ/segredos/erp.env"' "$AQUI/erp" || falta "o 'erp backup kit' não mostra as linhas do kit (infra/backup/kit.sh)"
novo="$TEMP/novo.env"
# shellcheck source=infra/homologacao/chaves-web-push.sh
. "$AQUI/chaves-web-push.sh"
{ echo "ERP_DOMINIO=novo.exemplo"; echo "ERP_SENHA_POSTGRES=senha-do-novo"; echo "ERP_CHAVE_SEGREDOS=chave-do-novo"; chaves_web_push; } >"$novo"
{ echo "----- só estas linhas -----"; linhas_do_kit "$original"; echo "-----"; } | colar_kit "$novo" 2>/dev/null || falta "colar_kit recusou o kit do original"
[ "$(linhas_do_kit "$novo")" = "$(linhas_do_kit "$original")" ] || falta "colar_kit: as chaves do servidor novo não ficaram iguais às do original"
grep -qx 'ERP_SENHA_POSTGRES=senha-do-novo' "$novo" && grep -qx 'ERP_DOMINIO=novo.exemplo' "$novo" || falta "colar_kit mexeu no que não é do kit"
[ "$(stat -c %a "$novo")" = 600 ] || falta "colar_kit: o erp.env ficou sem a permissão 600"
antes="$(sha256sum "$novo")"
for ruim in "ERP_SENHA_POSTGRES=trocada" "ERP_WEB_PUSH_CHAVE_PRIVADA=$(linhas_do_kit "$original" | sed -n 's/^ERP_WEB_PUSH_CHAVE_PRIVADA=//p')" 'ERP_CHAVE_SEGREDOS=x;rm -rf /' "texto qualquer"; do
  printf '%s\n' "$ruim" | colar_kit "$novo" 2>/dev/null && falta "colar_kit aceitou uma linha que não devia: ${ruim%%=*}"
done
[ "$(sha256sum "$novo")" = "$antes" ] || falta "colar_kit mexeu no arquivo ao recusar"

# 2. Treino antigo: o treino.sh cria as senhas antes de qualquer compose; o docker de mentira só diz que a rede existe
#    e recusa o resto, e o treino.sh para logo depois das senhas.
mkdir -p "$TEMP/treino/segredos" "$TEMP/treino/estado" "$TEMP/bin"
echo "ERP_DOMINIO=exemplo.test" > "$TEMP/treino/segredos/erp.env"
echo "versao-de-mentira" > "$TEMP/treino/estado/atual"
# shellcheck disable=SC2086
antigo $ORIGINAIS_TREINO > "$TEMP/treino/segredos/treino.env"
printf '#!/usr/bin/env bash\n[ "${1:-} ${2:-}" = "network inspect" ] && exit 0\nexit 1\n' > "$TEMP/bin/docker"
chmod 755 "$TEMP/bin/docker"
PATH="$TEMP/bin:$PATH" ERP_RAIZ="$TEMP/treino" bash "$AQUI/treino/treino.sh" atualizar >/dev/null 2>&1 || true
while read -r v; do
  grep -q "^$v=" "$TEMP/treino/segredos/treino.env" || falta "$v: exigida em infra/homologacao/treino/compose.yml e o treino.sh não cria num treino.env antigo"
done < <(exigidas "$AQUI/treino/compose.yml")

if [ "$erros" -gt 0 ]; then
  echo "CONFERÊNCIA DAS VARIÁVEIS FALHOU ($erros). Toda variável nova com \":?\" no compose precisa ser criada pelo"
  echo "atualizar.sh (servidor antigo) e pelo preparar-servidor.sh (servidor novo); no treino, pelo treino.sh"
  echo "(\"também num treino.env antigo\"). Decisão 0067."
  exit 1
fi
echo "ok: toda variável exigida pelos compose da homologação e do treino é criada num servidor antigo e num novo"
