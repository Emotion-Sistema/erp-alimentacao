#!/usr/bin/env bash
# Restaurar o banco a partir do backup (E22, decisão 0049). Passo a passo para pessoas: infra/backup/LEIA-ME.md.
# Uso (no servidor: erp backup restaurar ...):
#   restaurar.sh --ultimo                        até o último dado que chegou ao destino (o servidor sumiu)
#   restaurar.sh --ate "2026-12-09 14:30"        até esse minuto (só AAAA-MM-DD HH:MM, horário da loja: ERP_FUSO)
# Opções:
#   --substituir      o projeto já tem um banco: guarda uma cópia dele num volume "<projeto>_banco-antes-<data>" e
#                     restaura no lugar (nada é apagado)
#   --aceitar-lacuna  só com --ultimo: falta um pedaço do registro no destino; restaura até antes do buraco, sabendo
#                     que perde o que veio depois
#   --ligar           no fim, liga gestão, loja, site, totem e Caddy, com confirmação explícita: o envio do registro fica
#                     DESLIGADO até o proteger (o que for feito antes dele só fica protegido pelo completo novo do
#                     proteger). O worker NÃO liga (nem notas fiscais, tickets ou Pix saem) até o "erp backup proteger".
#   --sim             não pergunta nada (ensaio)
# O banco restaurado sobe SEM mandar registro ao destino (archive_mode=off), para não misturar com o backup do banco
# original. Depois de conferir e reconciliar: erp backup proteger (liga o sistema todo, volta a mandar o registro ao
# destino e faz um backup completo novo).
# Se qualquer fase falhar, o volume é esvaziado de novo e nada sobe: nunca fica um banco restaurado pela metade.
# Trava (B1): ao mexer no banco, cria $ERP_RAIZ/estado/restauracao-pendente. Enquanto ela existir, o atualizar.sh não faz
# nada (não sobe banco vazio nem liga o worker antes da reconciliação), o backup diário não roda e o vigia alerta. Só o
# "erp backup proteger" tira. Antes, espera uma atualização automática em andamento terminar (trava estado/trava).
set -euo pipefail
. "$(dirname "$0")/comum.sh"
export ERP_BACKUP_ARQUIVAR=off
# Horários na tela, na reconciliação e o --ate: sempre o horário da loja.
ERP_FUSO="${ERP_FUSO:-America/Sao_Paulo}"
[[ "$ERP_FUSO" =~ ^[A-Za-z_]+(/[A-Za-z_]+)*$ ]] || { echo "ERP_FUSO inválido: $ERP_FUSO"; exit 2; }
export TZ="$ERP_FUSO"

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
if [ "$modo" = ate ] && ! [[ "$ate" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}\ [0-9]{2}:[0-9]{2}$ ]]; then
  echo "horário no formato errado: \"$ate\". Use AAAA-MM-DD HH:MM, horário da loja (ex.: --ate \"2026-12-09 14:29\")."
  exit 2
fi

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
# As senhas dos papéis que o compose exige (":?"): sem uma delas, nada do compose sobe (nem o banco). Quem as cria é o
# preparo (servidor novo) ou o atualizador (servidor antigo); o kit só traz as chaves (dos segredos, do Clube, da entrega)
# e o par do Web Push (infra/backup/kit.sh).
for v in ERP_SENHA_LOJA ERP_SENHA_TOTEM; do
  grep -qE "^$v=.+" "$ERP_SEGREDOS" ||
    falha "falta $v em $ERP_SEGREDOS (senha do papel da loja ou do totem, gerada no próprio servidor). Rode o preparo (preparar-servidor.sh) ou 'erp atualizar', que criam as que faltam, e restaure de novo."
done
[ -n "$ERP_VERSAO" ] || falha "não sei a versão do sistema (ERP_VERSAO ou $ERP_RAIZ/estado/atual)."
docker image inspect "erp-app:$ERP_VERSAO" >/dev/null 2>&1 || falha "falta a imagem do sistema erp-app:$ERP_VERSAO (no servidor novo: rode o preparo antes)."
# Servidor novo: a imagem do banco com o pgBackRest ainda não existe (o preparo sobe o postgres:16 puro).
if ! docker image inspect erp-banco:16 >/dev/null 2>&1; then
  montar_banco ||
    falha "não consegui montar a imagem do banco com o pgBackRest (internet do servidor?)."
fi
STANZA="$(grep -E '^PGBACKREST_STANZA=' "$ERP_BACKUP_ENV" | cut -d= -f2)"
STANZA="${STANZA:-erp}"
VOLUME="${ERP_PROJETO}_banco-dados"
inicio_total=$(agora_s)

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
  if [ "$codigo" != 0 ] && [ -f "$PENDENTE" ]; then
    echo "    A trava de restauração continua ($PENDENTE): a atualização automática não sobe um banco vazio. Corrija e"
    echo "    rode a restauração de novo (ou, se o banco antigo foi guardado, peça ao suporte para voltá-lo)."
  fi
}
trap ao_sair EXIT

# ---------- 1. ler o destino ----------
comecar ler_destino "Lendo o destino do backup"
erros="$(mktemp)"
info="$(pgbr_avulso info --output=json 2>"$erros")" || {
  tail -5 "$erros"
  rm -f "$erros"
  falha "não consegui ler o destino do backup. Causas comuns: destino fora do ar, credenciais do destino erradas, ou a chave de criptografia (PGBACKREST_REPO1_CIPHER_PASS) não é a deste backup."
}
rm -f "$erros"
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
  alvo_s="$(date -d "$ate" +%s 2>/dev/null)" && [ "$(date -d "@$alvo_s" '+%Y-%m-%d %H:%M')" = "$ate" ] ||
    falha "não existe o horário \"$ate\" (confira dia, mês e hora)."
  alvo="$(date -d "@$alvo_s" '+%Y-%m-%d %H:%M:%S%z')"
  [ "$alvo_s" -lt "$(agora_s)" ] || falha "o horário pedido ainda não chegou. Para ir até o último dado, use --ultimo."
  escolhido="$(jq -c --argjson t "$alvo_s" '[.[0].backup[] | select(.error | not) | select(.timestamp.stop < $t)] | last // empty' <<<"$info")"
  [ -n "$escolhido" ] || falha "não há backup terminado antes de $alvo. O mais antigo guardado terminou em $(jq -r '.[0].backup[0].timestamp.stop | strflocaltime("%d/%m/%Y %H:%M")' <<<"$info")."
  echo "    ponto pedido: $alvo"
else
  escolhido="$(jq -c '[.[0].backup[] | select(.error | not)] | last // empty' <<<"$info")"
  [ -n "$escolhido" ] || falha "o destino não tem nenhum backup completo."
fi
# Confirma o ponto por extenso, com quanto tempo faz (num dia ruim é fácil trocar dia ou mês).
DIAS_DA_SEMANA=(domingo segunda-feira terça-feira quarta-feira quinta-feira sexta-feira sábado)
MESES=(janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro)
ha_quanto() {
  local s=$1
  if [ "$s" -ge 86400 ]; then echo "$((s / 86400)) dia(s) e $(((s % 86400) / 3600)) h"; else duracao "$s"; fi
}
if [ "$modo" = ate ]; then
  read -r dsem dia mes ano hora <<<"$(date -d "@$alvo_s" '+%w %-d %-m %Y %H:%M')"
  ponto_extenso="${DIAS_DA_SEMANA[$dsem]}, $dia de ${MESES[$((mes - 1))]} de $ano, às $hora (horário da loja), há $(ha_quanto $(($(agora_s) - alvo_s)))"
else
  ponto_extenso="o último dado que chegou ao destino"
fi
echo "    restaurar até: $ponto_extenso"
perguntar "Restaurar o banco até $ponto_extenso?"
ROTULO="$(jq -r .label <<<"$escolhido")"
INICIO_WAL="$(jq -r .archive.start <<<"$escolhido")"
echo "    usando o backup $ROTULO (terminou em $(jq -r '.timestamp.stop | strflocaltime("%d/%m/%Y %H:%M:%S")' <<<"$escolhido"))"
terminar

# ---------- 3. conferir o registro contínuo (WAL) no destino ----------
comecar conferir_wal "Conferindo se o registro contínuo (WAL) está inteiro no destino"
r="$(pgbr_avulso repo-ls --recurse "archive/$STANZA/$ARQ_ID" | conferir_registro "$INICIO_WAL")"
if [ "${r%% *}" = buraco ]; then
  nome_buraco="${r#buraco }"
  if [ "$modo" = ultimo ] && [ "$lacuna" = 0 ]; then
    falha "falta o pedaço $nome_buraco do registro no destino. A restauração pararia ali, em silêncio, e tudo o que veio depois ficaria de fora. Para restaurar mesmo assim até antes do buraco (perdendo o resto), repita com --aceitar-lacuna."
  fi
  echo "    ATENÇÃO: falta o pedaço $nome_buraco do registro. Se o ponto pedido for depois dele, a restauração vai parar com erro (o PostgreSQL recusa chegar a um ponto que não alcança)."
else
  echo "    registro inteiro: ${r#ok } pedaço(s) desde o backup, sem buraco (seguindo a linha do tempo)"
fi
terminar

# ---------- 4. preparar o lugar ----------
comecar preparar "Preparando o lugar do banco ($VOLUME)"
mkdir -p "$ERP_RAIZ/estado"
exec 9>"$ERP_RAIZ/estado/trava"
if ! flock -n 9; then
  echo "    esperando a atualização automática em andamento terminar (até 1 h)..."
  flock -w 3600 9 || falha "uma atualização automática está rodando há mais de 1 h; veja erp registros."
fi
banco_de_pe=0 volume_com_banco=0
[ -n "$(compose ps -q banco 2>/dev/null)" ] && banco_de_pe=1
docker volume inspect "$VOLUME" >/dev/null 2>&1 &&
  [ -n "$(docker run --rm -v "$VOLUME":/d --entrypoint sh erp-banco:16 -c 'ls -A /d | head -1')" ] && volume_com_banco=1
if [ "$substituir" = 0 ] && [ "$banco_de_pe$volume_com_banco" != 00 ]; then
  falha "este servidor ($ERP_PROJETO) já tem um banco. Para restaurar no lugar dele (guardando uma cópia), repita com --substituir."
fi
[ "$banco_de_pe" = 1 ] && perguntar "Vou PARAR o sistema inteiro ($ERP_PROJETO) e guardar uma cópia do banco atual antes de restaurar."
# A partir daqui o banco muda: a trava fica até o "erp backup proteger", dando certo ou não (o volume pode ficar vazio e
# nada pode subir sozinho).
# "terminou" vira true só no fim das conferências: o proteger recusa uma restauração que parou no meio (volume vazio).
jq -nc --arg desde "$(date '+%d/%m/%Y %H:%M')" --arg detalhe "$( [ "$modo" = ate ] && echo "até $ate" || echo "até o último dado salvo"), backup $ROTULO" \
  '{desde: $desde, detalhe: $detalhe, terminou: false}' >"$PENDENTE"
[ "$banco_de_pe" = 1 ] && compose stop
if [ "$volume_com_banco" = 1 ]; then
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
# No horário da loja (o PostgreSQL escreve em UTC).
[ -n "$chegou" ] && chegou="$(date -d "${chegou}00" '+%d/%m/%Y %H:%M:%S') (horário da loja)"
echo "    banco restaurado de pé. Última transação recuperada: ${chegou:-(nenhuma depois do backup)}"
[ -n "$TEMPOS" ] && echo "ultima_transacao ${chegou:-}" >> "$TEMPOS"
terminar

# ---------- 7. migrações e papéis ----------
comecar migracoes "Conferindo migrações e papéis do banco com a versão do sistema"
# Servidor novo: o banco restaurado guarda a senha do superusuário do servidor ANTIGO. Acerta para a deste servidor (por
# dentro do contêiner, sem senha; a senha vai pela entrada, nunca na linha de comando). Assim o kit só precisa das chaves
# do aplicativo (infra/backup/kit.sh), não das senhas do banco.
senha_postgres="$(grep -E '^ERP_SENHA_POSTGRES=' "$ERP_SEGREDOS" | cut -d= -f2-)"
[[ "$senha_postgres" =~ ^[A-Za-z0-9]+$ ]] || falha "ERP_SENHA_POSTGRES ausente ou com caractere estranho em $ERP_SEGREDOS."
echo "ALTER ROLE postgres PASSWORD '$senha_postgres';" | compose exec -T banco psql -U postgres -d postgres -q -v ON_ERROR_STOP=1 >/dev/null ||
  falha "não consegui acertar a senha do superusuário no banco restaurado."
# O batimento que veio no backup é do worker do servidor ORIGINAL (gravado até 15 s antes do ponto): com ele, a saúde e o
# vigia diriam "worker ok" por até 2 min sem worker nenhum aqui (visto no CI do PR 291). Sai antes de qualquer coisa
# ligar: "sem sinal" até o worker DESTE servidor bater (só depois do proteger). É estado técnico, não histórico (0066).
sql_banco "DELETE FROM processo_batimento" >/dev/null || falha "não consegui limpar o batimento herdado do servidor original."
compose run --rm -T migrar >/dev/null || falha "as migrações não rodaram no banco restaurado."
arquivos=$(find "$ERP_CODIGO/packages/banco/migracoes" -name '*.up.sql' | wc -l)
aplicadas=$(sql_banco "SELECT count(*) FROM migracao_aplicada")
[ "$arquivos" = "$aplicadas" ] || falha "migrações fora de ordem: $aplicadas aplicadas no banco, $arquivos na versão do sistema."
echo "    migrações em dia: $aplicadas"
restaurando=0
jq -c '.terminou = true' "$PENDENTE" >"$PENDENTE.novo" && mv -f "$PENDENTE.novo" "$PENDENTE"
terminar

# ---------- 8. reconciliação ----------
comecar reconciliar "O que conferir ANTES de ligar o worker (reconciliação)"
sql_banco "
  SELECT '    último pedido aberto: ' || coalesce(to_char(max(aberto_em) AT TIME ZONE '$ERP_FUSO', 'DD/MM HH24:MI:SS'), 'nenhum') FROM pedido
  UNION ALL SELECT '    último envio à cozinha: ' || coalesce(to_char(max(enviada_em) AT TIME ZONE '$ERP_FUSO', 'DD/MM HH24:MI:SS'), 'nenhum') FROM pedido_rodada
  UNION ALL SELECT '    último pagamento: ' || coalesce(to_char(max(em) AT TIME ZONE '$ERP_FUSO', 'DD/MM HH24:MI:SS'), 'nenhum') FROM pedido_pagamento
  UNION ALL SELECT '    último movimento de estoque: ' || coalesce(to_char(max(criado_em) AT TIME ZONE '$ERP_FUSO', 'DD/MM HH24:MI:SS'), 'nenhum') FROM estoque_movimento
  UNION ALL SELECT '    tickets que o worker vai oferecer de novo às telas da cozinha: ' || count(*) FROM outbox_evento e
    WHERE e.tipo = 'producao.ticket_criado' AND e.criado_em > now() - interval '12 hours'
      AND NOT EXISTS (SELECT 1 FROM outbox_tratado t WHERE t.consumidor = 'producao' AND t.evento_id = e.id)
  UNION ALL SELECT '    cobranças Pix aguardando (o worker consulta o banco e marca as pagas): ' || count(*) FROM pix_cobranca WHERE estado = 'aguardando'
  UNION ALL SELECT '    caixas abertos: ' || count(*) FROM caixa_sessao WHERE fechada_em IS NULL
  UNION ALL SELECT '    notas fiscais pendentes (o worker enviaria ao ligar): ' || count(*) FROM fiscal_documento_situacao WHERE situacao = 'pendente'
  UNION ALL SELECT '    notas fiscais sem resposta do emissor (enviando ou em contingência): ' || count(*) FROM fiscal_documento_situacao WHERE situacao IN ('enviando', 'contingencia')
  UNION ALL SELECT '    cancelamentos de nota pedidos e sem resposta: ' || count(*) FROM fiscal_documento_situacao WHERE situacao = 'cancelamento_pedido'
  UNION ALL SELECT '    último número de nota (numeração do sistema), série ' || serie || ': ' || max(numero) FROM fiscal_documento WHERE numero IS NOT NULL GROUP BY serie"
cat <<'FIM'
    Tudo que aconteceu DEPOIS da última transação recuperada não está neste banco.
    ANTES de ligar (agora, com o sistema parado):
    - NOTAS FISCAIS: no portal do emissor, conferir as notas emitidas DEPOIS da última transação recuperada e a
      situação das pendentes e sem resposta acima, e o último número de cada série (o emissor pode já ter usado
      números que este banco não conhece). Só depois o "erp backup proteger" (que liga o worker, que envia as notas);
    - tickets acima: avisar a cozinha que podem reaparecer nas telas (não baixam estoque de novo);
    - juntar as comandas de papel, os comprovantes da maquininha e o extrato do Pix do período perdido.
    DEPOIS de ligar (erp backup proteger):
    - pedidos feitos depois: relançar pela comanda (a baixa de estoque acontece de novo, uma vez, ao enviar);
    - Pix e cartão recebidos depois: lançar no caixa conferindo com o extrato e a maquininha;
    - notas fiscais emitidas depois (quando a E20 estiver no ar): conferir no portal do provedor fiscal.
FIM
terminar

# ---------- 9. ligar ----------
if [ "$ligar" = 1 ]; then
  comecar ligar "Ligando os aplicativos (sem o worker)"
  perguntar "ATENÇÃO: NÃO LANCE PEDIDOS antes do 'erp backup proteger': a cozinha não recebe pedidos até lá (o worker continua parado; nenhuma nota fiscal, ticket ou consulta de Pix sai). E o envio contínuo do registro está DESLIGADO: o que for feito agora só fica protegido pelo backup completo que o proteger faz."
  servicos="${ERP_RESTAURAR_SERVICOS:-gestao loja site totem caddy}"
  # shellcheck disable=SC2086
  compose up -d --no-deps $servicos
  # Confere a gestão DENTRO do contêiner, sem o Caddy, de propósito: num servidor novo (situação A do LEIA-ME) o domínio
  # ainda aponta para o antigo até o passo 9, e o Caddy só consegue o certificado depois disso; esperar o HTTPS aqui
  # pararia a restauração sem defeito nenhum. Quem testa pelo HTTPS (o ensaio) espera o Caddy por conta própria.
  ok=0
  for _ in $(seq 1 90); do
    if compose exec -T gestao node -e 'fetch("http://127.0.0.1:3000/api/saude").then(r => r.json()).then(j => process.exit(j.ok ? 0 : 1)).catch(() => process.exit(1))' 2>/dev/null; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || falha "a gestão não respondeu à saúde depois de ligar."
  echo "    gestão respondendo com o banco restaurado (conferido dentro do servidor; o endereço HTTPS pode levar mais alguns"
  echo "    segundos para o certificado e, num servidor novo, só funciona depois de apontar o domínio para ele)"
  # O totem (decisão 0066), também por dentro: a página da tela responde.
  if [[ " $servicos " == *" totem "* ]]; then
    ok=0
    for _ in $(seq 1 90); do
      if compose exec -T totem node -e 'fetch("http://127.0.0.1:3003/").then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))' 2>/dev/null; then ok=1; break; fi
      sleep 2
    done
    [ "$ok" = 1 ] || falha "o totem não respondeu depois de ligar."
    echo "    totem respondendo (conferido dentro do servidor)"
  fi
  terminar
fi

total=$(($(agora_s) - inicio_total))
[ -n "$TEMPOS" ] && echo "total $total" >> "$TEMPOS"
echo
echo "RESTAURAÇÃO TERMINADA em $(duracao "$total")."
if [ "$ligar" = 1 ]; then
  echo "O sistema está no ar com o banco restaurado, SEM mandar registro ao destino e SEM o worker."
  echo "NÃO LANCE PEDIDOS antes do 'erp backup proteger': a cozinha não recebe pedidos até lá."
else
  echo "Só o banco está de pé (o worker não reenviou nada)."
fi
echo "Depois de conferir e reconciliar: erp backup proteger (liga tudo, volta a mandar o registro ao destino e faz um backup completo novo)."
