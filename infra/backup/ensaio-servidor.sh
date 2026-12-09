#!/usr/bin/env bash
# Ensaio do CICLO NO SERVIDOR (E22, decisão 0049; pedidos do revisor B1, B2 e ajuste 9). Tudo fictício, sem servidor:
#   1. Servidor como a homologação de hoje, SEM backup. Liga com o infra/backup/ligar.sh (respostas pela entrada).
#   2. Verificação semanal com o destino bom.
#   3. Erro "por engano" depois de um minuto escolhido: restaura NO LUGAR (--substituir) até esse minuto, esperando uma
#      atualização automática em andamento terminar. Confere: banco antigo guardado, trava pendente, worker parado,
#      atualizar.sh e backup diário não fazem nada, vigia alerta "restauração pendente".
#   4. erp backup proteger: envio ligado, histórico da linha do tempo nova no destino, backup completo novo, timers
#      instalados e ligados, trava fora, vigia "voltou ao normal".
#   5. Verificação semanal com um pedaço do registro (da linha nova) apagado: falha e chega aos sócios.
# Uso: bash infra/backup/ensaio-servidor.sh   (precisa de root; na sessão: ERP_CA_EXTRA=... ERP_ENSAIO_ESPELHO=...)
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/backup/ensaio/comum-ensaio.sh
P=e22-servidor
export ERP_VIGIA_CONFIRMAR_S=2

titulo "Preparando: servidor SEM backup (como a homologação antes do ligar)"
preparar_ensaio
RAIZ="$TEMP/raiz-$P"
mkdir -p "$RAIZ/segredos/backup" "$RAIZ/estado" "$TEMP/systemd"
cp "$ERP_SEGREDOS" "$RAIZ/segredos/erp.env"
cp "$TEMP/s3/s3.crt" "$RAIZ/segredos/backup/s3.crt" && chmod 644 "$RAIZ/segredos/backup/s3.crt"
echo "$VERSAO" >"$RAIZ/estado/atual"
export ERP_SEGREDOS="$RAIZ/segredos/erp.env" ERP_BACKUP_ENV="$RAIZ/segredos/backup.env" ERP_BACKUP_ARQUIVOS="$RAIZ/segredos/backup"
# systemd de mentira: anota o que seria pedido (a sessão não tem systemd).
cat >"$TEMP/systemctl" <<FIM
#!/usr/bin/env bash
echo "\$*" >>"$TEMP/systemctl.log"
FIM
chmod +x "$TEMP/systemctl"
export ERP_SYSTEMD_DIR="$TEMP/systemd" ERP_SYSTEMCTL="$TEMP/systemctl"
subir_original "$P"
[ "$(no "$P" exec -T banco sh -c 'command -v pgbackrest || echo nenhum')" = nenhum ] || falha "o banco já tinha pgBackRest antes do ligar"
[ "$(sql_no "$P" "SHOW archive_mode")" = off ] || falha "o banco já mandava registro antes do ligar"
movimento "$P" pedidos 5 0 >/dev/null
ok "servidor sem backup no ar ($(sql_no "$P" "SELECT count(*) FROM pedido") pedidos fictícios)"

pendentes_wal() { no "$P" exec -T banco sh -c 'find "$PGDATA/pg_wal/archive_status" -name "*.ready" | wc -l'; }
sem_pendentes() { [ "$(pendentes_wal)" = 0 ]; }
virar_wal() { movimento "$P" pedidos 2 0 >/dev/null; sql_no "$P" "SELECT pg_switch_wal()" >/dev/null; }
marca() { sql_no "$P" "SELECT coalesce(max(id), 0) FROM aviso"; }
alertas_desde() { sql_no "$P" "SELECT coalesce(string_agg(DISTINCT tipo || coalesce('/' || (dados->>'codigo'), ''), ','), '') FROM aviso WHERE tipo LIKE 'operacao.%' AND id > $1"; }
vigia() { script_no "$P" vigia.sh >"$TEMP/vigia.log" 2>&1 || true; }
espera_ate() { local fim=$(($(agora_s) + $1)); shift; until "$@"; do [ "$(agora_s)" -lt "$fim" ] || return 1; sleep 2; done; }

titulo "1. Ligar o backup com o ligar.sh"
printf 'PGBACKREST_REPO1_STORAGE_CA_FILE=/segredos-backup/s3.crt\n' >"$TEMP/ligar-extra.env"
printf 's3-teste\nus-east-1\ne22-backup\nchave-ficticia-do-ensaio\n%s\n' "$(openssl rand -hex 20)" |
  ERP_RAIZ="$RAIZ" ERP_CODIGO="$PWD" ERP_PROJETO="$P" ERP_ENSAIO_REDE="$P" ERP_LIGAR_EXTRA_ENV="$TEMP/ligar-extra.env" \
    bash infra/backup/ligar.sh homologacao >"$TEMP/ligar.log" 2>&1 || { tail -30 "$TEMP/ligar.log"; falha "ligar.sh"; }
[ "$(stat -c '%a' "$ERP_BACKUP_ENV")" = 600 ] || falha "backup.env sem permissão 600"
grep -q '^PGBACKREST_REPO1_CIPHER_PASS=.\{40,\}' "$ERP_BACKUP_ENV" || falha "a chave de criptografia não foi gerada"
grep -q '^PGBACKREST_REPO1_PATH=/erp-homologacao$' "$ERP_BACKUP_ENV" || falha "pasta da homologação no destino"
[ "$(sql_no "$P" "SHOW archive_mode")" = on ] || falha "o envio contínuo não ligou"
jq -e '.ok' "$RAIZ/estado/backup-completo.json" >/dev/null || falha "o primeiro backup completo não ficou registrado como ok"
grep -q 'enable --now erp-backup-completo.timer erp-backup-diferencial.timer erp-backup-verificar.timer erp-vigia.timer' "$TEMP/systemctl.log" || falha "o ligar.sh não ligou os timers"
[ -f "$TEMP/systemd/erp-vigia.timer" ] && [ -f "$TEMP/systemd/erp-backup@.service" ] || falha "o ligar.sh não instalou as unidades"
ok "ligar.sh: chave gerada, backup.env 600, banco com pgBackRest e envio ligado, primeiro completo ok, 4 timers ligados"

titulo "2. Verificação semanal com o destino bom"
script_no "$P" backup.sh verificar >"$TEMP/verificar.log" 2>&1 || { tail -20 "$TEMP/verificar.log"; falha "verificação com o destino bom"; }
jq -e '.ok' "$RAIZ/estado/backup-verificar.json" >/dev/null || falha "resultado da verificação"
ok "$(grep -m1 'registro contínuo inteiro' "$TEMP/verificar.log" | sed 's/^\[erp-backup\] //'); $(grep -m1 'verificação ok' "$TEMP/verificar.log" | sed 's/^\[erp-backup\] //')"

titulo "3. Erro por engano depois de um minuto: restaurar no lugar (--substituir)"
movimento "$P" pedidos 5 0 >/dev/null
sleep 2
espera="$(sql_no "$P" "SELECT ceil(extract(epoch FROM date_trunc('minute', clock_timestamp()) + interval '1 minute' - clock_timestamp()))::int + 2")"
sleep "$espera"
PONTO="$(TZ=America/Sao_Paulo date -d "$(sql_no "$P" "SELECT to_char(date_trunc('minute', clock_timestamp()) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI')") UTC" '+%Y-%m-%d %H:%M')"
ANTES="$(sql_no "$P" "SELECT max(id) FROM pedido")"
sleep 2
movimento "$P" pedidos 5 0 >/dev/null # o "erro" depois do ponto
[ "$(sql_no "$P" "SELECT max(id) FROM pedido")" -gt "$ANTES" ] || falha "o erro não entrou"
espera_ate 120 sem_pendentes || falha "o registro não saiu"
sql_no "$P" "SELECT pg_switch_wal()" >/dev/null
espera_ate 120 sem_pendentes || falha "o registro não saiu"
# Sem --substituir, num servidor com banco: para antes de mexer e NÃO deixa trava (a atualização segue normal).
c=0
script_no "$P" restaurar.sh --ate "$PONTO" --sim >"$TEMP/sem-substituir.log" 2>&1 || c=$?
[ "$c" != 0 ] && grep -q 'repita com --substituir' "$TEMP/sem-substituir.log" || { tail -20 "$TEMP/sem-substituir.log"; falha "sem --substituir devia parar"; }
[ ! -f "$RAIZ/estado/restauracao-pendente" ] || falha "a recusa sem --substituir deixou a trava"
[ "$(sql_no "$P" "SELECT max(id) FROM pedido")" -gt "$ANTES" ] || falha "a recusa mexeu no banco"
ok "sem --substituir: parou antes de mexer, sem trava"
# Uma atualização automática "em andamento" (segura a trava estado/trava por 15 s): a restauração tem de esperar.
flock "$RAIZ/estado/trava" sleep 15 &
ATUALIZANDO=$!
sleep 1
script_no "$P" restaurar.sh --ate "$PONTO" --substituir --sim >"$TEMP/restaurar.log" 2>&1 || { tail -40 "$TEMP/restaurar.log"; falha "restaurar --substituir"; }
wait "$ATUALIZANDO" || true
grep -q 'esperando a atualização automática' "$TEMP/restaurar.log" || falha "a restauração não esperou a atualização em andamento"
[ "$(sql_no "$P" "SELECT max(id) FROM pedido")" = "$ANTES" ] || falha "o banco restaurado não está no ponto"
[ "$(sql_no "$P" "SHOW archive_mode")" = off ] || falha "o restaurado manda registro antes do proteger"
[ -n "$(docker volume ls -q --filter "name=^${P}_banco-antes-")" ] || falha "o banco antigo não foi guardado"
[ -f "$RAIZ/estado/restauracao-pendente" ] || falha "sem a trava de restauração pendente"
! no "$P" ps --status running --services | grep -qx worker || falha "o worker ligou antes da reconciliação"
grep -q 'restaurar até: .*, [0-9]* de .* de 20[0-9][0-9], às [0-9][0-9]:[0-9][0-9] (horário da loja), há ' "$TEMP/restaurar.log" || falha "a confirmação não mostra o ponto por extenso"
grep -q 'Última transação recuperada: [0-9][0-9]/[0-9][0-9]/20[0-9][0-9] .* (horário da loja)' "$TEMP/restaurar.log" || falha "última transação fora do horário da loja"
ok "restaurado no lugar até $PONTO (esperou a atualização, guardou o banco antigo, worker parado, trava criada)"
ok "$(grep -m1 'restaurar até:' "$TEMP/restaurar.log" | sed 's/^ *//')"

titulo "Com a trava: atualização automática, backup diário e vigia"
ERP_RAIZ="$RAIZ" bash infra/homologacao/atualizar.sh >"$TEMP/atualizar.log" 2>&1 || { cat "$TEMP/atualizar.log"; falha "atualizar.sh com a trava"; }
grep -q 'restauração pendente' "$TEMP/atualizar.log" || { cat "$TEMP/atualizar.log"; falha "o atualizar.sh não respeitou a trava"; }
! no "$P" ps --status running --services | grep -qx worker || falha "o atualizar.sh ligou o worker"
script_no "$P" backup.sh diferencial >"$TEMP/dif-pendente.log" 2>&1 || falha "backup com a trava devia só sair"
grep -q 'restauração pendente' "$TEMP/dif-pendente.log" || falha "o backup diário rodou com a trava"
HISTORICO_ANTES="$(script_no "$P" backup.sh situacao >/dev/null 2>&1; no "$P" run --rm --no-deps -T -u postgres --entrypoint pgbackrest banco repo-ls --recurse archive/erp | grep -c '00000002.history' || true)"
m=$(marca)
vigia
alertas_desde "$m" | grep -q 'operacao.restauracao' || { cat "$TEMP/vigia.log"; falha "o vigia não alertou a restauração pendente"; }
ok "atualizar.sh e backup diário não fazem nada; o vigia alerta 'restauração pendente' (histórico da linha nova no destino antes do proteger: $HISTORICO_ANTES)"

titulo "Trabalhar com o envio desligado antes do proteger (como depois do --ligar): pedaços que nunca chegam ao destino"
ERP_BACKUP_ARQUIVAR=off no "$P" up -d --no-deps gestao >/dev/null
for _ in 1 2 3; do
  movimento "$P" pedidos 2 0 >/dev/null
  sql_no "$P" "SELECT pg_switch_wal()" >/dev/null
  sql_no "$P" "CHECKPOINT" >/dev/null
done
sql_no "$P" "CHECKPOINT" >/dev/null
ok "3 pedaços do registro escritos e reciclados com o envio desligado (nunca chegaram ao destino)"

titulo "4. erp backup proteger"
: >"$TEMP/systemctl.log"
rm -f "$TEMP"/systemd/*
script_no "$P" backup.sh proteger >"$TEMP/proteger.log" 2>&1 || { tail -30 "$TEMP/proteger.log"; falha "proteger"; }
[ "$(sql_no "$P" "SHOW archive_mode")" = on ] || falha "o proteger não ligou o envio"
[ ! -f "$RAIZ/estado/restauracao-pendente" ] || falha "a trava ficou depois do proteger"
no "$P" ps --status running --services | grep -qx worker || falha "o proteger não ligou o worker"
no "$P" run --rm --no-deps -T -u postgres --entrypoint pgbackrest banco repo-ls --recurse archive/erp | grep -q '00000002.history' || falha "o histórico da linha do tempo nova não chegou ao destino"
grep -q 'enable --now erp-backup-completo.timer erp-backup-diferencial.timer erp-backup-verificar.timer erp-vigia.timer' "$TEMP/systemctl.log" || falha "o proteger não ligou os timers"
[ -f "$TEMP/systemd/erp-vigia.timer" ] || falha "o proteger não instalou as unidades"
jq -e '.ok' "$RAIZ/estado/backup-proteger.json" >/dev/null || falha "resultado do proteger"
# O buraco de antes do completo novo não bloqueia: a verificação passa (só fica o aviso da janela, se houver).
script_no "$P" backup.sh verificar >"$TEMP/verificar-depois.log" 2>&1 || { tail -20 "$TEMP/verificar-depois.log"; falha "verificação depois do proteger (o buraco de antes do completo não pode reprovar)"; }
# O tempo com o envio desligado é um buraco ANTES do completo novo: aviso da janela em horário da loja, chave = o buraco.
H="$RAIZ/estado/backup-historico.json"
jq -e '.ok == false and .aviso == true' "$H" >/dev/null || { cat "$H"; falha "faltou o aviso da janela do backup"; }
jq -r '.mensagem' "$H" | grep -qE '^Não dá para voltar a um minuto entre [0-9]{2}/[0-9]{2}/[0-9]{4} [0-9]{2}:[0-9]{2} e [0-9]{2}/[0-9]{2}/[0-9]{4} [0-9]{2}:[0-9]{2} \(horário da loja\)' ||
  { cat "$H"; falha "o aviso da janela não diz os horários da loja"; }
! jq -r '.mensagem' "$H" | grep -qE '[0-9A-F]{24}' || falha "o aviso da janela mostra nome de pedaço"
jq -r '.chave' "$H" | grep -qE '^[0-9A-F]{24}$' || { cat "$H"; falha "a chave do aviso da janela não é o buraco"; }
! grep -q 'sem a hora do pedaço' "$TEMP/verificar-depois.log" || falha "a hora do pedaço não veio do destino"
ok "depois do proteger, a verificação passa; janela: $(jq -r '.mensagem' "$H") (chave $(jq -r '.chave' "$H"))"
m=$(marca)
vigia
alertas_desde "$m" | grep -q 'operacao.normal/restauracao' || { cat "$TEMP/vigia.log"; falha "sem o 'voltou ao normal' da restauração"; }
ok "proteger: envio ligado, $(grep -m1 'histórico da linha' "$TEMP/proteger.log" | sed 's/^\[erp-backup\] //' || echo 'histórico já no destino'), completo novo, timers ligados, trava fora, voltou ao normal"

titulo "5. Verificação semanal com um pedaço do registro apagado (linha do tempo nova)"
for _ in 1 2 3 4; do virar_wal; done
espera_ate 120 sem_pendentes || falha "o registro não saiu"
apagado="$(no_destino "
k = sorted(x for x in todos('erp-homologacao/archive/erp/') if x.split('/')[-1][:8] == '00000002' and x.split('/')[-1][8:24].isalnum())
x = k[len(k) // 2]
c.delete_object(Bucket=B, Key=x)
print(x.split('/')[-1][:24])")"
c=0
script_no "$P" backup.sh verificar >"$TEMP/verificar-ruim.log" 2>&1 || c=$?
[ "$c" != 0 ] && grep -q "falta o pedaço $apagado" "$TEMP/verificar-ruim.log" || { tail -20 "$TEMP/verificar-ruim.log"; falha "a verificação não achou o pedaço $apagado"; }
m=$(marca)
vigia
sql_no "$P" "SELECT texto FROM aviso WHERE tipo = 'operacao.backup' AND id > $m" | grep -q "falta o pedaço $apagado" || { cat "$TEMP/vigia.log"; falha "o buraco não chegou aos sócios"; }
ok "verificação com o pedaço $apagado apagado: falhou e o alerta chegou aos sócios"

echo
echo "ENSAIO DO SERVIDOR: tudo certo."
