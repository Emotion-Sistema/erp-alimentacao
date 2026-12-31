#!/usr/bin/env bash
# Ensaio do ATUALIZADOR da homologação (decisão 0067) numa máquina com Docker, sem tocar em servidor nenhum. Faz o que o
# servidor faz quando chega uma versão, com o atualizador que o servidor teria instalado:
#   0. "Servidor na versão anterior": o atualizar.sh da versão ANTERIOR instalado e o erp.env que ele deixa.
#   0b. Uma versão de mentira em cima da NOVA sobe os aplicativos dela e pede a volta: tudo volta para a ANTERIOR (código,
#      aplicativos e saúde); se a anterior não tem um serviço da nova (o totem, na primeira implantação dele), ele sai.
#   1. Chega a versão NOVA: o atualizador da ANTERIOR tem de implantá-la (é a passagem que o servidor vai fazer).
#   2. Chega uma versão seguinte de mentira que exige uma variável nova (":?" no compose, criada só pelo atualizador
#      dela): o atualizador da NOVA tem de passar a vez ao dela ANTES de implantar. O contrato da troca é conferido com
#      o novo parado no meio (antes de mexer no código): a tentativa foi contada uma vez só (vale 1) e a trava continua
#      segura (uma segunda execução ao mesmo tempo diz "outra atualização em andamento").
#   3. Chega uma versão de mentira com o atualizar.sh quebrado: o atualizador atual implanta sozinho e não o instala.
#   4. Chega uma versão de mentira cujo atualizar.sh quebra no meio (erro de lógica logo depois de subir os aplicativos
#      novos, antes da conferência de saúde): quem passou a vez volta a versão anterior (código, aplicativos e saúde).
#   5. A porta do Caddy presa na troca (CI do PR 814, 31/12/2026): logo depois de o Caddy antigo sair, outra coisa segura a
#      porta por alguns segundos. O atualizador espera, tenta de novo (com registro) e a versão sobe.
# Usa a imagem já montada (a do ensaio-local.sh) para todas as versões: o assunto aqui é atualizador, compose e
# segredos. Um "docker" de mentira (só neste ensaio) troca a montagem da imagem por uma etiqueta, troca o nome do
# projeto "erp" pelo deste ensaio e não apaga imagens.
# Uso: bash infra/homologacao/ensaio-atualizador.sh   (na sessão do Claude: ERP_CA_EXTRA=/root/.ccr/ca-bundle.crt)
#   ERP_ENSAIO_ANTERIOR  versão no ar (padrão: HEAD^1, a main antes deste commit ou do PR)
#   ERP_ENSAIO_NOVO      versão que chega (padrão: HEAD)
#   ERP_ENSAIO_IMAGEM    imagem a usar (padrão: a do ensaio-local.sh; montada aqui se não existir)
#   ERP_ENSAIO_PROJETO   nome do projeto no Docker (padrão: erp-ensaio-atualizador)
# Sem "comando | grep -q" (com pipefail, o SIGPIPE daria resultado errado): a saída vai para variável ou arquivo.
set -euo pipefail
cd "$(dirname "$0")/../.."
REPO="$PWD"
# As senhas e chaves do servidor valem só pelo erp.env que o atualizador cria, como no servidor. Uma exportada no terminal
# (ex.: a senha local paralela ERP_SENHA_TOTEM das obras, docs/06) passaria por cima do --env-file no compose.
while read -r nome; do unset "$nome"; done < <(compgen -e | grep -E '^ERP_(SENHA|CHAVE|PIX|WEB_PUSH)_' || true)
ANTERIOR="$(git rev-parse --verify "${ERP_ENSAIO_ANTERIOR:-HEAD^1}^{commit}")"
NOVO="$(git rev-parse --verify "${ERP_ENSAIO_NOVO:-HEAD}^{commit}")"
IMAGEM="${ERP_ENSAIO_IMAGEM:-erp-app:${ERP_VERSAO_ENSAIO:-$(printf '%040d' 0 | tr 0 e)}}"
PROJETO="${ERP_ENSAIO_PROJETO:-erp-ensaio-atualizador}"
DOCKER="$(command -v docker)"
TEMP="$(mktemp -d)"
RAIZ="$TEMP/raiz"
ORIGEM="$TEMP/origem.git"
REGISTRO="$TEMP/registro"
export ERP_ENSAIO_DOCKER="$DOCKER" ERP_ENSAIO_IMAGEM="$IMAGEM" ERP_ENSAIO_PROJETO="$PROJETO" ERP_ENSAIO_ETIQUETAS="$TEMP/etiquetas"
touch "$ERP_ENSAIO_ETIQUETAS"

limpar() {
  local f
  "$DOCKER" ps -aq --filter "label=com.docker.compose.project=$PROJETO-porta" 2>/dev/null | xargs -r "$DOCKER" rm -f >/dev/null 2>&1 || true
  for f in container volume network; do
    "$DOCKER" "$f" ls -q --filter "label=com.docker.compose.project=$PROJETO" 2>/dev/null > "$TEMP/lixo" || true
    if [ -s "$TEMP/lixo" ]; then
      case "$f" in
        container) xargs -r "$DOCKER" rm -f < "$TEMP/lixo" >/dev/null 2>&1 || true ;;
        *) xargs -r "$DOCKER" "$f" rm < "$TEMP/lixo" >/dev/null 2>&1 || true ;;
      esac
    fi
  done
  # Só as etiquetas que este ensaio criou (a imagem continua com o nome dela).
  xargs -r "$DOCKER" image rm < "$ERP_ENSAIO_ETIQUETAS" >/dev/null 2>&1 || true
  rm -rf "$TEMP"
}
trap limpar EXIT
# Na falha, além do registro do atualizador: o estado de cada contêiner e as últimas linhas da gestão (o porquê de ela não
# responder; sem isso, o CI só dizia "não respondeu").
falha() {
  echo "ENSAIO DO ATUALIZADOR FALHOU: $*"
  [ -f "$REGISTRO" ] && tail -n 40 "$REGISTRO"
  "$DOCKER" ps -a --filter "label=com.docker.compose.project=$PROJETO" --format '{{.Label "com.docker.compose.service"}} {{.Image}} {{.Status}}' 2>/dev/null || true
  local g
  g="$("$DOCKER" ps -aq --filter "label=com.docker.compose.project=$PROJETO" --filter "label=com.docker.compose.service=gestao" 2>/dev/null | head -n 1)"
  [ -n "$g" ] && { echo "----- gestão (últimas linhas) -----"; "$DOCKER" logs --tail 30 "$g" 2>&1 || true; }
  exit 1
}
ok() { echo "ok: $*"; }
# As mensagens do atualizador (as que o servidor mostra em "erp registros"), recuadas.
mostrar() { grep -E '^\[erp-atualizar\]' "$REGISTRO" | sed 's/^/    /' || true; }
tem() { grep -q -- "$1" "$2"; }

# Baixar e montar com tentativas (o registro de imagens recusa às vezes; 429 do espelho em 16/12/2026). Se todas as
# tentativas falharem, o ensaio fica vermelho.
# shellcheck source=infra/homologacao/ensaio-comum.sh
. infra/homologacao/ensaio-comum.sh

# A imagem: a do ensaio-local.sh, ou montada agora.
if ! "$DOCKER" image inspect "$IMAGEM" >/dev/null 2>&1; then
  extra=()
  [ -n "${ERP_CA_EXTRA:-}" ] && extra=(--network host --build-arg HTTPS_PROXY="${HTTPS_PROXY:-}" --secret "id=ca_extra,src=$ERP_CA_EXTRA")
  [ -n "${ERP_ENSAIO_ESPELHO:-}" ] && extra+=(--build-arg "IMAGEM_NODE=$ERP_ENSAIO_ESPELHO$(sed -n 's/^ARG IMAGEM_NODE=//p' infra/homologacao/Dockerfile)")
  ensaio_tentar "montar a imagem $IMAGEM" "$DOCKER" build -q "${extra[@]}" -t "$IMAGEM" -f infra/homologacao/Dockerfile . >/dev/null \
    || falha "montar a imagem (todas as tentativas falharam)"
fi

# Banco e Caddy da versão nova (o atualizador sobe o compose dela): baixados antes, com tentativas.
git show "$NOVO:infra/homologacao/compose.yml" > "$TEMP/compose-novo.yml"
mapfile -t imagens < <(ensaio_imagens_de "$TEMP/compose-novo.yml")
ensaio_baixar "${imagens[@]}" || falha "baixar as imagens do banco e do Caddy (o registro recusou em todas as tentativas)"

# ERP_ENSAIO_ESPELHO (ex.: mirror.gcr.io/library/, o do CI): o compose desta versão já pega banco e Caddy do espelho, mas
# o da versão ANTERIOR pode ter o nome fixo (postgres:16, caddy:2) e iria ao Docker Hub. Cada imagem fixa dele que ainda
# não existe aqui vem do espelho e ganha o nome simples só durante o ensaio (a etiqueta sai no fim, a imagem fica).
if [ -n "${ERP_ENSAIO_ESPELHO:-}" ]; then
  git show "$ANTERIOR:infra/homologacao/compose.yml" > "$TEMP/compose-anterior.yml"
  while read -r fixa; do
    "$DOCKER" image inspect "$fixa" >/dev/null 2>&1 && continue
    ensaio_baixar "$ERP_ENSAIO_ESPELHO$fixa" || falha "baixar $ERP_ENSAIO_ESPELHO$fixa (o registro recusou em todas as tentativas)"
    "$DOCKER" tag "$ERP_ENSAIO_ESPELHO$fixa" "$fixa"
    echo "$fixa" >> "$ERP_ENSAIO_ETIQUETAS"
  done < <(sed -nE 's/^ +image: *([^$ #]+) *(#.*)?$/\1/p' "$TEMP/compose-anterior.yml")
fi

# O docker de mentira (só no PATH do atualizador deste ensaio).
mkdir -p "$TEMP/ferramentas"
cat > "$TEMP/ferramentas/docker" <<'FIM'
#!/usr/bin/env bash
set -euo pipefail
real="$ERP_ENSAIO_DOCKER"
case "${1:-}" in
  build)
    etiqueta=""; antes=""
    for a in "$@"; do [ "$antes" = -t ] && etiqueta="$a"; antes="$a"; done
    if [[ "$etiqueta" == erp-app:* ]]; then
      if ! "$real" image inspect "$etiqueta" >/dev/null 2>&1; then
        "$real" tag "$ERP_ENSAIO_IMAGEM" "$etiqueta"
        echo "$etiqueta" >> "$ERP_ENSAIO_ETIQUETAS"
      fi
      exit 0
    fi ;;
  compose)
    shift
    args=(); achou=0; segredos=""; sobe_caddy=0
    while [ $# -gt 0 ]; do
      case "$1" in
        -p|--project-name) args+=(-p "$ERP_ENSAIO_PROJETO"); achou=1; shift 2 ;;
        --env-file) segredos="$2"; args+=("$1" "$2"); shift 2 ;;
        *) [ "$1" = caddy ] && sobe_caddy=1; args+=("$1"); shift ;;
      esac
    done
    [ "$achou" = 1 ] || args=(-p "$ERP_ENSAIO_PROJETO" "${args[@]}")
    # A porta presa (passo 5, só com o arquivo ERP_ENSAIO_PRENDER_PORTA, uma vez): na troca do Caddy, o antigo sai, e um
    # contêiner à parte segura a porta HTTPS dele por ERP_ENSAIO_PRESA_POR segundos, antes de o compose subir o novo. É a
    # mesma recusa do Docker do CI ("port is already allocated").
    if [ "$sobe_caddy" = 1 ] && [ -n "${ERP_ENSAIO_PRENDER_PORTA:-}" ] && [ -e "$ERP_ENSAIO_PRENDER_PORTA" ]; then
      antigo="$("$real" ps -q --filter "label=com.docker.compose.project=$ERP_ENSAIO_PROJETO" --filter "label=com.docker.compose.service=caddy")"
      if [ -n "$antigo" ]; then
        rm -f "$ERP_ENSAIO_PRENDER_PORTA"
        porta="$(sed -n 's/^ERP_PORTA_HTTPS=//p' "$segredos")"
        "$real" rm -f "$antigo" >/dev/null
        "$real" run -d --rm --label "com.docker.compose.project=$ERP_ENSAIO_PROJETO-porta" --entrypoint sleep \
          -p "$porta:443" "$ERP_ENSAIO_IMAGEM" "${ERP_ENSAIO_PRESA_POR:-6}" > "$ERP_ENSAIO_PRENDER_PORTA.presa"
      fi
    fi
    exec "$real" compose "${args[@]}" ;;
  image) [ "${2:-}" = rm ] && exit 0 ;;
  rmi|builder) exit 0 ;;
esac
exec "$real" "$@"
FIM
chmod 755 "$TEMP/ferramentas/docker"

# "GitHub" de mentira: main e homologacao apontam para a versão publicada.
git init -q --bare "$ORIGEM"
git -C "$ORIGEM" config receive.shallowUpdate true
git -C "$ORIGEM" symbolic-ref HEAD refs/heads/main
# Envia só a main e aponta a homologacao para ela: de um clone raso, o git falha ao enviar duas refs de uma vez.
# push.negotiate desligado: ligado na configuração de quem roda, o git 2.43 falha com repositório local.
publicar() {
  git -C "$1" -c push.negotiate=false push -q -f "$ORIGEM" "$2:refs/heads/main"
  git -C "$ORIGEM" update-ref refs/heads/homologacao refs/heads/main
}

# Roda o atualizador instalado como o systemd roda. Devolve a saída do atualizador.
atualizar() {
  PATH="$TEMP/ferramentas:$PATH" ERP_RAIZ="$RAIZ" ERP_BIN="$TEMP/bin-erp" "$RAIZ/bin/atualizar.sh" > "$REGISTRO" 2>&1
}
no_ar() { cat "$RAIZ/estado/atual" 2>/dev/null || echo nenhuma; }

# 0. Servidor na versão anterior: código, atualizador e comando erp dela; segredos que todo servidor tinha (os do
#    site incluídos, de antes da E27) mais o que o atualizador anterior cria.
mkdir -p "$RAIZ/bin" "$RAIZ/estado" "$RAIZ/segredos" "$RAIZ/caddy" "$TEMP/bin-erp"
publicar "$REPO" "$ANTERIOR"
git clone -q "$ORIGEM" "$RAIZ/codigo"
git -C "$RAIZ/codigo" checkout -q --detach "$ANTERIOR"
git -C "$RAIZ/codigo" show "$ANTERIOR:infra/homologacao/atualizar.sh" > "$RAIZ/bin/atualizar.sh"
chmod 755 "$RAIZ/bin/atualizar.sh"
echo "$ANTERIOR" > "$RAIZ/estado/atual"
# Uma porta livre ABAIXO da faixa de saída do sistema (/proc/sys/net/ipv4/ip_local_port_range; CI do PR 814, 31/12/2026).
# A porta que o sistema sorteia (bind na porta 0) vem dessa faixa, a mesma das conexões de saída e das portas que o Docker
# sorteia: entre o sorteio e o Caddy subir, outra coisa podia pegá-la. Livre em TCP e UDP (o Caddy usa as duas no HTTPS),
# em todos os endereços. Os números passados não servem (a HTTPS nunca é a HTTP).
porta_livre() {
  python3 - "$@" <<'PY'
import random, socket, sys
inicio = int(open("/proc/sys/net/ipv4/ip_local_port_range").read().split()[0])
if inicio <= 10001:
    sys.exit(f"a faixa de saída do sistema começa em {inicio}: não há porta abaixo dela para o ensaio")
evitar = {int(x) for x in sys.argv[1:]}
for _ in range(500):
    p = random.randint(10000, inicio - 1)
    if p in evitar:
        continue
    try:
        for tipo in (socket.SOCK_STREAM, socket.SOCK_DGRAM):
            with socket.socket(socket.AF_INET, tipo) as s:
                s.bind(("0.0.0.0", p))
    except OSError:
        continue
    print(p)
    sys.exit(0)
sys.exit("nenhuma porta livre abaixo da faixa de saída do sistema")
PY
}
PORTA_HTTP="$(porta_livre)"
PORTA_HTTPS="$(porta_livre "$PORTA_HTTP")"
cat > "$RAIZ/segredos/erp.env" <<FIM
ERP_DOMINIO=localhost
ERP_SENHA_POSTGRES=$(openssl rand -hex 24)
ERP_SENHA_DONO=$(openssl rand -hex 24)
ERP_SENHA_APP=$(openssl rand -hex 24)
ERP_SENHA_WORKER=$(openssl rand -hex 24)
ERP_SENHA_SITE=$(openssl rand -hex 24)
ERP_SENHA_SITE_ORCAMENTO=$(openssl rand -hex 24)
ERP_CHAVE_SEGREDOS=$(openssl rand -base64 32)
ERP_CADDY_EXTRA=$RAIZ/caddy
ERP_PORTA_HTTP=$PORTA_HTTP
ERP_PORTA_HTTPS=$PORTA_HTTPS
FIM
# A imagem da anterior também (só para a volta, se algo falhar).
"$TEMP/ferramentas/docker" build -q -t "erp-app:$ANTERIOR" .
atualizar || falha "o atualizador da versão anterior ($ANTERIOR) não rodou parado na própria versão"
[ "$(no_ar)" = "$ANTERIOR" ] || falha "a versão no ar mudou sem versão nova"
mostrar
ok "servidor na versão anterior ${ANTERIOR:0:12}, com o atualizador dela"

# A versão de cada serviço é a etiqueta da imagem (erp-app:<versão>, no compose). Só a gestão e o worker recebem também
# ERP_VERSAO no ambiente; a loja, o site e o totem, não (por isso a versão não é lida do ambiente). Um contêiner por serviço.
# O totem não está na lista da volta (atualizar.sh): volta junto pelo Caddy (depends_on).
versao_em() {
  "$DOCKER" ps -a -q --filter "label=com.docker.compose.project=$PROJETO" --filter "label=com.docker.compose.service=$1" > "$TEMP/ids-$1"
  [ "$(wc -l < "$TEMP/ids-$1")" = 1 ] || { echo "($(wc -l < "$TEMP/ids-$1") contêineres)"; return 0; }
  "$DOCKER" inspect -f '{{.Config.Image}} {{.State.Status}}' "$(cat "$TEMP/ids-$1")"
}
# A gestão responde à saúde com a versão que está no ar (a do ERP_VERSAO dela).
saude_da_gestao() {
  local _
  for _ in $(seq 1 60); do
    if "$DOCKER" exec "$("$DOCKER" ps -q --filter "label=com.docker.compose.project=$PROJETO" --filter "label=com.docker.compose.service=gestao")" node -e '
        fetch("http://127.0.0.1:3000/api/saude").then(r => r.json())
          .then(j => process.exit(j.ok && j.versao === process.env.ERP_VERSAO ? 0 : 1))
          .catch(() => process.exit(1))' 2>/dev/null; then return 0; fi
    sleep 2
  done
  return 1
}

# Uma versão de mentira em cima da NOVA, mudada por "$@" (comandos na pasta do código dela).
SEGUINTE=""
versao_de_mentira() {
  local obra="$TEMP/obra"
  rm -rf "$obra"
  git clone -q "$ORIGEM" "$obra"
  git -C "$obra" checkout -q --detach "$1"
  (cd "$obra" && eval "$2")
  git -C "$obra" -c user.name=ensaio -c user.email=ensaio@ensaio.test commit -q -am "ensaio: $3"
  SEGUINTE="$(git -C "$obra" rev-parse HEAD)"
  publicar "$obra" "$SEGUINTE"
}

# 0b. A volta da versão NOVA para a ANTERIOR (revisão do PR 439, B3): uma versão de mentira em cima da NOVA, cujo
#     atualizar.sh sobe os aplicativos dela (o totem junto) e logo pede a volta. É o caso da primeira implantação do totem
#     de verdade: a anterior não tem o serviço totem, e a volta (gestao loja site worker caddy, com --remove-orphans, no
#     compose da anterior) tem de tirar o totem e deixar o resto na anterior, sem "no such service". Se a anterior já tem
#     o totem, ele volta junto pelo Caddy (depends_on), na versão anterior.
# A NOVA vai ao "GitHub" (sem rodar o atualizador) só para a versão de mentira nascer em cima dela.
publicar "$REPO" "$NOVO"
git -C "$REPO" show "$NOVO:infra/homologacao/atualizar.sh" > "$TEMP/do-novo-volta"
[ "$(grep -c '|| voltar "subir os aplicativos"$' "$TEMP/do-novo-volta")" = 1 ] || falha "não achei onde pôr a volta do ensaio no atualizar.sh da nova"
versao_de_mentira "$NOVO" '
  sed -i "/|| voltar \"subir os aplicativos\"\$/a voltar \"ensaio: volta depois de subir os aplicativos da nova\"" infra/homologacao/atualizar.sh
  [ "$(grep -c "ensaio: volta depois de subir" infra/homologacao/atualizar.sh)" = 1 ] || { echo "a volta do ensaio não entrou uma vez"; exit 1; }
  bash -n infra/homologacao/atualizar.sh' "volta para a anterior depois de subir os aplicativos"
VOLTA="$SEGUINTE"
rc=0; atualizar || rc=$?
[ "$rc" != 0 ] || falha "a versão que pede a volta devia sair com erro"
tem "ensaio: volta depois de subir os aplicativos da nova" "$REGISTRO" || falha "a versão que pede a volta não chegou a subir os aplicativos"
[ "$(no_ar)" = "$ANTERIOR" ] || falha "depois da volta, a versão no ar devia ser a anterior (no ar: $(no_ar))"
[ "$(git -C "$RAIZ/codigo" rev-parse HEAD)" = "$ANTERIOR" ] || falha "depois da volta, o código do servidor não é o da anterior"
for servico in gestao loja site worker; do
  v="$(versao_em "$servico")"
  [ "$v" = "erp-app:$ANTERIOR running" ] || falha "depois da volta para a anterior, o $servico está em \"$v\"; devia estar em erp-app:$ANTERIOR, rodando"
done
if git -C "$REPO" show "$ANTERIOR:infra/homologacao/compose.yml" | grep -qE '^  totem:$'; then
  v="$(versao_em totem)"
  [ "$v" = "erp-app:$ANTERIOR running" ] || falha "depois da volta, o totem está em \"$v\"; devia estar na anterior, rodando"
  sobre_o_totem="o totem voltou junto, na anterior"
else
  "$DOCKER" ps -a -q --filter "label=com.docker.compose.project=$PROJETO" --filter "label=com.docker.compose.service=totem" > "$TEMP/ids-totem-volta"
  [ ! -s "$TEMP/ids-totem-volta" ] || falha "depois da volta para a anterior (sem o totem), o contêiner do totem continuou"
  sobre_o_totem="a anterior não tem o totem, e o contêiner dele saiu"
fi
saude_da_gestao || falha "depois da volta, a gestão não respondeu a saúde com a versão anterior"
grep -qx "$VOLTA" "$RAIZ/estado/recusadas" || falha "a versão que pediu a volta não ficou nas recusadas"
cmp -s <(git -C "$REPO" show "$ANTERIOR:infra/homologacao/atualizar.sh") "$RAIZ/bin/atualizar.sh" || falha "depois da volta, o atualizador instalado devia continuar o da anterior"
mostrar
ok "volta da nova para a anterior depois de subir os aplicativos: código, aplicativos e saúde na anterior; $sobre_o_totem"
rm -f "$RAIZ/estado/tentativas-$VOLTA"

# 1. Chega a NOVA: quem implanta é o atualizador da anterior (é o que o servidor vai fazer).
publicar "$REPO" "$NOVO"
if ! atualizar; then
  falha "o atualizador da versão anterior não subiu a versão nova ${NOVO:0:12} (no ar: $(no_ar))"
fi
[ "$(no_ar)" = "$NOVO" ] || falha "a versão nova não ficou no ar (no ar: $(no_ar))"
git -C "$RAIZ/codigo" show "$NOVO:infra/homologacao/atualizar.sh" > "$TEMP/esperado"
cmp -s "$TEMP/esperado" "$RAIZ/bin/atualizar.sh" || falha "o atualizador instalado não é o da versão nova"
git -C "$RAIZ/codigo" show "$NOVO:infra/homologacao/erp" > "$TEMP/esperado"
cmp -s "$TEMP/esperado" "$TEMP/bin-erp/erp" || falha "o comando erp instalado não é o da versão nova"
mostrar
ok "o atualizador da versão anterior subiu a nova ${NOVO:0:12}; atualizador e comando erp agora são os dela"


# 2. A seguinte exige uma variável nova; só o atualizador dela a cria. O atualizar.sh dela também ganha uma PARADA (só
#    neste ensaio, com ERP_ENSAIO_PARADA): logo depois de "versão nova ...", antes de mexer no código, grava a contagem
#    de tentativas que vê e espera o ensaio mandar seguir. Uma linha só, para conferir que entrou uma vez.
git -C "$REPO" show "$NOVO:infra/homologacao/atualizar.sh" > "$TEMP/do-novo"
[ "$(grep -c '^BACKUP_ENV=' "$TEMP/do-novo")" = 1 ] || falha "não achei onde pôr a variável nova no atualizar.sh"
[ "$(grep -c '^log "versão nova ' "$TEMP/do-novo")" = 1 ] || falha "não achei onde pôr a parada no atualizar.sh"
# shellcheck disable=SC2016  # o texto vai para dentro do atualizar.sh, que é quem expande
printf '%s\n' 'if [ -n "${ERP_ENSAIO_PARADA:-}" ]; then cat "$ESTADO/tentativas-$novo" > "$ERP_ENSAIO_PARADA/tentativas" 2>/dev/null || true; touch "$ERP_ENSAIO_PARADA/parado"; for _ in $(seq 1 600); do [ -e "$ERP_ENSAIO_PARADA/siga" ] && break; sleep 0.2; done; fi' > "$TEMP/parada.sh"
versao_de_mentira "$NOVO" '
  printf "\n# Ensaio do atualizador (decisão 0067): variável que só o atualizador desta versão cria.\nx-ensaio-variavel-nova: \${ERP_ENSAIO_VARIAVEL_NOVA:?}\n" >> infra/homologacao/compose.yml
  sed -i "/^BACKUP_ENV=/i grep -q \"^ERP_ENSAIO_VARIAVEL_NOVA=\" \"\$SEGREDOS\" || { echo \"ERP_ENSAIO_VARIAVEL_NOVA=\$(openssl rand -hex 8)\" >> \"\$SEGREDOS\"; log \"ERP_ENSAIO_VARIAVEL_NOVA criada\"; }" infra/homologacao/atualizar.sh
  sed -i "/^log \"versão nova /r $TEMP/parada.sh" infra/homologacao/atualizar.sh
  [ "$(grep -c ERP_ENSAIO_PARADA infra/homologacao/atualizar.sh)" = 1 ] || { echo "a parada do ensaio não entrou uma vez"; exit 1; }
  bash -n infra/homologacao/atualizar.sh' "exige ERP_ENSAIO_VARIAVEL_NOVA"
# Roda em segundo plano e espera o novo chegar à parada.
mkdir -p "$TEMP/parada" "$TEMP/parada2"
PATH="$TEMP/ferramentas:$PATH" ERP_RAIZ="$RAIZ" ERP_BIN="$TEMP/bin-erp" ERP_ENSAIO_PARADA="$TEMP/parada" "$RAIZ/bin/atualizar.sh" > "$REGISTRO" 2>&1 &
pid=$!
# Se algo der errado no meio, ninguém fica esperando na parada.
soltar() { touch "$TEMP/parada/siga" "$TEMP/parada2/siga"; }
parou=0
for _ in $(seq 1 240); do
  if [ -e "$TEMP/parada/parado" ]; then parou=1; break; fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.5
done
[ "$parou" = 1 ] || { wait "$pid" || true; falha "o atualizador da versão seguinte não chegou à parada do ensaio"; }
tem "passo a vez" "$REGISTRO" || { soltar; wait "$pid" || true; falha "o atualizador não passou a vez para o da versão seguinte"; }
# Contrato 1: a tentativa foi contada uma vez só (por quem passou a vez).
vista="$(cat "$TEMP/parada/tentativas" 2>/dev/null || echo nenhuma)"
[ "$vista" = 1 ] || { soltar; wait "$pid" || true; falha "no meio da implantação, tentativas-$SEGUINTE vale $vista; devia valer 1 (contada uma vez)"; }
# Contrato 2: a trava continua segura com o novo rodando. Uma segunda execução agora tem de recusar; se passar da trava,
# ela chega à parada dela (parada2) e o ensaio vê.
PATH="$TEMP/ferramentas:$PATH" ERP_RAIZ="$RAIZ" ERP_BIN="$TEMP/bin-erp" ERP_ENSAIO_PARADA="$TEMP/parada2" "$RAIZ/bin/atualizar.sh" > "$TEMP/segunda" 2>&1 &
pid2=$!
for _ in $(seq 1 120); do
  kill -0 "$pid2" 2>/dev/null || break
  [ -e "$TEMP/parada2/parado" ] && break
  sleep 0.5
done
if [ -e "$TEMP/parada2/parado" ] || ! tem "outra atualização em andamento" "$TEMP/segunda"; then
  soltar; kill "$pid" "$pid2" 2>/dev/null || true; wait "$pid" "$pid2" 2>/dev/null || true
  sed 's/^/    segunda: /' "$TEMP/segunda"
  falha "a trava não valeu com o atualizador novo rodando: uma segunda execução não foi recusada"
fi
wait "$pid2" || true
touch "$TEMP/parada/siga"
wait "$pid" || falha "o atualizador da versão nova não subiu a seguinte, que exige variável nova (no ar: $(no_ar))"
[ "$(no_ar)" = "$SEGUINTE" ] || falha "a versão seguinte não ficou no ar (no ar: $(no_ar))"
tem "^ERP_ENSAIO_VARIAVEL_NOVA=" "$RAIZ/segredos/erp.env" || falha "a variável nova não foi criada"
[ "$(grep -c "ERP_ENSAIO_VARIAVEL_NOVA criada" "$REGISTRO")" = 1 ] || falha "a variável nova devia ser criada uma vez"
[ "$(grep -c "passo a vez" "$REGISTRO")" = 1 ] || falha "o atualizador passou a vez mais de uma vez"
[ ! -e "$RAIZ/estado/tentativas-$SEGUINTE" ] || falha "sobrou a contagem de tentativas"
git -C "$RAIZ/codigo" show "$SEGUINTE:infra/homologacao/atualizar.sh" > "$TEMP/esperado"
cmp -s "$TEMP/esperado" "$RAIZ/bin/atualizar.sh" || falha "o atualizador da versão seguinte não ficou instalado"
mostrar
ok "a versão seguinte exigiu variável nova: o atualizador passou a vez ao dela antes de implantar (uma vez; no meio, tentativa 1 e a trava segura), ela criou a variável e subiu"

# 3. A seguinte traz o atualizar.sh quebrado: o atual implanta sozinho e continua instalado.
cp "$RAIZ/bin/atualizar.sh" "$TEMP/instalado"
versao_de_mentira "$SEGUINTE" 'printf "\nif então\n" >> infra/homologacao/atualizar.sh' "atualizar.sh quebrado"
atualizar || falha "com o atualizar.sh novo quebrado, o atual não subiu a versão"
tem "erro de sintaxe; sigo com o atualizador atual" "$REGISTRO" || falha "não avisou do atualizar.sh quebrado"
[ "$(no_ar)" = "$SEGUINTE" ] || falha "a versão com o atualizar.sh quebrado não ficou no ar"
cmp -s "$TEMP/instalado" "$RAIZ/bin/atualizar.sh" || falha "o atualizar.sh quebrado foi instalado"
mostrar
ok "atualizar.sh novo quebrado: não passou a vez nem foi instalado; o atual implantou a versão"

# 4. A seguinte traz um atualizar.sh que quebra no meio: sobe os aplicativos novos e sai com erro antes da conferência
#    de saúde. Quem passou a vez volta a versão anterior: código, aplicativos (com a versão anterior) e saúde.
ANTES="$SEGUINTE"
cp "$RAIZ/bin/atualizar.sh" "$TEMP/instalado"
[ "$(grep -c '|| voltar "subir os aplicativos"$' "$TEMP/instalado")" = 1 ] || falha "não achei onde pôr o erro de lógica no atualizar.sh"
versao_de_mentira "$ANTES" '
  cp "$TEMP/instalado" infra/homologacao/atualizar.sh
  sed -i "/|| voltar \"subir os aplicativos\"\$/a log \"ensaio: erro de lógica depois de subir os aplicativos\"; exit 7" infra/homologacao/atualizar.sh
  [ "$(grep -c "ensaio: erro de lógica" infra/homologacao/atualizar.sh)" = 1 ] || { echo "o erro de lógica do ensaio não entrou uma vez"; exit 1; }
  bash -n infra/homologacao/atualizar.sh' "atualizar.sh com erro de lógica depois de subir os aplicativos"
rc=0; atualizar || rc=$?
[ "$rc" != 0 ] || falha "com o erro de lógica, o atualizador devia sair com erro"
tem "ensaio: erro de lógica depois de subir os aplicativos" "$REGISTRO" || falha "o atualizar.sh com erro de lógica não chegou a rodar"
[ "$(no_ar)" = "$ANTES" ] || falha "a versão no ar mudou com o erro de lógica (no ar: $(no_ar))"
[ "$(git -C "$RAIZ/codigo" rev-parse HEAD)" = "$ANTES" ] || falha "o código do servidor não voltou para a versão no ar"
cmp -s "$TEMP/instalado" "$RAIZ/bin/atualizar.sh" || falha "o atualizar.sh com erro de lógica foi instalado"
[ "$(cat "$RAIZ/estado/tentativas-$SEGUINTE" 2>/dev/null)" = 1 ] || falha "tentativas-$SEGUINTE devia valer 1 (contada uma vez)"
for servico in gestao loja site totem worker; do
  v="$(versao_em "$servico")"
  [ "$v" = "erp-app:$ANTES running" ] || falha "depois da volta, o $servico está em \"$v\"; devia estar em erp-app:$ANTES, rodando"
done
saude=0
for _ in $(seq 1 60); do
  if "$DOCKER" exec "$("$DOCKER" ps -q --filter "label=com.docker.compose.project=$PROJETO" --filter "label=com.docker.compose.service=gestao")" node -e '
      fetch("http://127.0.0.1:3000/api/saude").then(r => r.json())
        .then(j => process.exit(j.ok && j.versao === process.env.ERP_VERSAO ? 0 : 1))
        .catch(() => process.exit(1))' 2>/dev/null; then saude=1; break; fi
  sleep 2
done
[ "$saude" = 1 ] || falha "depois da volta, a gestão não respondeu a saúde com a versão $ANTES"
mostrar
ok "atualizar.sh novo com erro de lógica depois de subir os aplicativos: quem passou a vez voltou a versão no ar (código, aplicativos e saúde), tentativa contada uma vez"

# 5. A porta do Caddy presa na troca: uma versão de mentira com o atualizador instalado (o mesmo: ele mesmo implanta) e uma
#    mudança à toa. Logo depois de o Caddy antigo sair, a porta HTTPS fica presa por alguns segundos (o docker de mentira).
#    O atualizador espera e tenta de novo, com registro, e a versão sobe inteira, com o Caddy novo de pé.
ANTES="$(no_ar)"
cp "$RAIZ/bin/atualizar.sh" "$TEMP/instalado"
versao_de_mentira "$ANTES" '
  cp "$TEMP/instalado" infra/homologacao/atualizar.sh
  printf "\n# Ensaio do atualizador: a porta do Caddy presa na troca.\n" >> infra/homologacao/compose.yml' "a porta do Caddy presa na troca"
touch "$TEMP/prender-porta"
rc=0; ERP_ENSAIO_PRENDER_PORTA="$TEMP/prender-porta" atualizar || rc=$?
if [ -e "$TEMP/prender-porta" ] || [ ! -s "$TEMP/prender-porta.presa" ]; then falha "o ensaio não prendeu a porta do Caddy na troca"; fi
[ "$rc" = 0 ] || falha "com a porta do Caddy presa por alguns segundos na troca, a versão não subiu (no ar: $(no_ar))"
tem "a porta do Caddy ainda está presa" "$REGISTRO" || falha "a porta ficou presa, mas o atualizador não registrou a espera"
[ "$(no_ar)" = "$SEGUINTE" ] || falha "com a porta presa, a versão nova não ficou no ar (no ar: $(no_ar))"
for servico in gestao loja site totem worker caddy; do
  v="$(versao_em "$servico")"
  case "$servico" in
    caddy) [ "${v##* }" = running ] || falha "depois da porta presa, o Caddy está em \"$v\"; devia estar rodando" ;;
    *) [ "$v" = "erp-app:$SEGUINTE running" ] || falha "depois da porta presa, o $servico está em \"$v\"; devia estar em erp-app:$SEGUINTE, rodando" ;;
  esac
done
mostrar
ok "a porta do Caddy presa na troca: o atualizador esperou, tentou de novo (com registro) e a versão subiu com o Caddy novo de pé"

echo "ENSAIO DO ATUALIZADOR: tudo certo (${ANTERIOR:0:12} -> volta da nova -> ${NOVO:0:12} -> variável nova -> atualizador quebrado -> erro de lógica com volta -> porta do Caddy presa)."
