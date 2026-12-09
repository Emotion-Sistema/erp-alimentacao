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

agora_s() { date +%s; }
# "12 s", "3 min 4 s", "1 h 2 min".
duracao() {
  local s=$1
  if [ "$s" -lt 60 ]; then echo "${s} s"; elif [ "$s" -lt 3600 ]; then echo "$((s / 60)) min $((s % 60)) s"; else echo "$((s / 3600)) h $(((s % 3600) / 60)) min"; fi
}
