#!/usr/bin/env bash
# Restaurar o banco a partir do backup (E22, decisão 0049). Passo a passo para pessoas: infra/backup/LEIA-ME.md.
# Uso (no servidor: erp backup restaurar ...):
#   restaurar.sh --ultimo                        até o último dado que chegou ao destino (o servidor sumiu)
#   restaurar.sh --ate "2026-12-09 14:30"        até esse minuto, horário da loja (desfazer um erro grave)
# Opções:
#   --substituir      o projeto já tem um banco: guarda uma cópia dele num volume "<projeto>_banco-antes-<data>" e
#                     restaura no lugar (nada é apagado)
#   --aceitar-lacuna  só com --ultimo: falta um pedaço do registro no destino; restaura até antes do buraco, sabendo
#                     que perde o que veio depois
#   --ligar           no fim, liga gestão, loja, site, worker e Caddy (sem isso, só o banco fica de pé, para conferir e
#                     reconciliar ANTES de o worker reenviar qualquer coisa)
#   --sim             não pergunta nada (ensaio)
# O banco restaurado sobe SEM mandar registro ao destino (archive_mode=off), para não misturar com o backup do banco
# original. Depois de conferir e reconciliar: erp backup proteger (liga o sistema todo, volta a mandar o registro ao
# destino e faz um backup completo novo).
# Se qualquer fase falhar, o volume é esvaziado de novo e nada sobe: nunca fica um banco restaurado pela metade.
set -euo pipefail
. "$(dirname "$0")/comum.sh"
export ERP_BACKUP_ARQUIVAR=off
# Horários na tela e o --ate: sempre o horário da loja.
export TZ="${ERP_FUSO:-America/Sao_Paulo}"

modo="" ate="" substituir=0 lacuna=0 ligar=0 sim=0
while [ $# -gt 0 ]; do
  case "$1" in
    --ultimo) modo=ultimo ;;
    --ate) modo=ate; ate="${2:?informe o horário, ex.: --ate \"2026-12-09 14:30\"}"; shift ;;
    --substituir) substituir=1 ;;
    --aceitar-lacuna) lacuna=1 ;;
    --ligar) ligar=1 ;;
    --sim) sim=1 ;;
    *) echo "opção desconhecida: $1 (veja o começo deste arquivo)"; exit 2 ;;
  esac
  shift
done
[ -n "$modo" ] || { echo "uso: restaurar.sh --ultimo | --ate \"AAAA-MM-DD HH:MM\" [--substituir] [--ligar]"; exit 2; }

passo() { echo; echo "==> $*"; }
falha() { echo; echo "RESTAURAÇÃO PAROU: $*"; exit 1; }
TEMPOS="${ERP_RESTAURAR_TEMPOS:-}"
fase_inicio=0
comecar() { fase_inicio=$(agora_s); passo "$2"; FASE="$1"; }
terminar() {
  local s=$(($(agora_s) - fase_inicio))
  echo "    ($(duracao "$s"))"
  [ -n "$TEMPOS" ] && echo "$FASE $s" >> "$TEMPOS"
  return 0
}
perguntar() {
  [ "$sim" = 1 ] && return 0
  local r
  read -rp "$1 Digite SIM para continuar: " r </dev/tty
  [ "$r" = SIM ] || falha "cancelado por quem está no terminal."
}

backup_ligado || falha "falta o arquivo do backup ($ERP_BACKUP_ENV). Copie-o do kit de recuperação (LEIA-ME.md)."
[ -f "$ERP_SEGREDOS" ] || falha "falta o arquivo de segredos do sistema ($ERP_SEGREDOS). Copie-o do kit de recuperação."
[ -n "$ERP_VERSAO" ] || falha "não sei a versão do sistema (ERP_VERSAO ou $ERP_RAIZ/estado/atual)."
docker image inspect "erp-app:$ERP_VERSAO" >/dev/null 2>&1 || falha "falta a imagem do sistema erp-app:$ERP_VERSAO (no servidor novo: rode o preparo antes)."
# Servidor novo: a imagem do banco com o pgBackRest ainda não existe (o preparo sobe o postgres:16 puro).
if ! docker image inspect erp-banco:16 >/dev/null 2>&1; then
  docker build --quiet -t erp-banco:16 -f "$ERP_CODIGO/infra/backup/Dockerfile" "$ERP_CODIGO/infra/backup" >/dev/null ||
    falha "não consegui montar a imagem do banco com o pgBackRest (internet do servidor?)."
fi
STANZA="$(grep -E '^PGBACKREST_STANZA=' "$ERP_BACKUP_ENV" | cut -d= -f2)"
STANZA="${STANZA:-erp}"
VOLUME="${ERP_PROJETO}_banco-dados"
inicio_total=$(agora_s)

# No servidor, a atualização automática e o vigia esperam a restauração terminar (voltam no fim, dando certo ou não).
pausados=()
if [ "$ERP_PROJETO" = erp ] && [ "$(id -u)" = 0 ] && command -v systemctl >/dev/null; then
  for u in erp-atualizar.timer erp-vigia.timer; do
    if systemctl is-active --quiet "$u"; then systemctl stop "$u"; pausados+=("$u"); fi
  done
fi
voltar_timers() { local u; for u in "${pausados[@]}"; do systemctl start "$u" || true; done; }
esvaziar_volume() {
  docker run --rm -v "$VOLUME":/d --entrypoint sh erp-banco:16 -c 'find /d -mindepth 1 -delete' >/dev/null 2>&1 || true
}
restaurando=0
ao_sair() {
  local codigo=$?
  if [ "$codigo" != 0 ] && [ "$restaurando" = 1 ]; then
    echo "    O banco restaurado pela metade foi parado e o volume esvaziado: nada ficou de pé com dados incompletos."
    compose stop banco >/dev/null 2>&1 || true
    esvaziar_volume
  fi
  voltar_timers
}
trap ao_sair EXIT

# ---------- 1. ler o destino ----------
comecar ler_destino "Lendo o destino do backup"
info="$(pgbr_avulso info --output=json 2>"${TMPDIR:-/tmp}/erp-restaurar-erro.$$")" || {
  cat "${TMPDIR:-/tmp}/erp-restaurar-erro.$$" | tail -5
  rm -f "${TMPDIR:-/tmp}/erp-restaurar-erro.$$"
  falha "não consegui ler o destino do backup. Causas comuns: destino fora do ar, credenciais do destino erradas, ou a chave de criptografia (PGBACKREST_REPO1_CIPHER_PASS) não é a deste backup."
}
rm -f "${TMPDIR:-/tmp}/erp-restaurar-erro.$$"
# Com a chave errada, a resposta pode vir com texto embaralhado (ilegível): é o mesmo caso, com a mesma mensagem.
if ! codigo="$(jq -r '.[0].status.code // 99' <<<"$info" 2>/dev/null)"; then
  echo "    resposta ilegível do destino: $(LC_ALL=C tr -cd '[:print:]' <<<"$info" | grep -oE '\[[A-Za-z]+Error\][^"]{0,80}' | head -1)"
  falha "não consegui ler o destino do backup (resposta ilegível). Causas comuns: chave de criptografia (PGBACKREST_REPO1_CIPHER_PASS) que não é a deste backup, ou destino de outro sistema."
fi
if [ "$codigo" != 0 ]; then
  echo "    $(jq -r '[.[0].status.message, (.[0].repo[]?.status.message // empty)] | join(" | ")' <<<"$info")"
  falha "não consegui ler o destino do backup (código $codigo, motivo acima). Causas comuns: destino fora do ar, credenciais do destino erradas, chave de criptografia (PGBACKREST_REPO1_CIPHER_PASS) que não é a deste backup, ou destino vazio."
fi
jq -r '.[0].backup[] | "    backup \(.label) (\(.type)): terminou em \(.timestamp.stop | strflocaltime("%d/%m/%Y %H:%M:%S"))"' <<<"$info"
ARQ_ID="$(jq -r '.[0].archive[-1].id' <<<"$info")"
terminar

# ---------- 2. escolher o backup ----------
comecar escolher "Escolhendo o backup"
if [ "$modo" = ate ]; then
  alvo_s="$(date -d "$ate" +%s 2>/dev/null)" || falha "não entendi o horário \"$ate\" (use AAAA-MM-DD HH:MM)."
  alvo="$(date -d "@$alvo_s" '+%Y-%m-%d %H:%M:%S%z')"
  [ "$alvo_s" -lt "$(agora_s)" ] || falha "o horário pedido ainda não chegou. Para ir até o último dado, use --ultimo."
  escolhido="$(jq -c --argjson t "$alvo_s" '[.[0].backup[] | select(.error | not) | select(.timestamp.stop < $t)] | last // empty' <<<"$info")"
  [ -n "$escolhido" ] || falha "não há backup terminado antes de $alvo. O mais antigo guardado terminou em $(jq -r '.[0].backup[0].timestamp.stop | strflocaltime("%d/%m/%Y %H:%M")' <<<"$info")."
  echo "    ponto pedido: $alvo"
else
  escolhido="$(jq -c '[.[0].backup[] | select(.error | not)] | last // empty' <<<"$info")"
  [ -n "$escolhido" ] || falha "o destino não tem nenhum backup completo."
fi
ROTULO="$(jq -r .label <<<"$escolhido")"
INICIO_WAL="$(jq -r .archive.start <<<"$escolhido")"
echo "    usando o backup $ROTULO (terminou em $(jq -r '.timestamp.stop | strflocaltime("%d/%m/%Y %H:%M:%S")' <<<"$escolhido"))"
terminar

# ---------- 3. conferir o registro contínuo (WAL) no destino ----------
comecar conferir_wal "Conferindo se o registro contínuo (WAL) está inteiro no destino"
segno() { echo $((16#${1:8:8} * 256 + 16#${1:16:8})); }
mapfile -t nomes < <(pgbr_avulso repo-ls --recurse "archive/$STANZA/$ARQ_ID" | grep -oE '[0-9A-F]{24}-' | tr -d '-' | sort -u)
[ "${#nomes[@]}" -gt 0 ] || falha "o destino não tem nenhum pedaço do registro contínuo (WAL)."
declare -A tem=()
maior=0
for n in "${nomes[@]}"; do
  s=$(segno "$n"); tem[$s]=1
  [ "$s" -gt "$maior" ] && maior=$s
done
primeiro=$(segno "$INICIO_WAL")
buraco=""
for ((s = primeiro; s <= maior; s++)); do
  if [ -z "${tem[$s]:-}" ]; then buraco=$s; break; fi
done
if [ -n "$buraco" ]; then
  nome_buraco="$(printf '%08X%08X' $((buraco / 256)) $((buraco % 256)))"
  if [ "$modo" = ultimo ] && [ "$lacuna" = 0 ]; then
    falha "falta o pedaço ...$nome_buraco do registro no destino. A restauração pararia ali, em silêncio, e tudo o que veio depois ficaria de fora. Para restaurar mesmo assim até antes do buraco (perdendo o resto), repita com --aceitar-lacuna."
  fi
  echo "    ATENÇÃO: falta o pedaço ...$nome_buraco do registro. Se o ponto pedido for depois dele, a restauração vai parar com erro (o PostgreSQL recusa chegar a um ponto que não alcança)."
else
  echo "    registro inteiro: $((maior - primeiro + 1)) pedaço(s) desde o backup, sem buraco"
fi
terminar

# ---------- 4. preparar o lugar ----------
comecar preparar "Preparando o lugar do banco ($VOLUME)"
if [ -n "$(compose ps -q banco 2>/dev/null)" ]; then
  [ "$substituir" = 1 ] || falha "o banco deste servidor ($ERP_PROJETO) existe. Para restaurar no lugar dele (guardando uma cópia), repita com --substituir."
  perguntar "Vou PARAR o sistema inteiro ($ERP_PROJETO) e guardar uma cópia do banco atual antes de restaurar."
  compose stop
fi
if docker volume inspect "$VOLUME" >/dev/null 2>&1 &&
  [ -n "$(docker run --rm -v "$VOLUME":/d --entrypoint sh erp-banco:16 -c 'ls -A /d | head -1')" ]; then
  [ "$substituir" = 1 ] || falha "o volume $VOLUME já tem um banco. Para guardar uma cópia dele e restaurar no lugar, repita com --substituir."
  copia="${ERP_PROJETO}_banco-antes-$(date +%Y%m%d-%H%M%S)"
  echo "    guardando o banco atual no volume $copia (nada é apagado)"
  docker volume create "$copia" >/dev/null
  docker run --rm -v "$VOLUME":/de -v "$copia":/para --entrypoint sh erp-banco:16 -c 'cp -a /de/. /para/' || falha "não consegui guardar a cópia do banco atual (disco cheio?)."
  esvaziar_volume
fi
terminar

# ---------- 5. trazer os arquivos do backup ----------
comecar restaurar_arquivos "Trazendo os arquivos do backup $ROTULO"
restaurando=1
opcoes=(--set="$ROTULO")
if [ "$modo" = ate ]; then
  opcoes+=(--type=time "--target=$alvo" --target-action=promote --target-timeline=current)
fi
pgbr_avulso restore "${opcoes[@]}" || falha "o pgBackRest não conseguiu restaurar (arquivo corrompido ou ilegível no destino, chave errada, disco cheio; mensagem acima)."
terminar

# ---------- 6. aplicar o registro até o ponto ----------
comecar recuperar "Aplicando o registro contínuo até o ponto (o PostgreSQL confere cada pedaço)"
compose up -d --no-deps banco
limite=$(($(agora_s) + ${ERP_RESTAURAR_LIMITE:-7200}))
pronto=0
# Falha = o PostgreSQL parou (o contêiner saiu ou está reiniciando), PANIC, ou o ponto não foi alcançado. As linhas
# "FATAL: the database system is starting up" NÃO são falha: são as conferências deste script durante a recuperação
# (achado do ensaio com 1,4 GB).
banco_caiu() {
  local id estado
  id="$(compose ps -a -q banco)"
  [ -n "$id" ] || return 0
  estado="$(docker inspect -f '{{.State.Status}} {{.RestartCount}}' "$id" 2>/dev/null)"
  [ "$estado" != "running 0" ] && return 0
  compose logs --no-log-prefix banco 2>/dev/null | grep -qE 'PANIC|recovery ended before configured recovery target'
}
while [ "$(agora_s)" -lt "$limite" ]; do
  if banco_caiu; then break; fi
  if [ "$(compose exec -T banco psql -U postgres -d postgres -tAc 'SELECT pg_is_in_recovery()' 2>/dev/null)" = f ]; then pronto=1; break; fi
  sleep 2
done
registro="$(compose logs --no-log-prefix banco 2>/dev/null)"
if [ "$pronto" != 1 ]; then
  grep -E 'FATAL|PANIC|recovery|redo' <<<"$registro" | grep -v 'starting up' | tail -8 | sed 's/^/    /'
  if grep -q 'recovery ended before configured recovery target was reached' <<<"$registro"; then
    falha "o registro contínuo no destino não chega até o ponto pedido (falta pedaço ou o ponto é depois do último dado salvo). Escolha um horário anterior ou use --ultimo."
  fi
  falha "o banco restaurado não ficou pronto (mensagens acima)."
fi
chegou="$(grep -oE '(last completed transaction was at log time|recovery stopping before commit of transaction [0-9]+, time) [^"]+' <<<"$registro" | tail -1 | grep -oE '[0-9]{4}-[0-9]{2}-[0-9]{2} [0-9:.]+[+-][0-9]{2}' || true)"
echo "    banco restaurado de pé. Última transação recuperada: ${chegou:-(nenhuma depois do backup)}"
[ -n "$TEMPOS" ] && echo "ultima_transacao ${chegou:-}" >> "$TEMPOS"
terminar

# ---------- 7. migrações e papéis ----------
comecar migracoes "Conferindo migrações e papéis do banco com a versão do sistema"
compose run --rm -T migrar >/dev/null || falha "as migrações não rodaram no banco restaurado."
arquivos=$(find "$ERP_CODIGO/packages/banco/migracoes" -name '*.up.sql' | wc -l)
aplicadas=$(sql_banco "SELECT count(*) FROM migracao_aplicada")
[ "$arquivos" = "$aplicadas" ] || falha "migrações fora de ordem: $aplicadas aplicadas no banco, $arquivos na versão do sistema."
echo "    migrações em dia: $aplicadas"
restaurando=0
terminar

# ---------- 8. reconciliação ----------
comecar reconciliar "O que conferir ANTES de ligar o worker (reconciliação)"
sql_banco "
  SELECT '    último pedido aberto: ' || coalesce(to_char(max(aberto_em) AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI:SS'), 'nenhum') FROM pedido
  UNION ALL SELECT '    último envio à cozinha: ' || coalesce(to_char(max(enviada_em) AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI:SS'), 'nenhum') FROM pedido_rodada
  UNION ALL SELECT '    último pagamento: ' || coalesce(to_char(max(em) AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI:SS'), 'nenhum') FROM pedido_pagamento
  UNION ALL SELECT '    último movimento de estoque: ' || coalesce(to_char(max(criado_em) AT TIME ZONE 'America/Sao_Paulo', 'DD/MM HH24:MI:SS'), 'nenhum') FROM estoque_movimento
  UNION ALL SELECT '    tickets que o worker vai oferecer de novo às telas da cozinha: ' || count(*) FROM outbox_evento e
    WHERE e.tipo = 'producao.ticket_criado' AND e.criado_em > now() - interval '12 hours'
      AND NOT EXISTS (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = 'producao' AND t.evento_id = e.id)
  UNION ALL SELECT '    cobranças Pix aguardando (o worker consulta o banco e marca as pagas): ' || count(*) FROM pix_cobranca WHERE estado = 'aguardando'
  UNION ALL SELECT '    caixas abertos: ' || count(*) FROM caixa_sessao WHERE fechada_em IS NULL"
cat <<'FIM'
    Tudo que aconteceu DEPOIS da última transação recuperada não está neste banco. Antes de ligar o worker:
    - pedidos feitos depois: relançar pelo papel/comanda (a baixa de estoque acontece de novo, uma vez, ao enviar);
    - Pix e cartão recebidos depois: conferir no extrato do banco e da maquininha e lançar no caixa;
    - notas fiscais emitidas depois (quando a E20 estiver no ar): conferir no portal do provedor fiscal;
    - tickets acima: avisar a cozinha que podem reaparecer nas telas (não baixam estoque de novo).
FIM
terminar

# ---------- 9. ligar ----------
if [ "$ligar" = 1 ]; then
  comecar ligar "Ligando os aplicativos e o worker"
  # shellcheck disable=SC2086
  compose up -d --no-deps ${ERP_RESTAURAR_SERVICOS:-gestao loja site worker caddy}
  ok=0
  for _ in $(seq 1 90); do
    if compose exec -T gestao node -e 'fetch("http://127.0.0.1:3000/api/saude").then(r => r.json()).then(j => process.exit(j.ok ? 0 : 1)).catch(() => process.exit(1))' 2>/dev/null; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || falha "a gestão não respondeu à saúde depois de ligar."
  echo "    gestão respondendo com o banco restaurado"
  terminar
fi

total=$(($(agora_s) - inicio_total))
[ -n "$TEMPOS" ] && echo "total $total" >> "$TEMPOS"
echo
echo "RESTAURAÇÃO TERMINADA em $(duracao "$total")."
if [ "$ligar" = 1 ]; then
  echo "O sistema está no ar com o banco restaurado, SEM mandar registro ao destino."
else
  echo "Só o banco está de pé (o worker não reenviou nada)."
fi
echo "Depois de conferir e reconciliar: erp backup proteger (liga tudo, volta a mandar o registro ao destino e faz um backup completo novo)."
