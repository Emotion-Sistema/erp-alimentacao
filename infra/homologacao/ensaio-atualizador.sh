#!/usr/bin/env bash
# Ensaio do ATUALIZADOR da homologação (decisão 0067) numa máquina com Docker, sem tocar em servidor nenhum. Faz o que o
# servidor faz quando chega uma versão, com o atualizador que o servidor teria instalado:
#   0. "Servidor na versão anterior": o atualizar.sh da versão ANTERIOR instalado e o erp.env que ele deixa.
#   1. Chega a versão NOVA: o atualizador da ANTERIOR tem de implantá-la (é a passagem que o servidor vai fazer).
#   2. Chega uma versão seguinte de mentira que exige uma variável nova (":?" no compose, criada só pelo atualizador
#      dela): o atualizador da NOVA tem de passar a vez ao dela ANTES de implantar. A trava continua valendo durante a
#      troca (uma segunda execução ao mesmo tempo não entra).
#   3. Chega uma versão de mentira com o atualizar.sh quebrado: o atualizador atual implanta sozinho e não o instala.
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
falha() { echo "ENSAIO DO ATUALIZADOR FALHOU: $*"; [ -f "$REGISTRO" ] && tail -n 40 "$REGISTRO"; exit 1; }
ok() { echo "ok: $*"; }
# As mensagens do atualizador (as que o servidor mostra em "erp registros"), recuadas.
mostrar() { grep -E '^\[erp-atualizar\]' "$REGISTRO" | sed 's/^/    /' || true; }
tem() { grep -q -- "$1" "$2"; }

# A imagem: a do ensaio-local.sh, ou montada agora.
if ! "$DOCKER" image inspect "$IMAGEM" >/dev/null 2>&1; then
  extra=()
  [ -n "${ERP_CA_EXTRA:-}" ] && extra=(--network host --build-arg HTTPS_PROXY="${HTTPS_PROXY:-}" --secret "id=ca_extra,src=$ERP_CA_EXTRA")
  "$DOCKER" build -q "${extra[@]}" -t "$IMAGEM" -f infra/homologacao/Dockerfile . >/dev/null || falha "montar a imagem"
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
    args=(); achou=0
    while [ $# -gt 0 ]; do
      case "$1" in
        -p|--project-name) args+=(-p "$ERP_ENSAIO_PROJETO"); achou=1; shift 2 ;;
        *) args+=("$1"); shift ;;
      esac
    done
    [ "$achou" = 1 ] || args=(-p "$ERP_ENSAIO_PROJETO" "${args[@]}")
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
porta_livre() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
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
ERP_PORTA_HTTP=$(porta_livre)
ERP_PORTA_HTTPS=$(porta_livre)
FIM
# A imagem da anterior também (só para a volta, se algo falhar).
"$TEMP/ferramentas/docker" build -q -t "erp-app:$ANTERIOR" .
atualizar || falha "o atualizador da versão anterior ($ANTERIOR) não rodou parado na própria versão"
[ "$(no_ar)" = "$ANTERIOR" ] || falha "a versão no ar mudou sem versão nova"
mostrar
ok "servidor na versão anterior ${ANTERIOR:0:12}, com o atualizador dela"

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

# 2. A seguinte exige uma variável nova; só o atualizador dela a cria.
git -C "$REPO" show "$NOVO:infra/homologacao/atualizar.sh" > "$TEMP/do-novo"
[ "$(grep -c '^BACKUP_ENV=' "$TEMP/do-novo")" = 1 ] || falha "não achei onde pôr a variável nova no atualizar.sh"
versao_de_mentira "$NOVO" '
  printf "\n# Ensaio do atualizador (decisão 0067): variável que só o atualizador desta versão cria.\nx-ensaio-variavel-nova: \${ERP_ENSAIO_VARIAVEL_NOVA:?}\n" >> infra/homologacao/compose.yml
  sed -i "/^BACKUP_ENV=/i grep -q \"^ERP_ENSAIO_VARIAVEL_NOVA=\" \"\$SEGREDOS\" || { echo \"ERP_ENSAIO_VARIAVEL_NOVA=\$(openssl rand -hex 8)\" >> \"\$SEGREDOS\"; log \"ERP_ENSAIO_VARIAVEL_NOVA criada\"; }" infra/homologacao/atualizar.sh
  bash -n infra/homologacao/atualizar.sh' "exige ERP_ENSAIO_VARIAVEL_NOVA"
# Roda em segundo plano para conferir a trava durante a troca.
PATH="$TEMP/ferramentas:$PATH" ERP_RAIZ="$RAIZ" ERP_BIN="$TEMP/bin-erp" "$RAIZ/bin/atualizar.sh" > "$REGISTRO" 2>&1 &
pid=$!
trocou=0
for _ in $(seq 1 120); do
  if tem "passo a vez" "$REGISTRO"; then trocou=1; break; fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.5
done
if [ "$trocou" = 1 ]; then
  segunda="$(PATH="$TEMP/ferramentas:$PATH" ERP_RAIZ="$RAIZ" ERP_BIN="$TEMP/bin-erp" "$RAIZ/bin/atualizar.sh" 2>&1 || true)"
  grep -q "outra atualização em andamento" <<<"$segunda" || { kill "$pid" 2>/dev/null || true; echo "$segunda"; falha "a trava não valeu depois da troca do atualizador"; }
fi
wait "$pid" || falha "o atualizador da versão nova não subiu a seguinte, que exige variável nova (no ar: $(no_ar))"
[ "$trocou" = 1 ] || falha "o atualizador não passou a vez para o da versão seguinte"
[ "$(no_ar)" = "$SEGUINTE" ] || falha "a versão seguinte não ficou no ar (no ar: $(no_ar))"
tem "^ERP_ENSAIO_VARIAVEL_NOVA=" "$RAIZ/segredos/erp.env" || falha "a variável nova não foi criada"
[ "$(grep -c "ERP_ENSAIO_VARIAVEL_NOVA criada" "$REGISTRO")" = 1 ] || falha "a variável nova devia ser criada uma vez"
[ "$(grep -c "passo a vez" "$REGISTRO")" = 1 ] || falha "o atualizador passou a vez mais de uma vez"
[ ! -e "$RAIZ/estado/tentativas-$SEGUINTE" ] || falha "sobrou a contagem de tentativas"
git -C "$RAIZ/codigo" show "$SEGUINTE:infra/homologacao/atualizar.sh" > "$TEMP/esperado"
cmp -s "$TEMP/esperado" "$RAIZ/bin/atualizar.sh" || falha "o atualizador da versão seguinte não ficou instalado"
mostrar
ok "a versão seguinte exigiu variável nova: o atualizador passou a vez ao dela antes de implantar (uma vez, com a trava), ela criou a variável e subiu"

# 3. A seguinte traz o atualizar.sh quebrado: o atual implanta sozinho e continua instalado.
cp "$RAIZ/bin/atualizar.sh" "$TEMP/instalado"
versao_de_mentira "$SEGUINTE" 'printf "\nif então\n" >> infra/homologacao/atualizar.sh' "atualizar.sh quebrado"
atualizar || falha "com o atualizar.sh novo quebrado, o atual não subiu a versão"
tem "erro de sintaxe; sigo com o atualizador atual" "$REGISTRO" || falha "não avisou do atualizar.sh quebrado"
[ "$(no_ar)" = "$SEGUINTE" ] || falha "a versão com o atualizar.sh quebrado não ficou no ar"
cmp -s "$TEMP/instalado" "$RAIZ/bin/atualizar.sh" || falha "o atualizar.sh quebrado foi instalado"
mostrar
ok "atualizar.sh novo quebrado: não passou a vez nem foi instalado; o atual implantou a versão"

echo "ENSAIO DO ATUALIZADOR: tudo certo (${ANTERIOR:0:12} -> ${NOVO:0:12} -> variável nova -> atualizador quebrado)."
