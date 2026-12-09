# Banco do ERP com backup contínuo (E22, decisão 0049): a mesma imagem oficial postgres:16 da homologação, mais o
# pgBackRest do repositório oficial do PostgreSQL (apt.postgresql.org, que a imagem já usa). Nada mais muda no banco.
# A configuração do backup vem só de variáveis PGBACKREST_* (arquivo /opt/erp/segredos/backup.env no servidor).
#
# O segredo opcional "ca_extra" só existe onde a rede passa por um proxy com certificado próprio (sessão do Claude):
# aí o apt usa HTTPS pelo proxy. O servidor não usa nada disso.
# IMAGEM_BASE: no servidor, a mesma "postgres:16" da homologação. No ensaio da sessão e do CI pode vir de um espelho
# (ex.: mirror.gcr.io/library/postgres:16) para não depender do limite de consultas do Docker Hub.
ARG IMAGEM_BASE=postgres:16
FROM ${IMAGEM_BASE}
ARG HTTPS_PROXY=""
# PGBACKREST_VERSAO vazio = a versão do repositório no dia da montagem (o ensaio registra qual foi). Para fixar:
# --build-arg PGBACKREST_VERSAO=2.xx-1.pgdg13+1
ARG PGBACKREST_VERSAO=""
RUN --mount=type=secret,id=ca_extra,required=false,target=/run/secrets/ca_extra,mode=0444 \
  set -eu; \
  if [ -s /run/secrets/ca_extra ]; then \
    sed -i 's#http://#https://#g' /etc/apt/sources.list.d/*; \
    printf 'Acquire::https::Proxy "%s";\nAcquire::https::CaInfo "/run/secrets/ca_extra";\n' "$HTTPS_PROXY" > /etc/apt/apt.conf.d/99proxy; \
  fi; \
  apt-get update -q; \
  apt-get install -y -q --no-install-recommends "pgbackrest${PGBACKREST_VERSAO:+=$PGBACKREST_VERSAO}" ca-certificates; \
  rm -rf /var/lib/apt/lists/* /etc/apt/apt.conf.d/99proxy; \
  if [ -s /run/secrets/ca_extra ]; then sed -i 's#https://#http://#g' /etc/apt/sources.list.d/*; fi; \
  # Pastas do pgBackRest do usuário postgres (trava, fila do envio assíncrono e o destino em disco, se usado).
  install -d -o postgres -g postgres -m 750 /var/lib/pgbackrest /var/spool/pgbackrest /tmp/pgbackrest; \
  # Sem arquivo de configuração: tudo vem das variáveis (nada de segredo dentro da imagem).
  rm -f /etc/pgbackrest.conf /etc/pgbackrest/pgbackrest.conf; \
  pgbackrest version
# Conferência de compatibilidade feita na montagem: o pgBackRest instalado precisa reconhecer este PostgreSQL.
RUN pgbackrest version && postgres --version
