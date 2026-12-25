#!/usr/bin/env bash
# Ensaio do AMBIENTE DE TREINO (E24, decisão 0050) numa máquina com Docker, sem tocar em servidor nenhum: a mesma
# imagem, o mesmo compose e o mesmo `erp treino` (treino.sh) do servidor, numa pasta temporária, e o Caddyfile da
# homologação com a porta do treino. Confere: o banco nasce com a marca e os dados fictícios; gestão, loja e worker sobem
# com a faixa e conferem o banco ao ligar; a gestão apontada para um banco que não é de treino PARA; o papel do aplicativo
# não apaga; a porta (basic_auth) barra quem não tem a senha; quem já fez o roteiro sobrevive ao zerar, inclusive com o
# banco parado (desligar e depois zerar) e quando guardar falha (o zerar para sem apagar nada); e os avisos no celular
# (par do Web Push próprio do treino; a loja mostra a pública, o worker tem a privada certa e liga os avisos).
# Uso: bash infra/homologacao/treino/ensaio-treino.sh   (na sessão do Claude: ERP_CA_EXTRA=/root/.ccr/ca-bundle.crt)
# Sem "comando | grep -q": com pipefail, o grep que para cedo mata o comando com SIGPIPE (saída 141) e o ensaio falharia
# com o resultado certo. A saída vai para uma variável e o grep procura nela.
set -euo pipefail
cd "$(dirname "$0")/../../.."
VERSAO="${ERP_VERSAO_ENSAIO:-$(printf '%040d' 0 | tr 0 d)}"
TEMP="$(mktemp -d)"
REDE="e24-ensaio-treino-borda"
CADDY="e24-ensaio-treino-caddy"
export ERP_RAIZ="$TEMP" ERP_REDE_DO_TREINO="$REDE"
compose() { ERP_VERSAO="$VERSAO" docker compose -p erp-treino --env-file "$TEMP/segredos/treino.env" -f infra/homologacao/treino/compose.yml "$@"; }
treino() { bash infra/homologacao/treino/treino.sh "$@"; }
limpar() {
  docker rm -f "$CADDY" >/dev/null 2>&1 || true
  [ -f "$TEMP/segredos/treino.env" ] && compose --profile ferramentas down -v --remove-orphans >/dev/null 2>&1 || true
  docker network rm "$REDE" >/dev/null 2>&1 || true
  rm -rf "$TEMP"
}
trap limpar EXIT
falha() { echo "ENSAIO DO TREINO FALHOU: $*"; compose logs --tail 30 || true; exit 1; }
ok() { echo "ok: $*"; }
tem() { grep -q -- "$1" <<<"$2"; }

# O que o servidor teria: a versão no ar, o código, o domínio da homologação e a rede do Caddy com o treino.
mkdir -p "$TEMP/estado" "$TEMP/segredos" "$TEMP/caddy"
echo "$VERSAO" > "$TEMP/estado/atual"
ln -s "$PWD" "$TEMP/codigo"
echo "ERP_DOMINIO=localhost" > "$TEMP/segredos/erp.env"
docker network create "$REDE" >/dev/null

# Banco do treino e Caddy (o do "erp treino ligar", que gera o hash da senha, e o da porta, mais abaixo) baixados antes,
# com tentativas: o compose e o "docker run" baixariam uma vez só (429 do espelho em 16/12/2026). A montagem também.
# shellcheck source=infra/homologacao/ensaio-comum.sh
. infra/homologacao/ensaio-comum.sh
mapfile -t imagens < <(ensaio_imagens_de infra/homologacao/treino/compose.yml)
ensaio_baixar "${imagens[@]}" "${ERP_ENSAIO_ESPELHO:-}caddy:2" \
  || falha "baixar as imagens do banco e do Caddy (o registro recusou em todas as tentativas)"

if ! docker image inspect "erp-app:$VERSAO" >/dev/null 2>&1; then
  extra=()
  [ -n "${ERP_CA_EXTRA:-}" ] && extra=(--network host --build-arg HTTPS_PROXY="${HTTPS_PROXY:-}" --secret "id=ca_extra,src=$ERP_CA_EXTRA")
  # ERP_ENSAIO_ESPELHO: imagem base do Node pelo espelho, como no ensaio-local.sh.
  [ -n "${ERP_ENSAIO_ESPELHO:-}" ] && extra+=(--build-arg "IMAGEM_NODE=$ERP_ENSAIO_ESPELHO$(sed -n 's/^ARG IMAGEM_NODE=//p' infra/homologacao/Dockerfile)")
  ensaio_tentar "montar a imagem erp-app:$VERSAO" docker build -q "${extra[@]}" -t "erp-app:$VERSAO" -f infra/homologacao/Dockerfile . >/dev/null \
    || falha "montar a imagem (todas as tentativas falharam)"
fi

# 1. Ligar pela primeira vez: senhas, porta, banco novo, aplicativos e os endereços com a porta.
saida="$(treino ligar 2>&1)" || { echo "$saida"; falha "erp treino ligar"; }
tem "Porta do treino: usuário equipe, senha " "$saida" || falha "o ligar não mostrou a porta"
ok "erp treino ligar: banco do treino criado, migrado e com os dados fictícios; a porta mostrada"

sql() { compose exec -T banco-treino psql -U postgres -d erp_treino -tA -v ON_ERROR_STOP=1 -c "$1"; }
[ "$(sql "SELECT banco FROM treino_ambiente")" = erp_treino ] || falha "sem a marca de treino"
[ "$(sql "SELECT count(*) FROM usuario WHERE nome LIKE '% Treino%'")" -ge 17 ] || falha "pessoas fictícias"
# 10 pedidos do salão e 2 de entrega da loja online (E29 parte 4, decisão 0073: o roteiro do motoboy), cada um com a baixa.
[ "$(sql "SELECT count(*) FROM estoque_movimento WHERE origem_tipo = 'pedido'")" = 12 ] || falha "pedidos em andamento com baixa pela ficha"
[ "$(sql "SELECT count(*) FROM entrega_pedido_aberto")" = 2 ] || falha "os dois pedidos de entrega do treino (Para sair)"
ok "marca de treino, pessoas fictícias, pedidos com baixa pela ficha e dois de entrega para o motoboy"

app="$(sed -n 's/^ERP_TREINO_SENHA_APP=//p' "$TEMP/segredos/treino.env")"
# Pela rede, pelo nome "banco-treino" (como a gestão do treino entra, com a senha conferida por scram-sha-256), e não por
# 127.0.0.1: na imagem do PostgreSQL, o 127.0.0.1 de dentro do próprio contêiner entra sem conferir a senha (trust), e o
# ensaio provaria a permissão, mas não a senha (revisão do PR 439, como no ensaio-local.sh). A senha vai pelo AMBIENTE
# ("-e PGPASSWORD" só com o nome), nunca na linha de comando, que qualquer um vê no "ps".
como_app() { PGPASSWORD="$app" compose exec -T -e PGPASSWORD banco-treino psql -h banco-treino -U erp_app -d erp_treino -tA -v ON_ERROR_STOP=1 -c "$1"; }
[ "$(como_app "SELECT current_user")" = erp_app ] || falha "o aplicativo do treino não entrou com a senha do treino.env"
if senha_errada="$(compose exec -T -e PGPASSWORD=senha-errada-do-ensaio banco-treino psql -h banco-treino -U erp_app -d erp_treino -tA -c "SELECT 1" 2>&1)"; then
  falha "o aplicativo do treino entrou com a senha errada"
fi
tem "password authentication failed" "$senha_errada" || falha "o aplicativo do treino com a senha errada foi recusado por outro motivo ($senha_errada)"
como_app "DELETE FROM treino_registro" 2>/dev/null && falha "o aplicativo do treino conseguiu apagar"
ok "o papel do aplicativo do treino entra pela rede só com a sua senha (a errada é recusada) e não apaga"

for _ in $(seq 1 60); do
  compose exec -T gestao-treino node -e 'fetch("http://127.0.0.1:3000/api/saude").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))' 2>/dev/null && break
  sleep 2
done
compose exec -T gestao-treino node -e '
  fetch("http://127.0.0.1:3000/entrar").then(r=>r.text()).then(t=>process.exit(t.includes("faixa-treino") && t.includes("AMBIENTE DE TREINO") ? 0 : 1)).catch(()=>process.exit(1))' || falha "gestão sem a faixa"
compose exec -T loja-treino node -e '
  fetch("http://127.0.0.1:3001/api/ambiente").then(r=>r.json()).then(j=>process.exit(j.treino === true ? 0 : 1)).catch(()=>process.exit(1))' || falha "a loja não diz que é o treino (a faixa da loja depende disso)"
tem "banco erp_treino conferido" "$(compose logs gestao-treino 2>&1)" || falha "a gestão não conferiu o banco ao ligar"
sleep 5
tem "worker-treino" "$(compose ps --status running --services 2>&1)" || falha "worker do treino parado"
tem "banco erp_treino conferido" "$(compose logs worker-treino 2>&1)" || falha "o worker não conferiu o banco ao ligar"
ok "gestão, loja e worker do treino de pé, com a faixa e o banco conferido"

# Avisos no celular no treino (decisão 0071, H8 revista em 19/12: "Treino deve simular tudo"): o ligar gerou um par do
# Web Push SÓ do treino; a loja do treino mostra a pública ao navegador (o botão "Avisar no celular" aparece) e não
# recebe a privada; o worker do treino recebe a privada certa (conferida pela pública que sai dela, sem imprimir a chave)
# e liga os avisos.
publica_treino="$(sed -n 's/^ERP_TREINO_WEB_PUSH_CHAVE_PUBLICA=//p' "$TEMP/segredos/treino.env")"
[ "${#publica_treino}" = 87 ] || falha "o ligar não gerou o par do Web Push do treino"
compose exec -T loja-treino node -e '
  fetch("http://127.0.0.1:3001/api/loja/avisos").then(r=>r.json()).then(j=>process.exit(j.chave === process.argv[1] ? 0 : 1)).catch(()=>process.exit(1))' -- "$publica_treino" \
  || falha "a loja do treino não mostra a chave pública do Web Push do treino (o botão não apareceria)"
[ -z "$(compose exec -T loja-treino printenv ERP_WEB_PUSH_CHAVE_PRIVADA 2>/dev/null || true)" ] || falha "a loja do treino recebeu a chave privada do Web Push"
derivada="$(compose exec -T worker-treino node -e '
  const e = require("node:crypto").createECDH("prime256v1");
  try { e.setPrivateKey(Buffer.from(process.env.ERP_WEB_PUSH_CHAVE_PRIVADA || "", "base64url")); process.stdout.write(e.getPublicKey("base64url")); } catch { process.stdout.write("invalida"); }')" \
  || falha "o worker do treino não rodou a conferência da chave"
[ "$derivada" = "$publica_treino" ] || falha "o worker do treino não recebeu a chave privada do Web Push do treino"
tem "avisos no celular ligados" "$(compose logs worker-treino 2>&1)" || falha "o worker do treino não ligou os avisos no celular"
ok "avisos no celular no treino: par próprio, a loja mostra a pública (o botão aparece), o worker tem a privada certa e ligou os avisos"

# 2. A porta: o Caddyfile da homologação com o treino.caddy que o ligar gravou, numa rede só com o treino.
[ -f "$TEMP/caddy/sites/treino.caddy" ] || falha "o ligar não gravou os endereços do treino"
tem "__HASH__" "$(cat "$TEMP/caddy/sites/treino.caddy")" && falha "o modelo da porta ficou sem o hash"
porta="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
docker run -d --name "$CADDY" --network "$REDE" -p "127.0.0.1:$porta:443" -e ERP_DOMINIO=localhost \
  -v "$PWD/infra/homologacao/Caddyfile:/etc/caddy/Caddyfile:ro" -v "$TEMP/caddy:/etc/caddy/extra:ro" "${ERP_ENSAIO_ESPELHO:-}caddy:2" >/dev/null
usuario="$(sed -n 's/^ERP_TREINO_PORTA_USUARIO=//p' "$TEMP/segredos/treino.env")"
senha="$(sed -n 's/^ERP_TREINO_PORTA_SENHA=//p' "$TEMP/segredos/treino.env")"
curlk() { curl -sk --connect-to "$1:443:127.0.0.1:$porta" "${@:2}"; }
for _ in $(seq 1 30); do [ "$(curlk treino.localhost -o /dev/null -w '%{http_code}' https://treino.localhost/entrar || true)" = 401 ] && break; sleep 1; done
[ "$(curlk treino.localhost -o /dev/null -w '%{http_code}' https://treino.localhost/entrar)" = 401 ] || falha "a gestão do treino abriu sem a porta"
[ "$(curlk loja-treino.localhost -o /dev/null -w '%{http_code}' https://loja-treino.localhost/)" = 401 ] || falha "a loja do treino abriu sem a porta"
[ "$(curlk treino.localhost -o /dev/null -w '%{http_code}' -u "$usuario:errada" https://treino.localhost/entrar)" = 401 ] || falha "a porta aceitou senha errada"
pagina="$(curlk treino.localhost -u "$usuario:$senha" https://treino.localhost/entrar)"
tem "faixa-treino" "$pagina" || falha "com a porta, a gestão do treino não abriu com a faixa"
tem '"treino":true' "$(curlk loja-treino.localhost -u "$usuario:$senha" https://loja-treino.localhost/api/ambiente)" || falha "com a porta, a loja do treino não abriu"
ok "a porta do treino: sem a senha, 401; com a senha, a gestão e a loja do treino pelo Caddy"

# 3. Trava: a gestão do treino apontada para um banco que não é de treino para ao ligar, sem atender ninguém.
set +e
saida="$(compose run --rm --no-deps -T -e DATABASE_URL="postgres://erp_app:$app@banco-treino:5432/postgres" gestao-treino timeout 90 node_modules/.bin/next start -p 3999 2>&1)"
codigo=$?
set -e
[ "$codigo" != 0 ] && tem "Treino recusado" "$saida" || falha "a gestão ligou num banco que não é de treino (saída: $codigo)"
ok "a gestão do treino recusa ligar num banco que não é de treino"

# 4. Quem já fez o roteiro continua registrado depois de zerar.
quem_fez() { sql "SELECT count(*) FROM treino_registro r JOIN usuario u ON u.id = r.usuario_id WHERE u.login = 'caixa' AND r.tarefa = 'caixa-abrir' AND r.feita"; }
sql "INSERT INTO treino_registro (usuario_id, cargo, tarefa, feita) SELECT id, 'caixa', 'caixa-abrir', true FROM usuario WHERE login = 'caixa'" >/dev/null
treino zerar >/dev/null 2>&1 || falha "zerar"
[ "$(quem_fez)" = 1 ] || falha "o zerar perdeu quem já fez"
# 10 pedidos do salão e 2 de entrega da loja online (E29 parte 4).
[ "$(sql "SELECT count(*) FROM pedido")" = 12 ] || falha "o zerar não começou do zero"
ok "zerar começa do zero e devolve quem já fez o roteiro"

# 5. Guardar falha (aqui: a senha do aplicativo errada): o zerar para, o arquivo bom fica e o banco não é apagado.
cp "$TEMP/treino/progresso.json" "$TEMP/progresso-bom.json"
cp "$TEMP/segredos/treino.env" "$TEMP/treino-bom.env"
sed -i 's/^ERP_TREINO_SENHA_APP=.*/ERP_TREINO_SENHA_APP=senha-errada-do-ensaio/' "$TEMP/segredos/treino.env"
pedidos_antes="$(sql "SELECT count(*) FROM pedido")"
sql "INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) SELECT 1, 'balcao', 'Marca do ensaio', 'loja', id FROM usuario WHERE login = 'atendente'" >/dev/null
set +e
saida="$(treino zerar 2>&1)"
codigo=$?
set -e
cp "$TEMP/treino-bom.env" "$TEMP/segredos/treino.env"
[ "$codigo" != 0 ] && tem "nada foi apagado" "$saida" || falha "o zerar seguiu mesmo sem guardar quem já fez (saída: $codigo)"
cmp -s "$TEMP/progresso-bom.json" "$TEMP/treino/progresso.json" || falha "o guardar que falhou estragou o arquivo bom"
[ "$(sql "SELECT count(*) FROM pedido")" = $((pedidos_antes + 1)) ] || falha "o zerar apagou o banco mesmo sem guardar"
ok "guardar falhou: o zerar parou sem apagar nada e o arquivo bom ficou"

# 6. Desligar (banco parado) e zerar: o zerar sobe o banco, guarda e só depois apaga.
sql "INSERT INTO treino_registro (usuario_id, cargo, tarefa, feita) SELECT id, 'caixa', 'caixa-dinheiro', true FROM usuario WHERE login = 'caixa'" >/dev/null
rm -f "$TEMP/treino/progresso.json"
treino desligar >/dev/null 2>&1 || falha "desligar"
[ -f "$TEMP/caddy/sites/treino.caddy" ] && falha "o desligar deixou os endereços do treino"
tem "banco-treino" "$(compose ps --status running --services 2>&1)" && falha "o desligar deixou o banco de pé"
treino zerar >/dev/null 2>&1 || falha "zerar depois de desligar"
[ "$(quem_fez)" = 1 ] || falha "zerar com o banco parado perdeu quem já fez"
[ "$(sql "SELECT count(*) FROM treino_registro r JOIN usuario u ON u.id = r.usuario_id WHERE u.login = 'caixa' AND r.tarefa = 'caixa-dinheiro' AND r.feita")" = 1 ] || falha "zerar com o banco parado perdeu a marca nova"
ok "desligar e depois zerar: o banco sobe, quem já fez é guardado e volta"

# 7. Ligar com o banco que já existe: aplica as migrações (não apaga nada).
saida="$(treino ligar 2>&1)" || { echo "$saida"; falha "ligar de novo"; }
tem "banco já estava na última versão" "$saida" || falha "o ligar com o banco existente não passou pelas migrações"
[ "$(quem_fez)" = 1 ] || falha "o ligar de novo perdeu quem já fez"
ok "ligar com o banco existente aplica as migrações e mantém tudo"
echo "ENSAIO DO TREINO: tudo certo."
