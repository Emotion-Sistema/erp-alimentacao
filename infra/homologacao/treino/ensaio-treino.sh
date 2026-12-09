#!/usr/bin/env bash
# Ensaio do AMBIENTE DE TREINO (E24, decisão 0050) numa máquina com Docker, sem tocar em servidor nenhum: a mesma
# imagem, o mesmo compose e o mesmo `erp treino zerar` (treino.sh) do servidor, numa pasta temporária. Confere: o banco
# nasce com a marca e os dados fictícios; gestão, loja e worker sobem com a faixa; a gestão apontada para um banco que não
# é de treino PARA ao ligar; o papel do aplicativo não apaga; quem já fez o roteiro sobrevive ao zerar.
# Uso: bash infra/homologacao/treino/ensaio-treino.sh   (na sessão do Claude: ERP_CA_EXTRA=/root/.ccr/ca-bundle.crt)
set -euo pipefail
cd "$(dirname "$0")/../../.."
VERSAO="${ERP_VERSAO_ENSAIO:-$(printf '%040d' 0 | tr 0 d)}"
TEMP="$(mktemp -d)"
REDE="erp-ensaio-treino-borda"
export ERP_RAIZ="$TEMP" ERP_REDE_DA_HOMOLOGACAO="$REDE"
compose() { ERP_VERSAO="$VERSAO" docker compose -p erp-treino --env-file "$TEMP/segredos/treino.env" -f infra/homologacao/treino/compose.yml "$@"; }
limpar() {
  [ -f "$TEMP/segredos/treino.env" ] && compose --profile ferramentas down -v --remove-orphans >/dev/null 2>&1 || true
  docker network rm "$REDE" >/dev/null 2>&1 || true
  rm -rf "$TEMP"
}
trap limpar EXIT
falha() { echo "ENSAIO DO TREINO FALHOU: $*"; compose logs --tail 30 || true; exit 1; }
ok() { echo "ok: $*"; }

# O que o servidor teria: a versão no ar, o código, o domínio da homologação e a rede dela (aqui, uma de mentira).
mkdir -p "$TEMP/estado" "$TEMP/segredos" "$TEMP/caddy"
echo "$VERSAO" > "$TEMP/estado/atual"
ln -s "$PWD" "$TEMP/codigo"
echo "ERP_DOMINIO=localhost" > "$TEMP/segredos/erp.env"
docker network create "$REDE" >/dev/null

if ! docker image inspect "erp-app:$VERSAO" >/dev/null 2>&1; then
  extra=()
  [ -n "${ERP_CA_EXTRA:-}" ] && extra=(--network host --build-arg HTTPS_PROXY="${HTTPS_PROXY:-}" --secret "id=ca_extra,src=$ERP_CA_EXTRA")
  docker build -q "${extra[@]}" -t "erp-app:$VERSAO" -f infra/homologacao/Dockerfile . >/dev/null || falha "montar a imagem"
fi

bash infra/homologacao/treino/treino.sh zerar || falha "erp treino zerar"
ok "erp treino zerar: banco do treino criado, migrado e com os dados fictícios"

sql() { compose exec -T banco-treino psql -U postgres -d erp_treino -tA -v ON_ERROR_STOP=1 -c "$1"; }
[ "$(sql "SELECT banco FROM treino_ambiente")" = erp_treino ] || falha "sem a marca de treino"
[ "$(sql "SELECT count(*) FROM usuario WHERE nome LIKE '% Treino%'")" -ge 17 ] || falha "pessoas fictícias"
[ "$(sql "SELECT count(*) FROM estoque_movimento WHERE origem_tipo = 'pedido'")" = 10 ] || falha "pedidos em andamento com baixa pela ficha"
ok "marca de treino, pessoas fictícias e pedidos com baixa pela ficha"

app="$(grep '^ERP_TREINO_SENHA_APP=' "$TEMP/segredos/treino.env" | cut -d= -f2)"
como_app() { compose exec -T -e PGPASSWORD="$app" banco-treino psql -h 127.0.0.1 -U erp_app -d erp_treino -tA -v ON_ERROR_STOP=1 -c "$1"; }
como_app "DELETE FROM treino_registro" 2>/dev/null && falha "o aplicativo do treino conseguiu apagar"
ok "o papel do aplicativo do treino não apaga"

for _ in $(seq 1 60); do
  compose exec -T gestao-treino node -e 'fetch("http://127.0.0.1:3000/api/saude").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))' 2>/dev/null && break
  sleep 2
done
compose exec -T gestao-treino node -e '
  fetch("http://127.0.0.1:3000/entrar").then(r=>r.text()).then(t=>process.exit(t.includes("faixa-treino") && t.includes("AMBIENTE DE TREINO") ? 0 : 1)).catch(()=>process.exit(1))' || falha "gestão sem a faixa"
compose exec -T loja-treino node -e '
  fetch("http://127.0.0.1:3001/").then(r=>r.text()).then(t=>process.exit(t.includes("faixa-treino") ? 0 : 1)).catch(()=>process.exit(1))' || falha "loja sem a faixa"
compose logs gestao-treino | grep -q "banco erp_treino conferido" || falha "a gestão não conferiu o banco ao ligar"
sleep 5
compose ps --status running --services | grep -qx worker-treino || falha "worker do treino parado"
compose logs worker-treino | grep -q "banco erp_treino conferido" || falha "o worker não conferiu o banco ao ligar"
ok "gestão, loja e worker do treino de pé, com a faixa e o banco conferido"

# Trava: a gestão do treino apontada para um banco que não é de treino para ao ligar, sem atender ninguém.
set +e
saida="$(compose run --rm --no-deps -T -e DATABASE_URL="postgres://erp_app:$app@banco-treino:5432/postgres" gestao-treino timeout 90 node_modules/.bin/next start -p 3999 2>&1)"
codigo=$?
set -e
[ "$codigo" != 0 ] && echo "$saida" | grep -q "Treino recusado" || falha "a gestão ligou num banco que não é de treino (saída: $codigo)"
ok "a gestão do treino recusa ligar num banco que não é de treino"

# Quem já fez o roteiro continua registrado depois de zerar.
sql "INSERT INTO treino_registro (usuario_id, cargo, tarefa, feita) SELECT id, 'caixa', 'caixa-abrir', true FROM usuario WHERE login = 'caixa'" >/dev/null
bash infra/homologacao/treino/treino.sh zerar >/dev/null || falha "zerar de novo"
[ "$(sql "SELECT count(*) FROM treino_registro r JOIN usuario u ON u.id = r.usuario_id WHERE u.login = 'caixa' AND r.tarefa = 'caixa-abrir' AND r.feita")" = 1 ] || falha "o zerar perdeu quem já fez"
[ "$(sql "SELECT count(*) FROM pedido")" = 10 ] || falha "o zerar não começou do zero"
ok "zerar começa do zero e devolve quem já fez o roteiro"
echo "ENSAIO DO TREINO: tudo certo."
