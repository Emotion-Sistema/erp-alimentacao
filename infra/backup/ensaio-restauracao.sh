#!/usr/bin/env bash
# Ensaio de restauração CRONOMETRADO (E22, decisão 0049; skill ensaio-restauracao). Roda numa máquina qualquer com
# Docker (sessão do Claude e CI), sem tocar em servidor nenhum. Tudo fictício.
#   1. "Servidor original": banco com backup contínuo (pgBackRest), semente fictícia, worker e gestão.
#   2. Movimento de verdade (pedidos, baixa de estoque pela ficha, outbox, foto), backup completo, mais movimento.
#   3. Marca um PONTO no tempo e guarda a "impressão digital" do banco nele (contagens, dinheiro, estoque, outbox, fotos).
#   4. Continua gravando; o vigia confere que está tudo em dia; e o servidor "some" (docker kill, sem desligar direito).
#   5. "Outro servidor" (rede, volume e contêineres próprios; só o destino S3 em comum), com o erp.env DELE (senhas,
#      chave dos segredos e par do Web Push novos, como o preparo criaria) e o kit de recuperação do original colado por
#      cima (colar_kit, o do "erp backup colar-kit"); restaura até o PONTO com infra/backup/restaurar.sh, liga o sistema
#      e confere: impressão digital igual, migrações em dia, saúde, login, a loja com a chave pública do Web Push do
#      original, e o worker e a gestão com a chave privada e a chave dos segredos do original (por um resumo: a pública
#      que sai da privada e o SHA-256 da chave dos segredos; nenhuma chave vai para a tela).
#   6. Reconciliação: o que aconteceu entre o PONTO e a falha (lido do disco do original, que aqui ainda existe).
#   7. Terceiro servidor: restaura até o ÚLTIMO dado que chegou ao destino e mede a perda real (RPO).
# Uso: bash infra/backup/ensaio-restauracao.sh   (na sessão: ERP_CA_EXTRA=/root/.ccr/ca-bundle.crt)
#   ERP_ENSAIO_CURTO=1       versão curta (CI): menos pedidos e 90 s de movimento antes da falha
#   ERP_ENSAIO_RELATORIO=arq grava os tempos medidos em Markdown nesse arquivo
#   ERP_ENSAIO_VOLUME_MB=N   enche o banco original com ~N MB fictícios (tabela ensaio_volume, só do ensaio) antes do
#                            backup, para medir backup e restauração com um banco do tamanho de anos de uso
set -euo pipefail
cd "$(dirname "$0")/../.."
. infra/backup/ensaio/comum-ensaio.sh

# Entre o ponto e a falha, mais que os 60 s do envio do registro: um ponto escolhido menos de ~1 min antes da falha
# pode não ter chegado ao destino (o restaurar.sh recusa, com razão; visto no ensaio com 40 s).
if [ "${ERP_ENSAIO_CURTO:-0}" = 1 ]; then N1=5 N2A=5 SEG_ATE_FALHA=90; else N1=20 N2A=30 SEG_ATE_FALHA=150; fi
# ERP_ENSAIO_SEG_ATE_FALHA: encurta a espera (mínimo 70, por causa do envio a cada 60 s) para a saúde do restaurado ser
# lida menos de 2 min depois do ponto, quando o batimento herdado do original ainda pareceria novo (caso do CI, PR 291).
SEG_ATE_FALHA="${ERP_ENSAIO_SEG_ATE_FALHA:-$SEG_ATE_FALHA}"
ORIGINAL=e22-original RESTAURADO=e22-restaurado ULTIMO=e22-ultimo
declare -A T=()
ORDEM=()
medir() { # medir <nome> <comando...>
  local nome="$1" t0 c=0
  shift
  t0=$(agora_s)
  "$@" || c=$?
  T[$nome]=$(($(agora_s) - t0))
  ORDEM+=("$nome")
  echo "    [$nome: $(duracao "${T[$nome]}")]"
  return "$c"
}
pedidos_no_log() { grep -cE '^pedido [0-9]+ ' "$1" || true; }

titulo "Preparando (imagens, segredos fictícios, destino S3 de teste)"
medir montar_imagens preparar_ensaio

titulo "1. Servidor original: banco com backup contínuo, semente fictícia, worker e gestão"
medir subir_original subir_original "$ORIGINAL"
[ "$(sql_no "$ORIGINAL" "SHOW archive_mode")" = on ] || falha "o banco original não está mandando o registro (archive_mode)"
ok "banco original no ar com envio contínuo ligado ($(sql_no "$ORIGINAL" "SELECT pg_size_pretty(pg_database_size('erp'))"))"

if [ "${ERP_ENSAIO_VOLUME_MB:-0}" -gt 0 ]; then
  # ~6 mil linhas de 128 letras por MB; texto em hexadecimal, que comprime mais ou menos como dado real.
  medir encher_volume sql_no "$ORIGINAL" "CREATE TABLE ensaio_volume AS SELECT g AS id, md5(g::text) || md5((g * 7)::text) || md5((g * 13)::text) || md5((g * 31)::text) AS texto FROM generate_series(1, ${ERP_ENSAIO_VOLUME_MB} * 6000) g" >/dev/null
  ok "banco original com volume fictício: $(sql_no "$ORIGINAL" "SELECT pg_size_pretty(pg_database_size('erp'))")"
fi

titulo "2. Movimento, backup completo e mais movimento"
medir movimento_1 movimento "$ORIGINAL" pedidos "$N1" 0 >/dev/null
medir backup_completo script_no "$ORIGINAL" backup.sh completo >"$TEMP/backup.log" 2>&1 || { tail -20 "$TEMP/backup.log"; falha "backup completo"; }
grep -E 'backup completo ok|full backup' "$TEMP/backup.log" | tail -2 | sed 's/^/    /'
tamanho_backup="$(script_no "$ORIGINAL" backup.sh situacao | grep -E 'database size|repo1: backup set size' | head -2 | tr -s ' ' | tr '\n' ';')"
ok "backup completo no destino ($tamanho_backup)"
medir movimento_2 movimento "$ORIGINAL" pedidos "$N2A" 0 >/dev/null

titulo "3. O PONTO no tempo"
# O --ate aceita só AAAA-MM-DD HH:MM: o ponto é o próximo minuto cheio no relógio do banco. Nada do movimento grava
# entre o fim do movimento e 2 s depois desse minuto (a impressão digital é tirada aí).
sleep 2
espera="$(sql_no "$ORIGINAL" "SELECT ceil(extract(epoch FROM date_trunc('minute', clock_timestamp()) + interval '1 minute' - clock_timestamp()))::int + 2")"
sleep "$espera"
PONTO_UTC="$(sql_no "$ORIGINAL" "SELECT to_char(date_trunc('minute', clock_timestamp()) AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI')")"
DIGITAL_PONTO="$(sql_no "$ORIGINAL" "$DIGITAL")"
MAIOR_PEDIDO_PONTO="$(sql_no "$ORIGINAL" "SELECT max(id) FROM pedido")"
PONTO_LOJA="$(TZ=America/Sao_Paulo date -d "$PONTO_UTC UTC" '+%Y-%m-%d %H:%M')"
sleep 2
ok "ponto escolhido: $PONTO_LOJA (horário da loja); impressão digital: $DIGITAL_PONTO"

titulo "4. Continua gravando; o vigia confere; e o servidor original some"
movimento "$ORIGINAL" pedidos 100000 1000 >"$TEMP/movimento-depois.log" 2>&1 &
GERADOR=$!
sleep $((SEG_ATE_FALHA / 2))
script_no "$ORIGINAL" vigia.sh >"$TEMP/vigia.log" 2>&1 || true
# Com backup, WAL, worker e outbox funcionando, o vigia não pode alarmar nada disso. O disco é o da máquina do ensaio
# (pode estar cheio de verdade): esse alarme vale e só é mostrado.
vigia_json="$(grep -oE '\{"processo":"vigia".*\}' "$TEMP/vigia.log" | tail -1)"
[ -n "$vigia_json" ] || { cat "$TEMP/vigia.log"; falha "o vigia não respondeu"; }
falsos="$(jq -r '[.problemas[].codigo | select(. != "disco")] | join(",")' <<<"$vigia_json")"
[ -z "$falsos" ] || { cat "$TEMP/vigia.log"; falha "o vigia alarmou com tudo funcionando: $falsos"; }
ok "vigia: backup, registro contínuo, worker e outbox em dia$(jq -r 'if any(.problemas[]; .codigo == "disco") then " (alarme real do disco desta máquina: " + ([.problemas[] | select(.codigo == "disco") | .texto][0]) + ")" else "" end' <<<"$vigia_json")"
sleep $((SEG_ATE_FALHA - SEG_ATE_FALHA / 2))
# Sem desligar direito (como falta de energia ou o servidor sumir): o que não saiu para o destino, se perde.
FALHA_UTC="$(date -u '+%Y-%m-%d %H:%M:%S')"
mapfile -t conteineres < <(no "$ORIGINAL" ps -q banco worker gestao)
docker kill "${conteineres[@]}" >/dev/null
wait "$GERADOR" 2>/dev/null || true
CONFIRMADOS=$(pedidos_no_log "$TEMP/movimento-depois.log")
ULTIMO_CONFIRMADO="$(grep -E '^pedido [0-9]+ ' "$TEMP/movimento-depois.log" | tail -1)"
ok "falha simulada em $FALHA_UTC UTC; $CONFIRMADOS pedido(s) confirmados depois do ponto; último confirmado: $ULTIMO_CONFIRMADO"

titulo "5. Outro servidor: restaurar até o ponto, ligar e conferir"
novo_servidor "$RESTAURADO"
# O servidor novo tem o erp.env DELE: o preparo sorteou senhas, a chave dos segredos e o par do Web Push NOVOS (revisão
# do PR 363, rodada 2, item 8: antes o ensaio usava o mesmo arquivo do original). O kit do original ("erp backup kit")
# volta com o "erp backup colar-kit" (sem o par, os avisos dos aparelhos inscritos param). O original fica com o dele
# (a reconciliação e o terceiro servidor, abaixo, voltam a ele).
KIT_ORIGINAL="$(linhas_do_kit "$ERP_SEGREDOS")"
[ "$(wc -l <<<"$KIT_ORIGINAL")" = "$(wc -w <<<"$VARIAVEIS_DO_KIT")" ] || falha "o kit do original não tem as $(wc -w <<<"$VARIAVEIS_DO_KIT") linhas ($VARIAVEIS_DO_KIT)"
SEGREDOS_DO_ORIGINAL="$ERP_SEGREDOS"
SEGREDOS_DO_RESTAURADO="$TEMP/erp-restaurado.env"
escrever_segredos "$SEGREDOS_DO_RESTAURADO"
[ "$(linhas_do_kit "$SEGREDOS_DO_RESTAURADO" | grep -cxFf <(echo "$KIT_ORIGINAL"))" = 0 ] || falha "o servidor novo devia nascer com chaves novas"
for v in ERP_SENHA_POSTGRES ERP_SENHA_APP ERP_SENHA_WORKER ERP_SENHA_LOJA ERP_SENHA_TOTEM; do
  [ "$(grep "^$v=" "$SEGREDOS_DO_RESTAURADO")" != "$(grep "^$v=" "$SEGREDOS_DO_ORIGINAL")" ] || falha "o servidor novo devia nascer com a senha $v nova"
done
{ echo "----- só estas linhas de /opt/erp/segredos/erp.env -----"; echo "$KIT_ORIGINAL"; echo "-----"; } | colar_kit "$SEGREDOS_DO_RESTAURADO" 2>/dev/null || falha "colar o kit do original no servidor novo"
[ "$(linhas_do_kit "$SEGREDOS_DO_RESTAURADO")" = "$KIT_ORIGINAL" ] || falha "depois de colar o kit, as chaves do servidor novo não são as do original"
export ERP_SEGREDOS="$SEGREDOS_DO_RESTAURADO"
ok "servidor novo com o erp.env dele (senhas e chaves novas); kit do original colado (chaves dos segredos, do Clube e da entrega e par do Web Push iguais aos do original)"
T0_RTO=$(agora_s)
ERP_RESTAURAR_TEMPOS="$TEMP/tempos-ponto" medir restaurar_ate_o_ponto script_no "$RESTAURADO" restaurar.sh --ate "$PONTO_LOJA" --ligar --sim
DIGITAL_RESTAURADO="$(sql_no "$RESTAURADO" "$DIGITAL")"
[ "$DIGITAL_RESTAURADO" = "$DIGITAL_PONTO" ] || { echo "ponto:      $DIGITAL_PONTO"; echo "restaurado: $DIGITAL_RESTAURADO"; falha "o banco restaurado não bate com o original no ponto"; }
ok "impressão digital igual à do ponto: contagens, dinheiro, estoque (total e por item), outbox, fotos (conteúdo), usuários e a fila"
[ "$(sql_no "$RESTAURADO" "SELECT max(id) FROM pedido")" = "$MAIOR_PEDIDO_PONTO" ] || falha "o restaurado tem pedido depois do ponto"
[ "$(sql_no "$RESTAURADO" "SHOW archive_mode")" = off ] || falha "o banco restaurado está mandando registro para o destino do original"
ok "nenhum pedido depois do ponto; o restaurado NÃO manda registro ao destino do original"
# -S: se o curl falhar, ele diz por quê (ex.: "(35) ... SSL"). Toda chamada que pode falhar tem "|| falha": sem isso, o
# set -e encerraria o ensaio calado, com o código do curl (CI do PR 335: "exit code 35" sem mensagem).
curlk() { curl -sSk --connect-to "gestao.localhost:443:127.0.0.1:$PORTA_HTTPS" "$@"; }
# O --ligar confere a gestão DENTRO do contêiner (http://127.0.0.1:3000), sem passar pelo Caddy. O Caddy abre a porta 443
# antes de terminar o certificado local (ERP_DOMINIO=localhost): nesse intervalo a conexão segura falha (curl 35), e
# numa máquina ocupada ele passa de segundos. Espera a saúde pelo HTTPS responder 200, como o ensaio-local.sh faz (o RTO
# medido inclui essa espera: é o tempo até o login pelo HTTPS).
t_https=$(agora_s)
while :; do
  https="$(curlk --max-time 5 -o /dev/null -w '%{http_code}' https://gestao.localhost/api/saude 2>/dev/null || true)"
  [ "$https" = 200 ] && break
  if [ $(($(agora_s) - t_https)) -ge 60 ]; then
    curlk --max-time 5 -o /dev/null https://gestao.localhost/api/saude || true
    no "$RESTAURADO" logs --tail 20 caddy || true
    falha "o HTTPS do restaurado (Caddy) não respondeu 200 à saúde em 60 s depois do --ligar (último código: $https)"
  fi
  sleep 1
done
ok "HTTPS do restaurado (Caddy) respondendo $(duracao $(($(agora_s) - t_https))) depois do fim do --ligar"
r="$(curlk -D "$TEMP/login-cabecalhos" -o "$TEMP/login" -w '%{http_code}' -H 'content-type: application/json' -H 'origin: https://gestao.localhost' \
  -d '{"login":"gerente","senha":"senha-de-teste-123"}' https://gestao.localhost/api/sessao)" \
  || falha "login de teste no sistema restaurado: o HTTPS não respondeu (curl saiu com o código $?)"
[ "$r" = 200 ] || { cat "$TEMP/login"; falha "login de teste no sistema restaurado ($r)"; }
T[rto_ate_o_login]=$(($(agora_s) - T0_RTO))
ORDEM+=(rto_ate_o_login)
ok "login de teste (gerente) pelo HTTPS do servidor restaurado: 200 (do início da restauração ao login: $(duracao "${T[rto_ate_o_login]}"))"
# Para quem é de fora, a saúde diz só "ok" e a versão; logado, diz o worker e a outbox.
saude_fora="$(curlk https://gestao.localhost/api/saude)" || falha "saúde do restaurado (sem login): o HTTPS não respondeu (curl saiu com o código $?)"
[ "$(jq -c 'keys' <<<"$saude_fora" 2>/dev/null)" = '["ok","versao"]' ] || { echo "$saude_fora"; falha "a saúde mostra detalhe a quem é de fora"; }
cookie="$(grep -i '^set-cookie: __Host-erp_sessao=' "$TEMP/login-cabecalhos" | head -1 | sed -E 's/^[Ss]et-[Cc]ookie: ([^;]*).*/\1/')"
saude_logado="$(curlk -H "cookie: $cookie" https://gestao.localhost/api/saude)" || falha "saúde do restaurado (logado): o HTTPS não respondeu (curl saiu com o código $?)"
# Com a trava, o --ligar NÃO liga o worker (nenhuma nota, ticket ou Pix sai antes do proteger): a saúde diz que ele está
# parado (a batida restaurada é do original, velha) ou sem sinal.
! no "$RESTAURADO" ps --status running --services | grep -qx worker || falha "o --ligar ligou o worker antes do proteger"
grep -qE '"worker":"(parado|sem_sinal)"' <<<"$saude_logado" || { echo "$saude_logado"; falha "a saúde do restaurado não mostra o worker parado"; }
ok "worker parado até o proteger; saúde do restaurado (logado): $(sed -E 's/"versao":"[0-9a-f]+"/"versao":"…"/' <<<"$saude_logado"); para quem é de fora só ok e versão"
[ -f "$TEMP/raiz-$RESTAURADO/estado/restauracao-pendente" ] || falha "a restauração não deixou a trava (atualização automática e backup diário esperando o proteger)"
ok "trava de restauração pendente no restaurado: $(cat "$TEMP/raiz-$RESTAURADO/estado/restauracao-pendente")"
# A loja restaurada mostra aos navegadores a MESMA chave pública do Web Push do original (os aparelhos inscritos lá
# continuam aceitando os avisos assinados por este servidor).
publica_loja="$(no "$RESTAURADO" exec -T loja printenv ERP_WEB_PUSH_CHAVE_PUBLICA)" || falha "a loja restaurada sem a chave pública do Web Push"
[ "$publica_loja" = "$(sed -n 's/^ERP_WEB_PUSH_CHAVE_PUBLICA=//p' <<<"$KIT_ORIGINAL")" ] || falha "a loja restaurada não usa a chave pública do Web Push do original"
ok "loja restaurada com a chave pública do Web Push do original (os avisos dos aparelhos já inscritos continuam)"
# O worker restaurado (parado até o proteger: roda só uma conta, sem ligar o worker) recebe a chave PRIVADA do original. Sem
# imprimir a chave: a pública que sai dela (curva P-256) tem de ser a pública do original. E a gestão, a chave dos segredos
# do original (pelo SHA-256).
publica_do_original="$(sed -n 's/^ERP_WEB_PUSH_CHAVE_PUBLICA=//p' <<<"$KIT_ORIGINAL")"
derivada="$(no "$RESTAURADO" run --rm --no-deps -T --entrypoint node worker -e '
  const p = process.env.ERP_WEB_PUSH_CHAVE_PRIVADA || "";
  const e = require("node:crypto").createECDH("prime256v1");
  try { e.setPrivateKey(Buffer.from(p, "base64url")); process.stdout.write(e.getPublicKey("base64url")); } catch { process.stdout.write("invalida"); }')" \
  || falha "o worker restaurado não rodou a conferência da chave do Web Push"
[ "$derivada" = "$publica_do_original" ] || falha "o worker restaurado não recebeu a chave privada do Web Push do original"
resumo_esperado="$(sed -n 's/^ERP_CHAVE_SEGREDOS=//p' <<<"$KIT_ORIGINAL" | tr -d '\n' | sha256sum | cut -d' ' -f1)"
resumo_gestao="$(no "$RESTAURADO" exec -T gestao sh -c 'printf %s "$ERP_CHAVE_SEGREDOS" | sha256sum | cut -d" " -f1')" || falha "a gestão restaurada não respondeu"
[ "$resumo_gestao" = "$resumo_esperado" ] || falha "a gestão restaurada não recebeu a chave dos segredos do original"
ok "worker restaurado com a chave privada do Web Push do original (a pública que sai dela é a do original) e gestão com a chave dos segredos do original (mesmo SHA-256)"
# A chave do Clube (CPF dos membros, só na loja) e a do código da entrega (na gestão e na loja) são as do original
# (revisão de segurança do Portão 3, M3: antes o kit não as levava e o servidor restaurado sorteava outras). Pelo SHA-256.
resumo_da() { sed -n "s/^$1=//p" <<<"$KIT_ORIGINAL" | tr -d '\n' | sha256sum | cut -d' ' -f1; }
resumo_no() { no "$RESTAURADO" exec -T "$1" sh -c "printf %s \"\$$2\" | sha256sum | cut -d' ' -f1"; }
for par in loja:ERP_CHAVE_CLUBE gestao:ERP_CHAVE_ENTREGA loja:ERP_CHAVE_ENTREGA; do
  servico="${par%%:*}" chave="${par#*:}"
  [ -n "$(sed -n "s/^$chave=//p" <<<"$KIT_ORIGINAL")" ] || falha "o kit do original não tem $chave"
  resumo="$(resumo_no "$servico" "$chave")" || falha "$servico restaurada não respondeu"
  [ "$resumo" = "$(resumo_da "$chave")" ] || falha "$servico restaurada não recebeu a $chave do original"
done
ok "loja restaurada com a chave do Clube do original (o CPF dos membros continua legível) e gestão e loja com a chave do código da entrega do original (mesmo SHA-256)"
# A reconciliação e o terceiro servidor voltam ao erp.env do original.
export ERP_SEGREDOS="$SEGREDOS_DO_ORIGINAL"

titulo "6. Reconciliação: o que ficou entre o ponto e a falha"
# Aqui o disco do original ainda existe (num desastre de verdade, não): sobe só o banco dele, sem mandar registro.
ERP_BACKUP_ARQUIVAR=off no "$ORIGINAL" up -d --no-deps --wait banco >/dev/null || falha "o banco do original não voltou para a reconciliação"
DEPOIS="SELECT count(DISTINCT p.id) || ' pedido(s), R\$ ' || translate(to_char(coalesce(sum(i.total_centavos), 0) / 100.0, 'FM999,990.00'), ',.', '.,')
  || ', do ' || coalesce(min(p.id)::text, '-') || ' ao ' || coalesce(max(p.id)::text, '-') FROM pedido p LEFT JOIN pedido_rodada r ON r.pedido_id = p.id
  LEFT JOIN pedido_item i ON i.rodada_id = r.id WHERE p.id > $MAIOR_PEDIDO_PONTO"
RECONCILIAR="$(sql_no "$ORIGINAL" "$DEPOIS")"
MOV_DEPOIS="$(sql_no "$ORIGINAL" "SELECT count(*) FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id::int > $MAIOR_PEDIDO_PONTO")"
OUT_DEPOIS="$(sql_no "$ORIGINAL" "SELECT count(*) FROM outbox_evento WHERE (dados->>'pedidoId')::int > $MAIOR_PEDIDO_PONTO")"
ULT_ID="$(awk '{print $2}' <<<"$ULTIMO_CONFIRMADO")"
[ "$(sql_no "$ORIGINAL" "SELECT count(*) FROM pedido WHERE id = ${ULT_ID:-0}")" = 1 ] || falha "o original perdeu um pedido confirmado (não devia: cada confirmação é gravada no disco)"
ok "depois do ponto, só no original: $RECONCILIAR; $MOV_DEPOIS baixa(s) de estoque; $OUT_DEPOIS evento(s) da outbox (tickets da cozinha)"
echo "    Num dia ruim, isto é o que se relança à mão (a baixa acontece de novo, uma vez, ao enviar) e se confere com"
echo "    o extrato do banco/maquininha. O restaurado não tem nenhum desses pedidos: não há baixa nem ticket duplicado."
no "$ORIGINAL" stop banco >/dev/null

titulo "7. Terceiro servidor: restaurar até o último dado salvo e medir a perda (RPO)"
novo_servidor "$ULTIMO"
ERP_RESTAURAR_TEMPOS="$TEMP/tempos-ultimo" medir restaurar_ate_o_ultimo script_no "$ULTIMO" restaurar.sh --ultimo --sim
# Só rodadas ENVIADAS contam: o movimento lança cada item numa transação própria e envia a rodada no fim, então o
# ponto recuperado pode cair no meio de uma rodada ainda aberta (itens pela metade, que não chegaram à cozinha). A
# rodada enviada é fechada na mesma transação da baixa e não muda depois: é ela que tem de bater com o original.
IFS='|' read -r ULT_REC_ID ULT_REC_EM <<<"$(sql_no "$ULTIMO" "SELECT max(p.id), to_char(max(r.enviada_em) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') FROM pedido p JOIN pedido_rodada r ON r.pedido_id = p.id WHERE r.estado = 'enviada'")"
ULT_CONF_EM="$(awk '{print $3}' <<<"$ULTIMO_CONFIRMADO")"
PERDIDOS=$(awk -v m="$ULT_REC_ID" '/^pedido [0-9]+ / && $2 > m {n++} END {print n+0}' "$TEMP/movimento-depois.log")
RPO_S=$(python3 -c "from datetime import datetime as d; f=lambda s: d.fromisoformat(s.replace('Z','+00:00')); print(round((f('$ULT_CONF_EM') - f('$ULT_REC_EM')).total_seconds(), 1))")
# O que voltou tem de ser exatamente o original até o último pedido recuperado (nada pela metade).
CONF="SELECT count(DISTINCT p.id) || ':' || coalesce(sum(i.total_centavos), 0) FROM pedido p JOIN pedido_rodada r ON r.pedido_id = p.id JOIN pedido_item i ON i.rodada_id = r.id WHERE r.estado = 'enviada' AND p.id <= $ULT_REC_ID"
ERP_BACKUP_ARQUIVAR=off no "$ORIGINAL" up -d --no-deps --wait banco >/dev/null
[ "$(sql_no "$ULTIMO" "$CONF")" = "$(sql_no "$ORIGINAL" "$CONF")" ] || falha "o último restaurado não bate com o original até o pedido $ULT_REC_ID"
ok "voltou até o pedido $ULT_REC_ID (enviado às $ULT_REC_EM); o último confirmado antes da falha foi às $ULT_CONF_EM"
ok "perda medida (RPO): $RPO_S s de movimento, $PERDIDOS pedido(s) dos $CONFIRMADOS confirmados depois do ponto; tudo até ali idêntico ao original"

titulo "Tempos medidos"
{
  echo "| Fase | Tempo |"
  echo "|---|---|"
  for f in "${ORDEM[@]}"; do echo "| $f | $(duracao "${T[$f]}") (${T[$f]} s) |"; done
  echo
  echo "Fases da restauração até o ponto (restaurar.sh):"
  echo
  echo "| Fase | Segundos |"
  echo "|---|---|"
  grep -vE '^(ultima_transacao|total) ' "$TEMP/tempos-ponto" | awk '{print "| " $1 " | " $2 " |"}'
  echo
  echo "- Banco original: $(sql_no "$ORIGINAL" "SELECT pg_size_pretty(pg_database_size('erp'))"); backup: $tamanho_backup"
  echo "- RPO medido (falha sem desligar direito, envio a cada 60 s com movimento): $RPO_S s ($PERDIDOS de $CONFIRMADOS pedidos depois do ponto)"
  echo "- RTO medido do início da restauração ao login no outro servidor: ${T[rto_ate_o_login]} s"
  echo "- pgBackRest: $(docker run --rm --entrypoint pgbackrest erp-banco:16 version); $(docker run --rm --entrypoint postgres erp-banco:16 --version)"
} | tee "$TEMP/relatorio.md"
[ -n "${ERP_ENSAIO_RELATORIO:-}" ] && cp "$TEMP/relatorio.md" "$ERP_ENSAIO_RELATORIO"
no "$ORIGINAL" stop banco >/dev/null 2>&1 || true
echo
echo "ENSAIO DE RESTAURAÇÃO: tudo certo."
