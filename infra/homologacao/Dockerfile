# Imagem única do ERP (gestão, loja, site, totem, worker e migrações). Contexto: raiz do repositório.
# Montada no próprio servidor de homologação a partir do commit marcado (decisão 0014).
# O segredo opcional "ca_extra" só existe onde a rede passa por um proxy com certificado
# próprio (sessão do Claude); o servidor não usa.
# IMAGEM_NODE: no servidor, a de sempre. Nos ensaios (sessão e CI) pode vir de um espelho do Docker Hub
# (ex.: mirror.gcr.io/library/node:22-bookworm-slim), que não tem o limite de consultas (429) (E22, decisão 0049).
ARG IMAGEM_NODE=node:22-bookworm-slim
FROM ${IMAGEM_NODE} AS base
ENV CI=1 NEXT_TELEMETRY_DISABLED=1
RUN --mount=type=secret,id=ca_extra,required=false,target=/run/secrets/ca_extra \
  NODE_EXTRA_CA_CERTS=/run/secrets/ca_extra npm install -g pnpm@10.28.0 && npm cache clean --force
WORKDIR /app

FROM base AS montar
# Primeiro só a lista de dependências: muda pouco, então o download fica em cache.
COPY pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=secret,id=ca_extra,required=false,target=/run/secrets/ca_extra \
  NODE_EXTRA_CA_CERTS=/run/secrets/ca_extra pnpm fetch
COPY . .
RUN pnpm install --offline --frozen-lockfile
# Fonte de dados do totem (decisão 0066, H201): a homologação monta o totem com a fonte REAL (as rotas /api/totem, papel
# erp_totem). NEXT_PUBLIC_TOTEM_FONTE é fixada no código da página pelo next build: precisa estar aqui, na montagem; no
# compose.yml (na hora de rodar) não muda nada. Só o totem lê essa variável. --build-arg TOTEM_FONTE=ficticia monta a de
# exemplo. A TV de retirada (/painel) segue a mesma chave (H202); o "Acompanhe" deste app continua de exemplo.
ARG TOTEM_FONTE=servidor
RUN NEXT_PUBLIC_TOTEM_FONTE="$TOTEM_FONTE" pnpm build

FROM base AS final
COPY --from=montar --chown=node:node /app /app
ENV NODE_ENV=production
USER node
