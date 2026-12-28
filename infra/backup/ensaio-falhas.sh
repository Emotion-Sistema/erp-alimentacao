#!/usr/bin/env bash
# Ensaio dos CAMINHOS DE FALHA do backup e do vigia (E22, decisão 0049). Tudo fictício, sem servidor nenhum.
# Vigia (alerta para os sócios e o administrador na gestão, sem repetir, e "voltou ao normal"):
#   worker parado; backup atrasado (relógio simulado 27 h à frente; os limites não mudam); disco cheio (um disco de
#   4 MB em memória, cheio de verdade); destino fora do ar (registro contínuo parado); banco fora.
# Restauração (tem de PARAR com mensagem clara, sem deixar banco pela metade de pé):
#   destino fora do ar; chave de criptografia errada; backup corrompido no destino; pedaço do registro (WAL) faltando.
# Uso: bash infra/backup/ensaio-falhas.sh   (precisa de root ou sudo para montar o disco em memória; na sessão:
#      ERP_CA_EXTRA=/root/.ccr/ca-bundle.crt ERP_ENSAIO_ESPELHO=mirror.gcr.io/library/)
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/backup/ensaio/comum-ensaio.sh
P=e22-falhas
SUDO=""
[ "$(id -u)" = 0 ] || SUDO=sudo

marca() { sql_no "$P" "SELECT coalesce(max(id), 0) FROM aviso"; }
alertas_desde() { sql_no "$P" "SELECT coalesce(string_agg(DISTINCT tipo || coalesce('/' || (dados->>'codigo'), ''), ','), '') FROM aviso WHERE tipo LIKE 'operacao.%' AND id > $1"; }
# vigia [VAR=valor...]: roda o vigia do servidor; deixa a saída em $TEMP/vigia.log e o código em VIGIA_CODIGO.
export ERP_VIGIA_CONFIRMAR_S=2
vigia() {
  VIGIA_CODIGO=0
  env "$@" ERP_PROJETO="$P" ERP_ENSAIO_REDE="$P" ERP_RAIZ="$TEMP/raiz-$P" bash infra/backup/vigia.sh >"$TEMP/vigia.log" 2>&1 || VIGIA_CODIGO=$?
}
problemas() { grep -oE '\{"processo":"vigia".*\}' "$TEMP/vigia.log" | tail -1 | jq -r '[.problemas[].codigo] | join(",")'; }
espera_ate() { # espera_ate <segundos> <comando...>
  local fim=$(($(agora_s) + $1))
  shift
  until "$@"; do
    [ "$(agora_s)" -lt "$fim" ] || return 1
    sleep 2
  done
}
pendentes_wal() { no "$P" exec -T banco sh -c 'find "$PGDATA/pg_wal/archive_status" -name "*.ready" | wc -l'; }
sem_pendentes() { [ "$(pendentes_wal)" = 0 ]; }
envio_falhou() { [ "$(sql_no "$P" "SELECT failed_count FROM pg_stat_archiver")" -gt 0 ]; }
batida_nova() { [ "$(sql_no "$P" "SELECT coalesce(extract(epoch FROM clock_timestamp() - batida_em) < 10, false) FROM processo_batimento WHERE processo = 'worker'")" = t ]; }
virar_wal() { # escreve e fecha um pedaço do registro (sem escrita, o PostgreSQL não fecha pedaço novo)
  movimento "$P" pedidos 2 0 >/dev/null
  sql_no "$P" "SELECT pg_switch_wal()" >/dev/null
}

# restauracao_deve_falhar <projeto> <texto esperado na saída> <opções do restaurar.sh...>
restauracao_deve_falhar() {
  local p="$1" esperado="$2" c=0
  shift 2
  novo_servidor "$p"
  script_no "$p" restaurar.sh "$@" --sim >"$TEMP/restaurar-$p.log" 2>&1 || c=$?
  [ "$c" != 0 ] || { tail -30 "$TEMP/restaurar-$p.log"; falha "a restauração em $p devia ter parado"; }
  grep -q "$esperado" "$TEMP/restaurar-$p.log" || { tail -30 "$TEMP/restaurar-$p.log"; falha "faltou a mensagem clara: $esperado"; }
  [ -z "$(no "$p" ps -q --status running banco 2>/dev/null)" ] || falha "ficou um banco de pé em $p depois da falha"
  if docker volume inspect "${p}_banco-dados" >/dev/null 2>&1; then
    [ -z "$(docker run --rm -v "${p}_banco-dados":/d --entrypoint sh erp-banco:16 -c 'ls -A /d | head -1')" ] || falha "o volume de $p ficou com um banco pela metade"
  fi
  ok "$(grep -m1 'RESTAURAÇÃO PAROU' "$TEMP/restaurar-$p.log" | cut -c1-220)"
}

titulo "Preparando: servidor com backup contínuo, movimento e um backup completo"
preparar_ensaio
subir_original "$P"
movimento "$P" pedidos 5 0 >/dev/null
script_no "$P" backup.sh completo >"$TEMP/backup.log" 2>&1 || { tail -20 "$TEMP/backup.log"; falha "backup completo"; }
espera_ate 60 batida_nova || falha "o worker não deu sinal"
vigia
[ -z "$(problemas | sed 's/disco//; s/^,//; s/,$//')" ] || { cat "$TEMP/vigia.log"; falha "o vigia alarmou sem problema"; }
ok "pronto; vigia sem alarme (fora o disco desta máquina, se estiver cheio de verdade)"

titulo "Vigia: worker parado"
m=$(marca)
no "$P" stop worker >/dev/null
vigia
[ "$VIGIA_CODIGO" = 1 ] && problemas | grep -q worker || { cat "$TEMP/vigia.log"; falha "o vigia não viu o worker parado"; }
alertas_desde "$m" | grep -q 'operacao.worker' || falha "sem alerta do worker na gestão"
n1=$(sql_no "$P" "SELECT count(*) FROM aviso WHERE tipo = 'operacao.worker'")
vigia
[ "$(sql_no "$P" "SELECT count(*) FROM aviso WHERE tipo = 'operacao.worker'")" = "$n1" ] || falha "o alerta do worker repetiu em 5 min"
ok "worker parado: alerta urgente para sócios e administrador, uma vez só"
m=$(marca)
no "$P" start worker >/dev/null
espera_ate 60 batida_nova || falha "o worker não voltou a bater"
vigia
alertas_desde "$m" | grep -q 'operacao.normal/worker' || { cat "$TEMP/vigia.log"; falha "sem o 'voltou ao normal' do worker"; }
ok "worker de volta: aviso de voltou ao normal"

titulo "Vigia: backup atrasado (relógio simulado 27 h à frente)"
m=$(marca)
vigia ERP_VIGIA_AGORA="$(date -d '+27 hours' -Iseconds)"
problemas | grep -q backup || { cat "$TEMP/vigia.log"; falha "o vigia não viu o backup atrasado"; }
grep -q 'último backup terminou há 27 h' "$TEMP/vigia.log" || { cat "$TEMP/vigia.log"; falha "texto do backup atrasado"; }
alertas_desde "$m" | grep -q 'operacao.backup' || falha "sem alerta do backup atrasado"
vigia
alertas_desde "$m" | grep -q 'operacao.normal/backup' || falha "sem o 'voltou ao normal' do backup"
ok "backup atrasado: alerta; com o relógio de verdade, voltou ao normal"

titulo "Vigia: disco cheio (disco de 4 MB em memória, cheio de verdade)"
mkdir -p "$TEMP/disco-cheio"
$SUDO mount -t tmpfs -o size=4m tmpfs "$TEMP/disco-cheio" || falha "não consegui montar o disco em memória (precisa de root ou sudo)"
dd if=/dev/zero of="$TEMP/disco-cheio/enche" bs=1M count=8 >/dev/null 2>&1 || true
m=$(marca)
vigia ERP_VIGIA_PONTOS="$TEMP/disco-cheio"
$SUDO umount "$TEMP/disco-cheio"
grep -oE '\{"processo":"vigia".*\}' "$TEMP/vigia.log" | jq -e '.problemas[] | select(.codigo == "disco" and .prioridade == "urgente" and (.texto | contains("100%")))' >/dev/null ||
  { cat "$TEMP/vigia.log"; falha "o vigia não viu o disco cheio"; }
alertas_desde "$m" | grep -q 'operacao.disco' || falha "sem alerta do disco cheio"
ok "disco cheio: alerta urgente (100% usado)"

titulo "Vigia: envio contínuo desligado com o backup ligado (banco subiu sem a peça do backup)"
ERP_BACKUP_ARQUIVAR=off no "$P" up -d --wait banco >/dev/null
[ "$(sql_no "$P" "SHOW archive_mode")" = off ] || falha "não consegui desligar o envio para o ensaio"
m=$(marca)
vigia
problemas | grep -q wal && grep -q 'DESLIGADO' "$TEMP/vigia.log" || { cat "$TEMP/vigia.log"; falha "o vigia ficou calado com o envio desligado"; }
alertas_desde "$m" | grep -q 'operacao.wal' || falha "sem alerta do envio desligado"
no "$P" up -d --wait banco >/dev/null
[ "$(sql_no "$P" "SHOW archive_mode")" = on ] || falha "o envio não voltou"
espera_ate 60 batida_nova || falha "o worker não voltou a bater depois do banco reiniciar"
m=$(marca)
vigia
alertas_desde "$m" | grep -q 'operacao.normal/wal' || { cat "$TEMP/vigia.log"; falha "sem o 'voltou ao normal' do envio"; }
ok "envio desligado: alerta urgente; religado: voltou ao normal"

titulo "Destino fora do ar: registro parado, backup falha com mensagem clara, vigia alerta"
destino_fora
virar_wal
virar_wal
espera_ate 90 envio_falhou || falha "o envio não falhou com o destino fora"
[ "$(pendentes_wal)" -gt 0 ] || falha "nenhum pedaço do registro esperando com o destino fora"
c=0
script_no "$P" backup.sh diferencial >"$TEMP/backup-fora.log" 2>&1 || c=$?
[ "$c" != 0 ] && grep -q 'FALHOU' "$TEMP/backup-fora.log" || { tail -20 "$TEMP/backup-fora.log"; falha "o backup com o destino fora não falhou com clareza"; }
ok "backup com o destino fora: $(grep -m1 'FALHOU' "$TEMP/backup-fora.log")"
jq -e '.ok == false' "$TEMP/raiz-$P/estado/backup-diferencial.json" >/dev/null || falha "o resultado do backup que falhou não foi gravado para o vigia"
m=$(marca)
vigia ERP_VIGIA_AGORA="$(date -d '+15 minutes' -Iseconds)"
problemas | grep -q wal && problemas | grep -q backup || { cat "$TEMP/vigia.log"; falha "o vigia não viu o destino fora"; }
grep -q 'falhando' "$TEMP/vigia.log" || { cat "$TEMP/vigia.log"; falha "o alerta não diz que o envio está falhando"; }
alertas_desde "$m" | grep -q 'operacao.wal' || falha "sem alerta do registro parado"
ok "vigia com o destino fora: alertas do backup e do registro contínuo ($(pendentes_wal) pedaço(s) esperando)"

titulo "Restauração com o destino fora do ar"
restauracao_deve_falhar e22-falha-destino "não consegui ler o destino do backup" --ultimo

titulo "Destino de volta: o registro esperado sai sozinho e o vigia avisa que voltou ao normal"
destino_volta
espera_ate 180 sem_pendentes || falha "o registro não saiu depois que o destino voltou"
m=$(marca)
vigia
alertas_desde "$m" | grep -q 'operacao.normal/wal' || { cat "$TEMP/vigia.log"; falha "sem o 'voltou ao normal' do registro"; }
ok "destino de volta: nada esperando; voltou ao normal"
script_no "$P" backup.sh diferencial >"$TEMP/backup-volta.log" 2>&1 || { tail -20 "$TEMP/backup-volta.log"; falha "backup diferencial depois que o destino voltou"; }
m=$(marca)
vigia
alertas_desde "$m" | grep -q 'operacao.normal/backup' || { cat "$TEMP/vigia.log"; falha "sem o 'voltou ao normal' do backup depois de um diferencial bom"; }
ok "um diferencial bom depois: o backup também voltou ao normal"

titulo "Restauração com a chave de criptografia errada"
sed 's/^PGBACKREST_REPO1_CIPHER_PASS=.*/PGBACKREST_REPO1_CIPHER_PASS=chave-errada-do-ensaio-0000000000000000/' "$ERP_BACKUP_ENV" >"$TEMP/backup-chave-errada.env"
ERP_BACKUP_ENV="$TEMP/backup-chave-errada.env" restauracao_deve_falhar e22-falha-chave "chave de criptografia" --ultimo

titulo "Backup corrompido no destino"
# Os arquivos pequenos vão agrupados (bundle/N) e os de mais de 2 MiB vão soltos (pg_data/...; compose.yml, decisão 0049,
# "Backup lento"). Estraga UM de cada e exige que a verificação ache os dois. Para ter um arquivo solto com certeza: uma
# tabela fictícia de ~6 MB e um backup completo novo (o estragado sai depois, com a retenção de 2, como antes).
sql_no "$P" "CREATE TABLE ensaio_arquivo_solto AS SELECT g, md5(g::text) AS m FROM generate_series(1, 100000) g" >/dev/null
script_no "$P" backup.sh completo >"$TEMP/backup-solto.log" 2>&1 || { tail -20 "$TEMP/backup-solto.log"; falha "backup completo com o arquivo solto"; }
rotulo="$(script_no "$P" backup.sh situacao | grep -oE '[0-9]{8}-[0-9]{6}F(_[0-9]{8}-[0-9]{6}[DI])?' | tail -1)"
alvos="$(no_destino "
base = 'erp-ensaio/backup/erp/'
k = [x for x in todos(base + '$rotulo/') if not x.endswith('/') and '/backup.manifest' not in x]
tam = {x: c.head_object(Bucket=B, Key=x)['ContentLength'] for x in k}
soltos = sorted((x for x in k if '/pg_data/base/' in x), key=tam.get)
agrupados = sorted((x for x in k if '/bundle/' in x), key=tam.get)
if not soltos or not agrupados: raise SystemExit('faltou arquivo: %d soltos, %d agrupados' % (len(soltos), len(agrupados)))
for x in (soltos[-1], agrupados[-1]):
    d = bytearray(c.get_object(Bucket=B, Key=x)['Body'].read())
    for i in range(len(d) // 3, len(d) // 3 + 64): d[i] ^= 0xFF
    c.put_object(Bucket=B, Key=x, Body=bytes(d))
    print(x[len(base):])")" || falha "não consegui estragar um arquivo solto e um agrupado no destino"
[ "$(wc -l <<<"$alvos")" = 2 ] || falha "esperava estragar 2 arquivos (um solto, um agrupado): $alvos"
ok "estraguei 64 bytes de cada: $(tr '\n' ' ' <<<"$alvos")"
c=0
script_no "$P" backup.sh verificar >"$TEMP/verificar.log" 2>&1 || c=$?
[ "$c" != 0 ] && grep -q 'FALHOU' "$TEMP/verificar.log" || { tail -20 "$TEMP/verificar.log"; falha "a verificação semanal não achou o backup corrompido"; }
# O resultado do pgbackrest verify vai para o registro (backup.sh): cada arquivo estragado aparece pelo nome.
while read -r a; do
  grep -qF "$a" "$TEMP/verificar.log" || { tail -30 "$TEMP/verificar.log"; falha "a verificação não acusou o arquivo estragado $a"; }
done <<<"$alvos"
ok "a verificação semanal acha os dois (solto e agrupado): $(grep -m1 'FALHOU' "$TEMP/verificar.log")"
m=$(marca)
vigia
sql_no "$P" "SELECT texto FROM aviso WHERE tipo = 'operacao.backup' AND id > $m" | grep -q 'verificação semanal do backup' ||
  { cat "$TEMP/vigia.log"; falha "a verificação que achou arquivo estragado não chegou aos sócios"; }
ok "e o alerta chega aos sócios na gestão"
restauracao_deve_falhar e22-falha-corrompido "não conseguiu restaurar" --ultimo
# Depois de uma restauração que parou no meio (volume vazio), o proteger tem de recusar: senão subiria um banco vazio.
[ -f "$TEMP/raiz-e22-falha-corrompido/estado/restauracao-pendente" ] || falha "a restauração que parou não deixou a trava"
c=0
script_no e22-falha-corrompido backup.sh proteger >"$TEMP/proteger-recusa.log" 2>&1 || c=$?
[ "$c" != 0 ] && grep -q 'não terminou bem' "$TEMP/proteger-recusa.log" || { tail -20 "$TEMP/proteger-recusa.log"; falha "o proteger não recusou a restauração que parou"; }
[ -z "$(no e22-falha-corrompido ps -q --status running banco 2>/dev/null)" ] || falha "o proteger subiu um banco depois de uma restauração que parou"
[ -f "$TEMP/raiz-e22-falha-corrompido/estado/restauracao-pendente" ] || falha "o proteger recusado tirou a trava"
ok "proteger depois de uma restauração que parou: recusa, nada sobe, a trava continua"

titulo "Pedaço do registro (WAL) faltando"
# Dois completos novos: com retenção de 2, o backup estragado sai do destino (a verificação volta a passar nos arquivos).
for _ in 1 2; do script_no "$P" backup.sh completo >"$TEMP/backup2.log" 2>&1 || { tail -20 "$TEMP/backup2.log"; falha "backup completo novo"; }; done
script_no "$P" backup.sh verificar >"$TEMP/verificar-bom.log" 2>&1 || { tail -20 "$TEMP/verificar-bom.log"; falha "a verificação devia passar depois que o backup estragado saiu"; }
ok "verificação com o destino bom: $(grep -m1 'verificação ok' "$TEMP/verificar-bom.log")"
for _ in 1 2 3 4; do virar_wal; done
espera_ate 120 sem_pendentes || falha "o registro não chegou ao destino"
# O --ate aceita só AAAA-MM-DD HH:MM: espera o próximo minuto cheio (depois de todo o registro escrito).
sleep $((62 - $(date +%-S)))
DEPOIS_DO_BURACO="$(TZ=America/Sao_Paulo date '+%Y-%m-%d %H:%M')"
inicio_wal="$(script_no "$P" backup.sh situacao | grep -A3 -E '[0-9]{8}-[0-9]{6}F' | grep -oE 'wal start/stop: [0-9A-F]{24}' | tail -1 | awk '{print $3}')"
apagado="$(no_destino "
k = sorted(x for x in todos('erp-ensaio/archive/erp/') if '/0000' in x and x.split('/')[-1][:24] > '$inicio_wal' and '.backup' not in x and '.history' not in x)
x = k[len(k) // 2]
c.delete_object(Bucket=B, Key=x)
print(x.split('/')[-1][:24], len(k))")"
ok "apaguei do destino o pedaço $apagado (do total depois do backup)"
c=0
script_no "$P" backup.sh verificar >"$TEMP/verificar-buraco.log" 2>&1 || c=$?
[ "$c" != 0 ] && grep -q 'falta o pedaço' "$TEMP/verificar-buraco.log" || { tail -20 "$TEMP/verificar-buraco.log"; falha "a verificação não achou o pedaço apagado (o pgbackrest verify sozinho não acha)"; }
m=$(marca)
vigia
sql_no "$P" "SELECT texto FROM aviso WHERE tipo = 'operacao.backup' AND id > $m" | grep -q 'falta o pedaço' ||
  { cat "$TEMP/vigia.log"; falha "o buraco no registro não chegou aos sócios"; }
ok "verificação acha o pedaço apagado e o alerta chega aos sócios: $(grep -m1 'FALHOU' "$TEMP/verificar-buraco.log" | cut -c1-120)"
restauracao_deve_falhar e22-falha-wal "falta o pedaço" --ultimo
restauracao_deve_falhar e22-falha-wal-ate "não chega até o ponto pedido" --ate "$DEPOIS_DO_BURACO"
novo_servidor e22-falha-lacuna
script_no e22-falha-lacuna restaurar.sh --ultimo --aceitar-lacuna --sim >"$TEMP/lacuna.log" 2>&1 || { tail -30 "$TEMP/lacuna.log"; falha "restaurar até antes do buraco, com --aceitar-lacuna"; }
[ "$(sql_no e22-falha-lacuna "SELECT count(*) FROM pedido")" -lt "$(sql_no "$P" "SELECT count(*) FROM pedido")" ] || falha "com a lacuna aceita devia faltar pedido"
ok "com --aceitar-lacuna (decisão consciente), restaura até antes do buraco e avisa: $(grep -m1 'Última transação recuperada' "$TEMP/lacuna.log" | sed 's/^ *//')"

titulo "Vigia: banco fora"
no "$P" stop banco >/dev/null
vigia
[ "$VIGIA_CODIGO" = 2 ] && grep -q 'o banco não respondeu' "$TEMP/vigia.log" || { cat "$TEMP/vigia.log"; falha "o vigia não disse que o banco está fora"; }
[ -s "$TEMP/raiz-$P/estado/vigia" ] || falha "o vigia não deixou o registro no servidor"
ok "banco fora: o vigia sai com código 2, escreve no registro do servidor e no estado (não há onde alertar na gestão)"

echo
echo "ENSAIO DAS FALHAS: tudo certo."
