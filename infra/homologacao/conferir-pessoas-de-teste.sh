#!/usr/bin/env bash
# Conferência rápida da CI, sem Docker: o comando "erp pessoas-de-teste" (pessoas de teste da homologação, uma por cargo).
# Um "docker" de mentira anota cada chamada e não faz nada.
#   1. Sem argumentos: chama o contêiner de ferramentas da homologação (o mesmo compose e o mesmo erp.env dos outros
#      comandos), COM o terminal (-it, como o primeiro acesso: a senha é perguntada sem eco), com o script pessoas-de-teste
#      e nada mais. Roda dentro de um terminal de mentira (script), porque o comando lê de /dev/tty.
#   2. Com qualquer coisa depois: mostra o uso, sai com erro e não chama o docker.
#   3. Servidor configurado como produção (ERP_AMBIENTE=producao no erp.env, com ou sem aspas, com ou sem "export", ":"
#      ou "="): recusa e não chama o docker. Comentário com a palavra não conta. A mesma trava no treino.sh.
#   4. O compose da homologação dá às ferramentas ERP_AMBIENTE=homologacao e a chave dos segredos (sem elas, o script
#      recusa ou não cifra o CPF fictício).
# O que o script faz dentro do contêiner é conferido de verdade no ensaio da homologação (ensaio-local.sh) e nos testes
# contra o PostgreSQL (packages/dominio/testes/pessoas-de-teste.teste.ts).
# Uso: bash infra/homologacao/conferir-pessoas-de-teste.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
ERP="$PWD/infra/homologacao/erp"
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP"' EXIT
CHAMADAS="$TEMP/docker-chamado"
falha() { echo "CONFERÊNCIA DAS PESSOAS DE TESTE FALHOU: $*"; exit 1; }
ok() { echo "ok: $*"; }

mkdir -p "$TEMP/bin" "$TEMP/raiz/segredos"
cat > "$TEMP/bin/docker" <<FIM
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$CHAMADAS"
FIM
chmod 755 "$TEMP/bin/docker"
erp() { PATH="$TEMP/bin:$PATH" ERP_RAIZ="$TEMP/raiz" bash "$ERP" "$@"; }
printf 'ERP_DOMINIO=exemplo.invalid\nERP_SENHA_APP=x\n# nunca ERP_AMBIENTE=producao aqui\n' > "$TEMP/raiz/segredos/erp.env"

# 1. O caminho certo, num terminal de mentira (o comando lê a senha de /dev/tty).
saida="$(PATH="$TEMP/bin:$PATH" ERP_RAIZ="$TEMP/raiz" script -qec "bash $(printf %q "$ERP") pessoas-de-teste" /dev/null </dev/null 2>&1)" || falha "sem argumentos, saiu com erro: $saida"
esperado="compose -p erp --env-file $TEMP/raiz/segredos/erp.env -f $TEMP/raiz/codigo/infra/homologacao/compose.yml run --rm -it ferramentas pnpm -s pessoas-de-teste"
[ "$(cat "$CHAMADAS")" = "$esperado" ] || falha "chamou o docker de outro jeito: $(cat "$CHAMADAS") (esperado: $esperado)"
ok "erp pessoas-de-teste chama o contêiner de ferramentas com o terminal (a senha é perguntada) e sem argumentos"

# 2. Nada depois do comando.
recusa() {
  rm -f "$CHAMADAS"
  local saida
  saida="$(erp pessoas-de-teste "$@" 2>&1)" && falha "aceitou [$*]"
  grep -qF "uso: erp pessoas-de-teste" <<<"$saida" || falha "sem a mensagem de uso para [$*]: $saida"
  [ ! -e "$CHAMADAS" ] || falha "chamou o docker com [$*]: $(cat "$CHAMADAS")"
}
recusa maria.silva
recusa ""
recusa --help
recusa "teste.caixa; reboot"
ok "com qualquer coisa depois: uso, erro e nada no docker"

# 3. Servidor de produção: recusa antes do docker.
PRODUCAO=('ERP_AMBIENTE=producao' '  ERP_AMBIENTE: "producao"' "'ERP_AMBIENTE'='producao' # produção" 'erp_ambiente=PRODUCAO' 'export ERP_AMBIENTE=producao' '  export   ERP_AMBIENTE="producao"')
for linha in "${PRODUCAO[@]}"; do
  rm -f "$CHAMADAS"
  printf 'ERP_DOMINIO=exemplo.invalid\n%s\n' "$linha" > "$TEMP/raiz/segredos/erp.env"
  saida="$(erp pessoas-de-teste 2>&1)" && falha "aceitou num servidor de produção ($linha)"
  grep -qF "Recusado: este servidor está configurado como produção" <<<"$saida" || falha "outra mensagem na produção ($linha): $saida"
  [ ! -e "$CHAMADAS" ] || falha "chamou o docker na produção ($linha)"
done
ok "servidor configurado como produção (também com export): recusa e nada no docker"

# 3b. A mesma trava no treino.sh (erp treino ...).
for linha in "${PRODUCAO[@]}"; do
  rm -f "$CHAMADAS"
  printf 'ERP_DOMINIO=exemplo.invalid\n%s\n' "$linha" > "$TEMP/raiz/segredos/erp.env"
  saida="$(PATH="$TEMP/bin:$PATH" ERP_RAIZ="$TEMP/raiz" bash infra/homologacao/treino/treino.sh situacao 2>&1)" && falha "o treino aceitou num servidor de produção ($linha)"
  grep -qF "Treino recusado: este servidor está configurado como produção" <<<"$saida" || falha "o treino deu outra mensagem na produção ($linha): $saida"
  [ ! -e "$CHAMADAS" ] || falha "o treino chamou o docker na produção ($linha)"
done
ok "treino.sh num servidor configurado como produção (também com export): recusa e nada no docker"

# 4. O compose dá às ferramentas a declaração de homologação e a chave dos segredos.
ferramentas="$(sed -n '/^  ferramentas:/,/^  [a-z]/p' infra/homologacao/compose.yml)"
grep -qE '^      ERP_AMBIENTE: homologacao$' <<<"$ferramentas" || falha "as ferramentas da homologação sem ERP_AMBIENTE: homologacao"
grep -qF 'ERP_CHAVE_SEGREDOS: ${ERP_CHAVE_SEGREDOS:?}' <<<"$ferramentas" || falha "as ferramentas da homologação sem a chave dos segredos"
grep -qF '"pessoas-de-teste": "tsx scripts/pessoas-de-teste.ts"' package.json || falha "package.json sem o script pessoas-de-teste"
# A senha das pessoas de teste é digitada no servidor; o repositório é público e não guarda nenhuma (revisão do PR 389).
# (O texto da senha que o responsável escolheu é montado aqui em duas partes, para nem este arquivo tê-lo inteiro.)
proibida="0123""456789"
for f in packages/dominio/src/pessoas-de-teste.ts scripts/pessoas-de-teste.ts packages/dominio/testes/pessoas-de-teste.teste.ts infra/homologacao/LEIA-ME.md infra/homologacao/erp infra/homologacao/ensaio-local.sh docs/decisoes/0011-matriz-de-permissoes-e-acesso.md; do
  ! grep -qF "$proibida" "$f" || falha "a senha de teste está escrita em $f"
done
ok "as ferramentas da homologação declaram ERP_AMBIENTE=homologacao e recebem a chave dos segredos; o script existe; nenhuma senha de teste no repositório"
echo "CONFERÊNCIA DAS PESSOAS DE TESTE: tudo certo."
