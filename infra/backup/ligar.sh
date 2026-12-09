#!/usr/bin/env bash
# Liga o backup contínuo num servidor já preparado (homologação hoje; produção na E23). Roda UMA vez, como root, só
# com o "ok" do responsável e com o destino já contratado por ele (decisão 0049). Uso: bash ligar.sh [homologacao|producao]
# Pode rodar de novo sem estragar nada: não troca a chave nem o destino que já existem; só refaz o que falta.
#   1. Pergunta os dados do destino (armazenamento compatível com S3) e GERA a chave de criptografia aqui.
#   2. Grava /opt/erp/segredos/backup.env (só root lê). Nada vai para o Git, para o chat ou para o registro.
#   3. Monta a imagem do banco com o pgBackRest e reinicia SÓ o banco (alguns segundos fora do ar).
#   4. Faz o primeiro backup completo e confere que o registro contínuo chega ao destino.
#   5. Liga os timers (backup diário e semanal, verificação semanal, vigia a cada 5 min).
#   6. Lembra de guardar o kit de recuperação (erp backup kit) fora do servidor.
# Para o ensaio (infra/backup/ensaio-servidor.sh): ERP_RAIZ e ERP_CODIGO trocam as pastas; as respostas vêm pela
# entrada; ERP_LIGAR_EXTRA_ENV é um arquivo com linhas a mais para o backup.env (o certificado do destino de teste).
set -euo pipefail
ambiente="${1:-homologacao}"
case "$ambiente" in homologacao | producao) ;; *) echo "uso: ligar.sh homologacao | producao"; exit 2 ;; esac
RAIZ="${ERP_RAIZ:-/opt/erp}"
SEGREDOS="$RAIZ/segredos"
export ERP_RAIZ="$RAIZ" ERP_SEGREDOS="$SEGREDOS/erp.env" ERP_BACKUP_ENV="$SEGREDOS/backup.env" ERP_BACKUP_ARQUIVOS="$SEGREDOS/backup"
export ERP_CODIGO="${ERP_CODIGO:-$RAIZ/codigo}"
passo() { echo; echo "==> $*"; }
trap 'echo; echo "PAROU com erro na linha $LINENO de ligar.sh. Tire uma foto desta tela e mande ao Claude."' ERR

[ "$(id -u)" = 0 ] || { echo "Rode como root."; exit 1; }
[ -f "$ERP_SEGREDOS" ] || { echo "Este servidor ainda não foi preparado (falta $ERP_SEGREDOS)."; exit 1; }
[ -s "$RAIZ/estado/atual" ] || { echo "Nenhuma versão do sistema no ar ainda ($RAIZ/estado/atual)."; exit 1; }
[ ! -f "$RAIZ/estado/restauracao-pendente" ] || { echo "Há uma restauração pendente: rode 'erp backup proteger' (que também liga o backup)."; exit 1; }

passo "Destino do backup"
if [ -f "$ERP_BACKUP_ENV" ]; then
  echo "Já configurado ($ERP_BACKUP_ENV): mantenho o destino e a chave."
else
  echo "Dados do armazenamento compatível com S3 que você contratou (o painel do fornecedor mostra)."
  echo "Use uma chave de acesso SÓ deste balde, nunca a chave principal da conta."
  read -rp "Endereço (endpoint, ex.: s3.us-east-005.backblazeb2.com): " endpoint
  read -rp "Região (ex.: us-east-005): " regiao
  read -rp "Nome do balde (bucket): " balde
  read -rp "ID da chave de acesso: " chave
  read -rsp "Segredo da chave de acesso (não aparece na tela): " segredo
  echo
  for v in endpoint regiao balde chave segredo; do
    [ -n "${!v}" ] || { echo "Faltou preencher: $v"; exit 1; }
    [[ "${!v}" =~ ^[A-Za-z0-9./_+=:-]+$ ]] || { echo "Caractere estranho em $v (copie de novo do painel)."; exit 1; }
  done
  umask 077
  cat >"$ERP_BACKUP_ENV.novo" <<FIM
PGBACKREST_STANZA=erp
PGBACKREST_PG1_PATH=/var/lib/postgresql/data
PGBACKREST_REPO1_CIPHER_TYPE=aes-256-cbc
PGBACKREST_REPO1_CIPHER_PASS=$(openssl rand -base64 48 | tr -d '\n')
PGBACKREST_REPO1_RETENTION_FULL=4
PGBACKREST_COMPRESS_TYPE=zst
PGBACKREST_START_FAST=y
PGBACKREST_LOG_LEVEL_CONSOLE=info
PGBACKREST_LOG_LEVEL_FILE=off
PGBACKREST_ARCHIVE_PUSH_QUEUE_MAX=4GiB
PGBACKREST_REPO1_PATH=/erp-$ambiente
PGBACKREST_REPO1_TYPE=s3
PGBACKREST_REPO1_S3_ENDPOINT=$endpoint
PGBACKREST_REPO1_S3_REGION=$regiao
PGBACKREST_REPO1_S3_BUCKET=$balde
PGBACKREST_REPO1_S3_KEY=$chave
PGBACKREST_REPO1_S3_KEY_SECRET=$segredo
PGBACKREST_REPO1_S3_URI_STYLE=path
FIM
  [ -n "${ERP_LIGAR_EXTRA_ENV:-}" ] && grep -E '^PGBACKREST_[A-Z0-9_]+=' "$ERP_LIGAR_EXTRA_ENV" >>"$ERP_BACKUP_ENV.novo"
  umask 022
  chmod 600 "$ERP_BACKUP_ENV.novo"
  mv "$ERP_BACKUP_ENV.novo" "$ERP_BACKUP_ENV"
  echo "Gravado em $ERP_BACKUP_ENV, com uma chave de criptografia nova gerada aqui."
fi
# Arquivos do destino (chave de SFTP, certificado próprio), se precisar: o banco lê como o usuário postgres (999).
install -d -m 700 -o 999 -g 999 "$ERP_BACKUP_ARQUIVOS"

passo "Imagem do banco com o pgBackRest e banco reiniciado com o envio contínuo"
export ERP_VERSAO
ERP_VERSAO="$(cat "$RAIZ/estado/atual")"
# shellcheck source=infra/backup/comum.sh
. "$ERP_CODIGO/infra/backup/comum.sh"
montar_banco
docker run --rm --entrypoint pgbackrest erp-banco:16 version
compose up -d --wait banco

passo "Primeiro backup completo (confere também o envio contínuo e se falta pedaço do registro)"
bash "$ERP_CODIGO/infra/backup/backup.sh" completo

passo "Timers: backup diário e semanal, verificação semanal e vigia a cada 5 minutos"
instalar_timers
"${ERP_SYSTEMCTL:-systemctl}" start erp-vigia.service || true
cat "$RAIZ/estado/vigia" 2>/dev/null || true

echo
echo "============================================================"
echo " Backup contínuo LIGADO ($ambiente)."
echo " AGORA, antes de fechar este terminal: rode   erp backup kit"
echo " e guarde o que ele mostrar no gerenciador de senhas dos sócios"
echo " e numa folha impressa, em envelope lacrado no cofre."
echo " Sem a chave do kit, o backup NÃO pode ser lido por ninguém."
echo "============================================================"
