# SÓ PARA O ENSAIO (sessão e CI): um destino compatível com S3 de mentira (moto), no lugar do armazenamento de
# objetos que o responsável vai escolher (decisão 0049). Nunca vai para servidor nenhum.
# O HTTPS fica com o Caddy na frente: o servidor de desenvolvimento do moto fecha a conexão TLS sem o aviso de
# fechamento, e o OpenSSL 3 do pgBackRest recusa isso ("TLS unexpected eof"); um S3 de verdade não faz assim.
# ESPELHO: prefixo de um espelho do Docker Hub (ex.: mirror.gcr.io/library/), para não depender do limite de consultas.
ARG ESPELHO=""
FROM ${ESPELHO}caddy:2 AS caddy

FROM ${ESPELHO}python:3.12-slim
ARG HTTPS_PROXY=""
RUN --mount=type=secret,id=ca_extra,required=false,target=/run/secrets/ca_extra,mode=0444 \
  set -eu; \
  if [ -s /run/secrets/ca_extra ]; then export PIP_CERT=/run/secrets/ca_extra HTTPS_PROXY="$HTTPS_PROXY"; fi; \
  pip install --no-cache-dir -q "moto[server]==5.1.4"
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY s3-teste.Caddyfile /etc/caddy/Caddyfile
EXPOSE 443
# Os certificados vêm de fora (o ensaio gera um par novo a cada vez, em pasta temporária).
CMD ["sh", "-c", "moto_server -H 127.0.0.1 -p 5000 >/dev/null 2>&1 & exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile"]
