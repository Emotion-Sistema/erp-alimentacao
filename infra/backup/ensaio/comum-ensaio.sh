#!/usr/bin/env bash
# Preparação comum dos ensaios do backup (E22, decisão 0049): ensaio-restauracao.sh e ensaio-falhas.sh.
# Tudo fictício e numa pasta temporária: senhas e chave do backup geradas na hora, destino S3 de mentira (moto, só
# para teste), certificado próprio. Nada toca servidor nenhum. Contêineres, redes e volumes com o prefixo "e22-".
#   ERP_CA_EXTRA=/root/.ccr/ca-bundle.crt  só na sessão do Claude (rede com proxy de certificado próprio)
#   ERP_ENSAIO_REAPROVEITAR=1             usa as imagens já montadas (erp-app da versão do ensaio e erp-banco:16)
# Lido com "." depois de "set -euo pipefail" e de ir para a raiz do repositório.

VERSAO="$(printf '%040d' 0 | tr 0 2)"   # um "commit" de mentira, 40 caracteres (o da homologação é eee...)
TEMP="$(mktemp -d)"
export ERP_CODIGO="$PWD" ERP_VERSAO="$VERSAO"
export ERP_SEGREDOS="$TEMP/erp.env" ERP_BACKUP_ENV="$TEMP/backup.env" ERP_BACKUP_ARQUIVOS="$TEMP/arquivos-do-destino"
export ERP_COMPOSE_EXTRA="$TEMP/rede.yml"
# Sem a barra de progresso do compose (polui o registro do ensaio).
export COMPOSE_PROGRESS=quiet
S3=e22-s3
REDES=()
# shellcheck source=infra/backup/comum.sh
. infra/backup/comum.sh
# shellcheck source=infra/homologacao/ensaio-comum.sh
. infra/homologacao/ensaio-comum.sh
# shellcheck source=infra/homologacao/chaves-web-push.sh
. infra/homologacao/chaves-web-push.sh
# shellcheck source=infra/backup/kit.sh
. infra/backup/kit.sh

# As senhas e chaves do servidor valem só pelo erp.env do ensaio. Uma exportada no terminal (ex.: a senha local paralela
# ERP_SENHA_TOTEM das obras, docs/06) passaria por cima do --env-file no compose.
while read -r nome; do unset "$nome"; done < <(compgen -e | grep -E '^ERP_(SENHA|CHAVE|PIX|WEB_PUSH)_' || true)
porta_livre() { python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
ok() { echo "ok: $*"; }
titulo() { echo; echo "######## $*"; }
falha() { echo; echo "ENSAIO FALHOU: $*"; exit 1; }

# no <projeto> <args do compose...>: o compose do "servidor" <projeto> (cada um com a sua rede e os seus volumes).
no() {
  local ERP_PROJETO="$1"
  export ERP_ENSAIO_REDE="$1"
  shift
  compose "$@"
}
# Os scripts do backup (backup.sh, restaurar.sh, vigia.sh) como o servidor <projeto> os rodaria.
script_no() {
  local p="$1" s="$2"
  shift 2
  mkdir -p "$TEMP/raiz-$p/estado"
  ERP_PROJETO="$p" ERP_ENSAIO_REDE="$p" ERP_RAIZ="$TEMP/raiz-$p" bash "infra/backup/$s" "$@"
}
sql_no() { no "$1" exec -T banco psql -U postgres -d erp -tA -v ON_ERROR_STOP=1 -c "$2"; }

limpar_ensaio() {
  local p
  for p in "${REDES[@]}"; do
    ERP_PROJETO="$p" ERP_ENSAIO_REDE="$p" compose --profile ferramentas down -v --remove-orphans >/dev/null 2>&1 || true
    # Cópias guardadas pelo --substituir, se algum caso usou.
    docker volume ls -q --filter "name=^${p}_banco-antes-" | xargs -r docker volume rm >/dev/null 2>&1 || true
  done
  docker rm -f "$S3" >/dev/null 2>&1 || true
  for p in "${REDES[@]}"; do docker network rm "$p" >/dev/null 2>&1 || true; done
  rm -rf "$TEMP"
}

# Um "servidor": rede própria, onde o destino S3 de teste também aparece (como a internet apareceria).
DESTINO_FORA=0
novo_servidor() {
  docker network create "$1" >/dev/null
  REDES+=("$1")
  if [ "$DESTINO_FORA" = 1 ]; then
    return 0
  elif docker inspect "$S3" >/dev/null 2>&1; then
    docker network connect --alias s3-teste "$1" "$S3"
  else
    docker run -d --name "$S3" --network "$1" --network-alias s3-teste -v "$TEMP/s3:/certificado:ro" e22-s3-teste:1 >/dev/null
  fi
}

# O erp.env de um servidor recém-preparado (como o preparar-servidor.sh faria): senhas, chave dos segredos e par do Web
# Push sorteados na hora. O original usa um; o servidor restaurado do ensaio, OUTRO (revisão do PR 363, rodada 2, item 8).
escrever_segredos() {
  cat >"$1" <<FIM
ERP_DOMINIO=localhost
ERP_SENHA_POSTGRES=$(openssl rand -hex 24)
ERP_SENHA_DONO=$(openssl rand -hex 24)
ERP_SENHA_APP=$(openssl rand -hex 24)
ERP_SENHA_WORKER=$(openssl rand -hex 24)
ERP_SENHA_SITE=$(openssl rand -hex 24)
ERP_SENHA_SITE_ORCAMENTO=$(openssl rand -hex 24)
ERP_SENHA_LOJA=$(openssl rand -hex 24)
ERP_SENHA_TOTEM=$(openssl rand -hex 24)
ERP_CHAVE_SEGREDOS=$(openssl rand -base64 32)
ERP_PIX_SIMULADOR_SEGREDO=$(openssl rand -hex 32)
ERP_PIX_SIMULADOR_CODIGO=$(openssl rand -hex 8)
$(chaves_web_push)
ERP_CHAVE_CLUBE=$(openssl rand -base64 32)
ERP_CHAVE_ENTREGA=$(openssl rand -base64 32)
ERP_CHAVE_ACOMPANHE=$(openssl rand -base64 32)
ERP_CADDY_EXTRA=$TEMP/caddy
ERP_PORTA_HTTP=$(porta_livre)
ERP_PORTA_HTTPS=$PORTA_HTTPS
FIM
  chmod 600 "$1"
}

preparar_ensaio() {
  trap limpar_ensaio EXIT
  PORTA_HTTPS=$(porta_livre)
  escrever_segredos "$ERP_SEGREDOS"
  mkdir -p "$TEMP/caddy" "$TEMP/s3" "$ERP_BACKUP_ARQUIVOS"
  openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TEMP/s3/s3.key" -out "$TEMP/s3/s3.crt" -days 2 \
    -subj /CN=s3-teste -addext "subjectAltName=DNS:s3-teste" 2>/dev/null
  chmod 644 "$TEMP/s3/s3.key"
  cp "$TEMP/s3/s3.crt" "$ERP_BACKUP_ARQUIVOS/s3.crt"
  chmod 755 "$ERP_BACKUP_ARQUIVOS" && chmod 644 "$ERP_BACKUP_ARQUIVOS/s3.crt"
  # Como o servidor teria: tudo do backup por variável PGBACKREST_*, a chave gerada na hora.
  cat >"$ERP_BACKUP_ENV" <<FIM
PGBACKREST_STANZA=erp
PGBACKREST_PG1_PATH=/var/lib/postgresql/data
PGBACKREST_REPO1_CIPHER_TYPE=aes-256-cbc
PGBACKREST_REPO1_CIPHER_PASS=$(openssl rand -base64 48 | tr -d '\n')
PGBACKREST_REPO1_RETENTION_FULL=2
PGBACKREST_COMPRESS_TYPE=zst
PGBACKREST_START_FAST=y
PGBACKREST_LOG_LEVEL_CONSOLE=info
PGBACKREST_LOG_LEVEL_FILE=off
PGBACKREST_ARCHIVE_PUSH_QUEUE_MAX=1GiB
PGBACKREST_REPO1_PATH=/erp-ensaio
PGBACKREST_REPO1_TYPE=s3
PGBACKREST_REPO1_S3_ENDPOINT=s3-teste
PGBACKREST_REPO1_S3_REGION=us-east-1
PGBACKREST_REPO1_S3_BUCKET=e22-backup
PGBACKREST_REPO1_S3_KEY=chave-ficticia-do-ensaio
PGBACKREST_REPO1_S3_KEY_SECRET=$(openssl rand -hex 20)
PGBACKREST_REPO1_S3_URI_STYLE=path
PGBACKREST_REPO1_STORAGE_CA_FILE=/segredos-backup/s3.crt
FIM
  # Cada projeto do ensaio usa a rede de nome igual a ele (criada antes, com o destino S3 dentro).
  cat >"$ERP_COMPOSE_EXTRA" <<'FIM'
networks:
  default:
    name: ${ERP_ENSAIO_REDE:?}
    external: true
FIM

  local extra=()
  if [ -n "${ERP_CA_EXTRA:-}" ]; then
    extra=(--network host --build-arg HTTPS_PROXY="${HTTPS_PROXY:-}" --secret "id=ca_extra,src=$ERP_CA_EXTRA")
  fi
  local t0
  t0=$(agora_s)
  montar() { # montar <imagem> <Dockerfile> <contexto>
    if [ "${ERP_ENSAIO_REAPROVEITAR:-}" = 1 ] && docker image inspect "$1" >/dev/null 2>&1; then
      ok "imagem $1 reaproveitada"
      return 0
    fi
    # Rede ruim ou limite de consultas não podem derrubar o ensaio: 3 tentativas, com espera crescente. Erro no
    # Dockerfile falha nas 3 e para (nada é pulado).
    local tentativa
    for tentativa in 1 2 3; do
      docker build -q "${extra[@]}" -t "$1" -f "$2" "$3" >/dev/null && return 0
      [ "$tentativa" = 3 ] || { echo "montar $1: tentativa $tentativa falhou; de novo em $((tentativa * 30)) s"; sleep $((tentativa * 30)); }
    done
    falha "montar a imagem $1 (3 tentativas)"
  }
  # ERP_ENSAIO_ESPELHO (ex.: mirror.gcr.io/library/): as imagens base vêm do espelho, não do Docker Hub, que limita as
  # consultas (429). A imagem do sistema segue o Dockerfile da homologação como está.
  local espelho="${ERP_ENSAIO_ESPELHO:-}"
  extra+=(--build-arg "IMAGEM_NODE=${espelho}node:22-bookworm-slim")
  montar "erp-app:$VERSAO" infra/homologacao/Dockerfile .
  extra+=(--build-arg "IMAGEM_BASE=${espelho}postgres:16")
  montar erp-banco:16 infra/backup/Dockerfile infra/backup
  # Os mesmos argumentos para quem monta o banco dentro dos scripts (ligar.sh, restaurar.sh): cai no cache.
  export ERP_MONTAR_ARGS="${extra[*]}"
  extra+=(--build-arg "ESPELHO=$espelho")
  montar e22-s3-teste:1 infra/backup/ensaio/s3-teste.Dockerfile infra/backup/ensaio
  # As imagens de fora que o compose da homologação baixaria uma vez só (o Caddy, que o restaurar.sh sobe), com
  # tentativas (429 do espelho em 16/12/2026). A do banco já veio na montagem acima e é pulada.
  local imagens
  mapfile -t imagens < <(ensaio_imagens_de infra/homologacao/compose.yml)
  ensaio_baixar "${imagens[@]}" || falha "baixar as imagens do compose da homologação (o registro recusou em todas as tentativas)"
  ok "imagens prontas em $(duracao $(($(agora_s) - t0))): $(docker run --rm --entrypoint pgbackrest erp-banco:16 version), $(docker run --rm --entrypoint postgres erp-banco:16 --version)"

  docker rm -f "$S3" >/dev/null 2>&1 || true
}

# Destino "fora do ar": some da rede de todos os servidores (o conteúdo fica; o destino de teste guarda em memória,
# então parar o contêiner apagaria tudo, o que um destino de verdade não faz).
destino_fora() {
  local r
  for r in "${REDES[@]}"; do docker network disconnect "$r" "$S3" >/dev/null 2>&1 || true; done
  DESTINO_FORA=1
}
destino_volta() {
  local r
  for r in "${REDES[@]}"; do docker network connect --alias s3-teste "$r" "$S3" >/dev/null 2>&1 || true; done
  DESTINO_FORA=0
}

# Depois do primeiro novo_servidor (o destino precisa de uma rede para responder).
criar_balde() {
  local _
  for _ in $(seq 1 30); do
    docker exec "$S3" python -c "
import boto3
c = boto3.client('s3', endpoint_url='https://s3-teste', verify='/certificado/s3.crt', aws_access_key_id='x', aws_secret_access_key='y', region_name='us-east-1')
c.create_bucket(Bucket='e22-backup')" >/dev/null 2>&1 && return 0
    sleep 1
  done
  falha "o destino S3 de teste não respondeu"
}

# python no destino S3 de teste, com o cliente "c" e o balde "B" prontos (listar, apagar, estragar arquivo).
no_destino() {
  docker exec "$S3" python -c "
import boto3
c = boto3.client('s3', endpoint_url='https://s3-teste', verify='/certificado/s3.crt', aws_access_key_id='x', aws_secret_access_key='y', region_name='us-east-1')
B = 'e22-backup'
def todos(prefixo=''):
    r, t = [], None
    while True:
        k = dict(Bucket=B, Prefix=prefixo) | (dict(ContinuationToken=t) if t else {})
        p = c.list_objects_v2(**k)
        r += [o['Key'] for o in p.get('Contents', [])]
        if not p.get('IsTruncated'): return r
        t = p['NextContinuationToken']
$1"
}

# Um "servidor" com o banco (backup ligado), as migrações, a semente fictícia e o worker.
subir_original() {
  local p="$1"
  novo_servidor "$p"
  criar_balde
  no "$p" up -d --wait banco || falha "o banco do servidor original não subiu"
  no "$p" run --rm -T migrar >/dev/null || falha "migrações no servidor original"
  local dono
  dono="$(grep '^ERP_SENHA_DONO=' "$ERP_SEGREDOS" | cut -d= -f2)"
  # Semente fictícia (logins = cargos, senha de teste) e o movimento de exemplo das 5 semanas, como o pnpm dev faz.
  no "$p" run --rm -T -e NODE_ENV=development -e "DATABASE_URL=postgres://erp_dono:$dono@banco:5432/erp" ferramentas \
    node_modules/.bin/tsx packages/dominio/src/semente-cli.ts >/dev/null || falha "semente fictícia"
  no "$p" run --rm -T migrar >/dev/null || falha "permissões depois da semente"
  movimento "$p" preparar >/dev/null || falha "preparar o movimento do ensaio"
  no "$p" up -d --no-deps worker gestao || falha "worker e gestão"
}

# Movimento do ensaio (pedidos de verdade, como o aplicativo), papel erp_app.
movimento() {
  local p="$1"
  shift
  # A pasta do ensaio vem do repositório (o gerador é só do ensaio; a imagem pode ter sido montada antes dele mudar).
  no "$p" run --rm --no-deps -T -e NODE_ENV=development -v "$ERP_CODIGO/infra/backup/ensaio:/app/infra/backup/ensaio:ro" ferramentas \
    node_modules/.bin/tsx infra/backup/ensaio/movimento.ts "$@"
}

# "Impressão digital" do que importa (só o que o movimento grava; o worker grava outras tabelas sozinho):
# contagens, soma do dinheiro, saldo do estoque, outbox, fotos (conteúdo), usuários e a fila no próprio banco.
# shellcheck disable=SC2034 # usado pelos ensaios que leem este arquivo
DIGITAL="SELECT json_build_object(
  'pedidos', (SELECT count(*) FROM pedido),
  'itens', (SELECT count(*) FROM pedido_item),
  'dinheiro_centavos', (SELECT coalesce(sum(total_centavos), 0) FROM pedido_item),
  'rodadas_enviadas', (SELECT count(*) FROM pedido_rodada WHERE estado = 'enviada'),
  'tickets', (SELECT count(*) FROM producao_ticket),
  'movimentos_de_estoque', (SELECT count(*) FROM estoque_movimento),
  'saldo_do_estoque', (SELECT coalesce(sum(quantidade), 0)::text FROM estoque_saldo),
  'saldo_por_item_md5', (SELECT md5(coalesce(string_agg(item_id || ':' || area || ':' || local || ':' || q, ',' ORDER BY item_id, area, local), ''))
                           FROM (SELECT item_id, area, local, sum(quantidade)::text AS q FROM estoque_saldo GROUP BY 1, 2, 3) s),
  'eventos_outbox', (SELECT count(*) FROM outbox_evento),
  'fotos_md5', (SELECT count(*) || ':' || md5(coalesce(string_agg(md5(conteudo), ',' ORDER BY id), '')) FROM produto_foto),
  'usuarios', (SELECT count(*) FROM usuario),
  'tabelas_da_fila', (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'fila')
)"
