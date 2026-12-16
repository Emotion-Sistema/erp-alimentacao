#!/usr/bin/env bash
# Conferência rápida da CI (decisão 0067), sem Docker: a SEGURANÇA da passagem de vez do atualizador da homologação.
# O atualizador roda como root no servidor; antes de passar a vez ao atualizar.sh de um commit, ele confere que o commit
# está na main, vem depois da versão no ar e não foi recusado. Aqui cada commit traz um atualizar.sh que grava uma MARCA
# quando roda, e um "docker" de mentira recusa tudo e anota cada chamada.
#   0. Controle: um commit bom (na main, depois do no ar) roda o atualizar.sh dele, uma vez, com a tentativa contada 1.
#   1. A branch homologacao fora da main: recusada, a marca não existe.
#   2. Um commit já recusado: nada roda.
#   3. Um commit anterior ao que está no ar: recusado, a marca não existe.
#   4. ERP_ATUALIZADOR_TROCADO com o descritor 9 aberto em outro arquivo (não na trava): recusado.
#   5. O atualizar.sh novo quebra no meio (erro de lógica) com a versão anterior no ar: quem passou a vez volta a
#      anterior (código e "compose up" dela), conta a tentativa uma vez só e, na 3ª falha, recusa a versão.
#   6. O atualizar.sh novo troca a versão no ar e depois sai com erro: quem passou a vez NÃO volta.
# Uso: bash infra/homologacao/conferir-atualizador.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
ATUALIZADOR="$PWD/infra/homologacao/atualizar.sh"
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP"' EXIT
ORIGEM="$TEMP/origem.git"
OBRA="$TEMP/obra"
RAIZ="$TEMP/raiz"
MARCA="$TEMP/marca"
CHAMADAS="$TEMP/docker-chamado"
SAIDA="$TEMP/saida"
falha() { echo "CONFERÊNCIA DO ATUALIZADOR FALHOU: $*"; [ -f "$SAIDA" ] && sed 's/^/    /' "$SAIDA"; exit 1; }
ok() { echo "ok: $*"; }

# O docker de mentira: anota a chamada (com a versão pedida) e recusa.
mkdir -p "$TEMP/ferramentas"
cat > "$TEMP/ferramentas/docker" <<FIM
#!/usr/bin/env bash
echo "ERP_VERSAO=\${ERP_VERSAO:-} \$*" >> "$CHAMADAS"
exit 1
FIM
chmod 755 "$TEMP/ferramentas/docker"

g() { git -C "$OBRA" -c user.name=conferencia -c user.email=conferencia@exemplo.test "$@"; }
# Um commit em cima de $1 com o atualizar.sh desta obra e a linha $2 logo depois do "set -euo pipefail".
commit_com() {
  g checkout -q --detach "$1"
  sed "/^set -euo pipefail\$/a $2" "$ATUALIZADOR" > "$OBRA/infra/homologacao/atualizar.sh"
  [ "$(grep -cF -- "$2" "$OBRA/infra/homologacao/atualizar.sh")" = 1 ] || falha "não consegui pôr a linha de teste no atualizar.sh"
  g commit -q -am "conferência: $3"
  g rev-parse HEAD
}
# "GitHub" de mentira: main e homologacao onde se quiser (os commits vão junto).
publicar() { # publicar <main> <homologacao>
  local c
  for c in "$1" "$2"; do g -c push.negotiate=false push -q "$ORIGEM" "$c:refs/obra/$c"; done
  git -C "$ORIGEM" update-ref refs/heads/main "$1"
  git -C "$ORIGEM" update-ref refs/heads/homologacao "$2"
}
# Roda o atualizador instalado como o systemd roda; devolve o código de saída.
rodar() {
  local rc=0
  PATH="$TEMP/ferramentas:$PATH" ERP_RAIZ="$RAIZ" ERP_BIN="$TEMP/bin-erp" "$@" "$RAIZ/bin/atualizar.sh" > "$SAIDA" 2>&1 || rc=$?
  return "$rc"
}
limpar_estado() { rm -f "$MARCA" "$CHAMADAS" "$RAIZ/estado/recusadas" "$RAIZ"/estado/tentativas-*; }

# Servidor de mentira na versão A, com o atualizar.sh desta obra instalado.
git init -q --bare "$ORIGEM"
git -C "$ORIGEM" symbolic-ref HEAD refs/heads/main
git init -q "$OBRA"
mkdir -p "$OBRA/infra/homologacao"
cp "$ATUALIZADOR" "$OBRA/infra/homologacao/atualizar.sh"
g add -A
g commit -q -m "conferência: versão no ar"
A="$(g rev-parse HEAD)"
publicar "$A" "$A"
git clone -q "$ORIGEM" "$RAIZ/codigo"
git -C "$RAIZ/codigo" checkout -q --detach "$A"
mkdir -p "$RAIZ/bin" "$RAIZ/estado" "$TEMP/bin-erp"
install -m 755 "$ATUALIZADOR" "$RAIZ/bin/atualizar.sh"
echo "$A" > "$RAIZ/estado/atual"

# O atualizar.sh "com marca": grava quem rodou e a contagem de tentativas que viu, e sai sem fazer nada.
GRAVA_MARCA='echo "rodou ${ERP_ATUALIZADOR_TROCADO:-sem-troca} tentativas=$(cat "$ERP_RAIZ/estado/tentativas-${ERP_ATUALIZADOR_TROCADO:-x}" 2>/dev/null)" >> "'"$MARCA"'"; exit 0'
BOM="$(commit_com "$A" "$GRAVA_MARCA" "atualizar.sh com marca")"

# 0. Controle: sem ele, "a marca não existe" não provaria nada.
publicar "$BOM" "$BOM"
rodar || falha "controle: o atualizador saiu com erro"
[ "$(cat "$MARCA" 2>/dev/null)" = "rodou $BOM tentativas=1" ] || falha "controle: o atualizar.sh do commit bom não rodou uma vez com a tentativa 1 (marca: $(cat "$MARCA" 2>/dev/null))"
[ ! -e "$CHAMADAS" ] || falha "controle: chamou o docker"
ok "controle: um commit na main, depois do no ar, roda o atualizar.sh dele uma vez (tentativa 1)"
limpar_estado

# 1. homologacao fora da main.
FORA="$(commit_com "$A" "$GRAVA_MARCA # fora da main" "fora da main")"
publicar "$A" "$FORA"
if rodar; then falha "fora da main: devia sair com erro"; fi
grep -q "RECUSADA: $FORA não está na main" "$SAIDA" || falha "fora da main: não avisou"
grep -qx "$FORA" "$RAIZ/estado/recusadas" || falha "fora da main: não entrou nas recusadas"
rodar || falha "fora da main (2ª vez): devia sair sem erro, já recusada"
[ ! -e "$MARCA" ] || falha "fora da main: o atualizar.sh do commit rodou"
[ ! -e "$CHAMADAS" ] || falha "fora da main: chamou o docker"
ok "homologacao fora da main: recusada, o atualizar.sh dela não roda (nem na 2ª vez)"
limpar_estado

# 2. Commit já recusado (o mesmo BOM do controle, que roda quando não está na lista).
publicar "$BOM" "$BOM"
echo "$BOM" > "$RAIZ/estado/recusadas"
rodar || falha "já recusado: devia sair sem erro"
[ ! -e "$MARCA" ] || falha "já recusado: o atualizar.sh do commit rodou"
[ ! -e "$RAIZ/estado/tentativas-$BOM" ] || falha "já recusado: contou tentativa"
[ ! -e "$CHAMADAS" ] || falha "já recusado: chamou o docker"
ok "commit já recusado: nada roda"
limpar_estado

# 3. Commit anterior ao que está no ar (na main, mas para trás).
g checkout -q --detach "$BOM"
g commit -q --allow-empty -m "conferência: depois do BOM"
DEPOIS="$(g rev-parse HEAD)"
publicar "$DEPOIS" "$BOM"
echo "$DEPOIS" > "$RAIZ/estado/atual"
if rodar; then falha "anterior ao no ar: devia sair com erro"; fi
grep -q "RECUSADA: $BOM não vem depois da versão no ar ($DEPOIS)" "$SAIDA" || falha "anterior ao no ar: não avisou"
[ ! -e "$MARCA" ] || falha "anterior ao no ar: o atualizar.sh do commit rodou"
[ ! -e "$CHAMADAS" ] || falha "anterior ao no ar: chamou o docker"
ok "commit anterior ao que está no ar: recusado, o atualizar.sh dele não roda"
echo "$A" > "$RAIZ/estado/atual"
limpar_estado

# 4. ERP_ATUALIZADOR_TROCADO com o descritor 9 em outro arquivo: recusado antes de tudo.
publicar "$BOM" "$BOM"
if rodar env ERP_ATUALIZADOR_TROCADO="$BOM" 9>"$TEMP/outro-arquivo"; then falha "descritor 9 fora da trava: devia sair com erro"; fi
grep -q "RECUSADO: ERP_ATUALIZADOR_TROCADO com o descritor 9 fora da trava" "$SAIDA" || falha "descritor 9 fora da trava: não avisou"
[ ! -e "$MARCA" ] || falha "descritor 9 fora da trava: o atualizar.sh do commit rodou"
[ ! -e "$RAIZ/estado/tentativas-$BOM" ] || falha "descritor 9 fora da trava: mexeu nas tentativas"
[ ! -e "$CHAMADAS" ] || falha "descritor 9 fora da trava: chamou o docker"
# Sem o descritor 9 aberto, a variável não vale: é uma execução comum (conta a tentativa e passa a vez, uma vez).
rodar env ERP_ATUALIZADOR_TROCADO="$BOM" || falha "variável sem descritor 9: saiu com erro"
[ "$(cat "$MARCA" 2>/dev/null)" = "rodou $BOM tentativas=1" ] || falha "variável sem descritor 9: não foi uma execução comum (marca: $(cat "$MARCA" 2>/dev/null))"
ok "ERP_ATUALIZADOR_TROCADO com o descritor 9 fora da trava: recusado; sem o descritor 9: execução comum"
limpar_estado

# 5. Erro de lógica no atualizar.sh novo, com a versão anterior no ar: quem passou a vez volta a anterior.
QUEBRA='echo x >> "'"$TEMP"'/rodadas"; exit 7'
LOGICA="$(commit_com "$A" "$QUEBRA" "erro de lógica")"
publicar "$LOGICA" "$LOGICA"
git -C "$RAIZ/codigo" fetch -q origin +refs/heads/main:refs/remotes/origin/main
for vez in 1 2 3; do
  rm -f "$CHAMADAS"
  git -C "$RAIZ/codigo" checkout -q --detach "$LOGICA"   # como se o novo já tivesse trocado o código
  rc=0; rodar || rc=$?
  [ "$rc" = 7 ] || falha "erro de lógica ($vez): saiu com $rc, devia sair com o erro do novo (7)"
  grep -q "saiu com erro (7) e a versão no ar continua $A: confiro a volta" "$SAIDA" || falha "erro de lógica ($vez): não conferiu a volta"
  [ "$(git -C "$RAIZ/codigo" rev-parse HEAD)" = "$A" ] || falha "erro de lógica ($vez): o código não voltou para a versão no ar"
  grep -q "^ERP_VERSAO=$A compose .* up -d --remove-orphans gestao loja site worker caddy\$" "$CHAMADAS" || falha "erro de lógica ($vez): não subiu de novo os aplicativos da versão no ar"
  [ "$(cat "$RAIZ/estado/tentativas-$LOGICA")" = "$vez" ] || falha "erro de lógica ($vez): tentativas $(cat "$RAIZ/estado/tentativas-$LOGICA"), devia ser $vez"
  [ "$(cat "$RAIZ/estado/atual")" = "$A" ] || falha "erro de lógica ($vez): a versão no ar mudou"
done
if rodar; then falha "erro de lógica (4ª): devia recusar"; fi
grep -q "falhou 3 vezes" "$SAIDA" || falha "erro de lógica (4ª): não recusou depois de 3 tentativas"
[ "$(wc -l < "$TEMP/rodadas")" = 3 ] || falha "erro de lógica: o novo rodou $(wc -l < "$TEMP/rodadas") vezes, devia rodar 3"
ok "atualizar.sh novo com erro de lógica: quem passou a vez volta a versão no ar (código e aplicativos), conta 1 tentativa por vez e recusa na 3ª"
limpar_estado

# 6. O novo troca a versão no ar e depois sai com erro: não é para voltar.
TROCA_E_QUEBRA='echo "${ERP_ATUALIZADOR_TROCADO}" > "$ERP_RAIZ/estado/atual"; exit 5'
SUBIU="$(commit_com "$A" "$TROCA_E_QUEBRA" "sobe e sai com erro")"
publicar "$SUBIU" "$SUBIU"
rc=0; rodar || rc=$?
[ "$rc" = 5 ] || falha "subiu e saiu com erro: saiu com $rc, devia sair com 5"
[ ! -e "$CHAMADAS" ] || falha "subiu e saiu com erro: chamou o docker (tentou voltar uma versão que já subiu)"
grep -q "confiro a volta" "$SAIDA" && falha "subiu e saiu com erro: tentou voltar"
[ "$(cat "$RAIZ/estado/atual")" = "$SUBIU" ] || falha "subiu e saiu com erro: a versão no ar devia ser a nova"
ok "o novo já trocou a versão no ar e saiu com erro: quem passou a vez não volta"

echo "ok: a passagem de vez do atualizador só roda o atualizar.sh de commit da main, para a frente e não recusado, e volta a versão no ar se o novo quebrar no meio"
