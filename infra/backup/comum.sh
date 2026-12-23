#!/usr/bin/env bash
# Funções dos scripts do backup (E22, decisão 0049). Lido com "." pelos outros scripts; não roda sozinho.
# Tudo tem o padrão do servidor e pode ser trocado por variável (o ensaio troca tudo, numa pasta temporária):
#   ERP_RAIZ          /opt/erp
#   ERP_CODIGO        a raiz do repositório onde este arquivo está
#   ERP_PROJETO       erp (o nome do projeto no Docker; o ensaio usa e22-...)
#   ERP_SEGREDOS      $ERP_RAIZ/segredos/erp.env    (senhas do banco e chave dos segredos do aplicativo)
#   ERP_BACKUP_ENV    $ERP_RAIZ/segredos/backup.env (destino, chave do backup e retenção)
#   ERP_BACKUP_ARQUIVOS $ERP_RAIZ/segredos/backup   (chave do SFTP ou certificado do destino, se houver)
#   ERP_AMBIENTE_COMPOSE infra/homologacao/compose.yml (na produção, infra/producao/compose.yml)
#   ERP_COMPOSE_EXTRA arquivos compose a mais, separados por espaço (o ensaio põe a rede de teste)
#   ERP_VERSAO        a versão no ar ($ERP_RAIZ/estado/atual)
# Nenhum segredo é impresso: os comandos do pgBackRest escondem senha e chave no registro ("<redacted>").

ERP_RAIZ="${ERP_RAIZ:-/opt/erp}"
ERP_CODIGO="${ERP_CODIGO:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
ERP_PROJETO="${ERP_PROJETO:-erp}"
ERP_SEGREDOS="${ERP_SEGREDOS:-$ERP_RAIZ/segredos/erp.env}"
ERP_BACKUP_ENV="${ERP_BACKUP_ENV:-$ERP_RAIZ/segredos/backup.env}"
ERP_BACKUP_ARQUIVOS="${ERP_BACKUP_ARQUIVOS:-$ERP_RAIZ/segredos/backup}"
ERP_AMBIENTE_COMPOSE="${ERP_AMBIENTE_COMPOSE:-infra/homologacao/compose.yml}"
ERP_COMPOSE_EXTRA="${ERP_COMPOSE_EXTRA:-}"
if [ -z "${ERP_VERSAO:-}" ]; then ERP_VERSAO="$(cat "$ERP_RAIZ/estado/atual" 2>/dev/null || true)"; fi
export ERP_BACKUP_ENV ERP_BACKUP_ARQUIVOS

backup_ligado() { [ -f "$ERP_BACKUP_ENV" ]; }

# compose <args...>: o compose do ambiente + a peça do backup (+ os extras do ensaio).
compose() {
  local arquivos=(-f "$ERP_CODIGO/$ERP_AMBIENTE_COMPOSE")
  backup_ligado && arquivos+=(-f "$ERP_CODIGO/infra/backup/compose.yml")
  local extra
  for extra in $ERP_COMPOSE_EXTRA; do arquivos+=(-f "$extra"); done
  ERP_VERSAO="${ERP_VERSAO:-sem-versao}" docker compose -p "$ERP_PROJETO" --env-file "$ERP_SEGREDOS" "${arquivos[@]}" "$@"
}

# pgBackRest no banco que está rodando (backup, check, info).
pgbr() { compose exec -T -u postgres banco pgbackrest "$@"; }
# pgBackRest num contêiner avulso do banco, com o mesmo volume e a mesma configuração, sem o PostgreSQL rodando
# (restauração e leitura do destino antes de o banco existir).
pgbr_avulso() { compose run --rm --no-deps -T -u postgres --entrypoint pgbackrest banco "$@"; }

# SQL no banco do projeto, como superusuário local (só leitura nos relatórios).
sql_banco() { compose exec -T banco psql -U postgres -d erp -tA -v ON_ERROR_STOP=1 -c "$1"; }

export ERP_RAIZ ERP_CODIGO ERP_PROJETO ERP_SEGREDOS ERP_AMBIENTE_COMPOSE ERP_COMPOSE_EXTRA ERP_VERSAO
# Trava de restauração (decisão 0049, B1): criada pelo restaurar.sh ao mexer no banco; só o "backup.sh proteger" apaga.
# Enquanto existir, o atualizar.sh não faz nada, o backup diário não roda e o vigia alerta.
export PENDENTE="$ERP_RAIZ/estado/restauracao-pendente"

# conferir_registro <primeiro pedaço>: lê da entrada a lista de arquivos do registro no destino (repo-ls) e confere que
# não falta pedaço desde <primeiro pedaço> até o último que existe, seguindo a linha do tempo: um pedaço de outra linha
# só vale se for de uma linha mais nova que a atual (a que nasceu numa restauração). Imprime "ok <quantos>" ou
# "buraco <nome do pedaço que falta>". O nome tem 24 letras: linha do tempo (8), log (8) e segmento (8).
conferir_registro() {
  local inicio="$1" n tl s maior=0 atual primeiro t melhor
  declare -A tem=() linhas=()
  while read -r n; do
    tl=$((16#${n:0:8}))
    s=$((16#${n:8:8} * 256 + 16#${n:16:8}))
    tem["$tl:$s"]=1
    linhas[$tl]=1
    [ "$s" -gt "$maior" ] && maior=$s
  done < <(grep -oE '(^|/)[0-9A-F]{24}-' | grep -oE '[0-9A-F]{24}' | sort -u)
  atual=$((16#${inicio:0:8}))
  primeiro=$((16#${inicio:8:8} * 256 + 16#${inicio:16:8}))
  [ "$maior" -ge "$primeiro" ] || { echo "buraco $inicio"; return 0; }
  # Em cada pedaço, vale a linha MAIS NOVA (igual ou depois da atual) que o tem: depois de uma restauração, a linha
  # antiga continua no destino com pedaços além do ponto da troca (o "futuro abandonado"), que não podem tapar buraco
  # da linha nova (achado no ensaio do servidor).
  for ((s = primeiro; s <= maior; s++)); do
    melhor=""
    for t in "${!linhas[@]}"; do
      if [ "$t" -ge "$atual" ] && [ -n "${tem[$t:$s]:-}" ] && { [ -z "$melhor" ] || [ "$t" -gt "$melhor" ]; }; then melhor=$t; fi
    done
    if [ -z "$melhor" ]; then
      printf 'buraco %08X%08X%08X\n' "$atual" $((s / 256)) $((s % 256))
      return 0
    fi
    atual=$melhor
  done
  echo "ok $((maior - primeiro + 1))"
}

# registrar_resultado <tarefa> <ok: true|false> <mensagem> [aviso [chave]]: o vigia lê e alerta os sócios (B3). Com
# "aviso", é só de atenção e não conta como falha do backup (a janela de "voltar a qualquer minuto" com buraco antes do
# último completo). A chave diz qual é o problema (o vigia só avisa de novo se ela mudar).
registrar_resultado() {
  local aviso=false
  [ "${4:-}" = aviso ] && aviso=true
  mkdir -p "$ERP_RAIZ/estado"
  jq -nc --arg t "$1" --argjson ok "$2" --arg m "${3:0:480}" --arg em "$(date -Iseconds)" --argjson aviso "$aviso" --arg chave "${5:-}" \
    '{tipo: $t, ok: $ok, em: $em, mensagem: $m, aviso: $aviso} + (if $chave == "" then {} else {chave: $chave} end)' \
    >"$ERP_RAIZ/estado/backup-$1.json.novo" && mv -f "$ERP_RAIZ/estado/backup-$1.json.novo" "$ERP_RAIZ/estado/backup-$1.json"
}

# Timers do backup e do vigia (B2): o ligar.sh e o "proteger" (servidor restaurado) instalam e ligam.
# ERP_SYSTEMD_DIR e ERP_SYSTEMCTL só para o ensaio (sem systemd na sessão).
instalar_timers() {
  local dir="${ERP_SYSTEMD_DIR:-/etc/systemd/system}" sc="${ERP_SYSTEMCTL:-systemctl}"
  install -m 644 "$ERP_CODIGO"/infra/backup/systemd/* "$dir/"
  "$sc" daemon-reload
  "$sc" enable --now erp-backup-completo.timer erp-backup-diferencial.timer erp-backup-verificar.timer erp-vigia.timer
}

# Imagem do banco com o pgBackRest. ERP_MONTAR_ARGS: argumentos a mais do docker build (o ensaio passa o proxy, o
# certificado e o espelho; o servidor não precisa).
montar_banco() {
  # shellcheck disable=SC2086
  docker build --quiet ${ERP_MONTAR_ARGS:-} -t erp-banco:16 -f "$ERP_CODIGO/infra/backup/Dockerfile" "$ERP_CODIGO/infra/backup" >/dev/null
}

# limpar_resposta <nome da variável>: tira espaço, tabulação e fim de linha do Windows (\r) do começo e do fim (o que
# vem junto quando se cola do painel do fornecedor). O meio fica como está.
limpar_resposta() {
  local -n _resposta="$1"
  _resposta="${_resposta#"${_resposta%%[![:space:]]*}"}"
  _resposta="${_resposta%"${_resposta##*[![:space:]]}"}"
}

# ler_destino_do_backup: as cinco respostas do ligar.sh, lidas da entrada nesta ordem: endereço, região, balde, ID da
# chave e segredo (que não aparece na tela). Limpa o começo e o fim de cada uma (limpar_resposta); no endereço, tira
# também "https://" na frente e "/" no fim. Depois, a conferência rígida de caracteres: qualquer outro caractere
# (espaço no meio, acento, aspas) recusa e nada é gravado. Deixa as respostas em endpoint, regiao, balde, chave e
# segredo. Nunca mostra o segredo, nem no erro (só o nome do campo).
# shellcheck disable=SC2034 # as respostas ficam nas variáveis para quem chamou (ligar.sh)
ler_destino_do_backup() {
  read -rp "Endereço (endpoint, ex.: s3.us-east-005.backblazeb2.com): " endpoint || true
  read -rp "Região (ex.: us-east-005): " regiao || true
  read -rp "Nome do balde (bucket): " balde || true
  read -rp "ID da chave de acesso: " chave || true
  read -rsp "Segredo da chave de acesso (não aparece na tela): " segredo || true
  echo
  local v
  for v in endpoint regiao balde chave segredo; do limpar_resposta "$v"; done
  if [[ "${endpoint,,}" == https://* ]]; then endpoint="${endpoint:8}"; fi
  while [[ "$endpoint" == */ ]]; do endpoint="${endpoint%/}"; done
  for v in endpoint regiao balde chave segredo; do
    [ -n "${!v}" ] || { echo "Faltou preencher: $v"; return 1; }
    [[ "${!v}" =~ ^[A-Za-z0-9./_+=:-]+$ ]] || { echo "Caractere estranho em $v (copie de novo do painel)."; return 1; }
  done
}

agora_s() { date +%s; }
# "12 s", "3 min 4 s", "1 h 2 min".
duracao() {
  local s=$1
  if [ "$s" -lt 60 ]; then echo "${s} s"; elif [ "$s" -lt 3600 ]; then echo "$((s / 60)) min $((s % 60)) s"; else echo "$((s / 3600)) h $(((s % 3600) / 60)) min"; fi
}
