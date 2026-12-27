#!/usr/bin/env bash
# Ambiente do teste de carga (Portão 3). Só valores de MENTIRA, para a máquina local: nada aqui é segredo de verdade.
# As chaves são as mesmas dos testes de tela do treino (bytes repetidos), nunca as do cofre. Usado por rodar.sh.
# Uso: source scripts/carga/ambiente.sh

: "${CARGA_SAIDA:=/tmp/erp-carga}"
: "${CARGA_DATABASE_URL:=postgres://erp:erp@localhost:5432/erp_carga_teste}"
export CARGA_SAIDA CARGA_DATABASE_URL

# Papéis restritos do banco: as MESMAS senhas locais das outras obras desta máquina (o papel é do servidor PostgreSQL
# inteiro; senha diferente derrubaria as outras). Sem a variável, o rodar.sh recusa (nunca lê .env.site).
for v in ERP_SENHA_LOJA ERP_SENHA_SITE ERP_SENHA_SITE_ORCAMENTO ERP_SENHA_TOTEM; do
  if [ -z "${!v:-}" ]; then
    echo "Falta $v. Exporte as senhas locais dos papéis (veja scripts/carga/LEIA-ME.md)." >&2
    return 1 2>/dev/null || exit 1
  fi
done

export DATABASE_URL="$CARGA_DATABASE_URL"
_com_papel() { node -e 'const u=new URL(process.argv[1]);u.username=process.argv[2];u.password=process.argv[3];console.log(u.href)' "$CARGA_DATABASE_URL" "$1" "$2"; }
DATABASE_URL_LOJA="$(_com_papel erp_loja "$ERP_SENHA_LOJA")"
DATABASE_URL_SITE="$(_com_papel erp_site "$ERP_SENHA_SITE")"
DATABASE_URL_SITE_ORCAMENTO="$(_com_papel erp_site_orcamento "$ERP_SENHA_SITE_ORCAMENTO")"
DATABASE_URL_TOTEM="$(_com_papel erp_totem "$ERP_SENHA_TOTEM")"
export DATABASE_URL_LOJA DATABASE_URL_SITE DATABASE_URL_SITE_ORCAMENTO DATABASE_URL_TOTEM
unset -f _com_papel

# Como o desenvolvimento local: simuladores de Pix, cartão, nota e CEP (nunca em servidor exposto).
export ERP_AMBIENTE=desenvolvimento ERP_PIX_PROVEDOR=simulador ERP_CARTAO_PROVEDOR=simulador ERP_FISCAL_PROVEDOR=simulador ERP_CEP_PROVEDOR=simulador
# Chaves de MENTIRA (as do treino de teste): o `next start` roda com NODE_ENV=production e não usa as chaves de mentira do
# código; com estas, gestão, loja, worker e o preparo cifram e assinam igual.
ERP_CHAVE_SEGREDOS="$(node -e 'console.log(Buffer.alloc(32, 9).toString("base64"))')"
ERP_CHAVE_CLUBE="$(node -e 'console.log(Buffer.alloc(32, 6).toString("base64"))')"
ERP_CHAVE_ENTREGA="$(node -e 'console.log(Buffer.alloc(32, 5).toString("base64"))')"
ERP_CHAVE_ACOMPANHE="$(node -e 'console.log(Buffer.alloc(32, 4).toString("base64"))')"
export ERP_CHAVE_SEGREDOS ERP_CHAVE_CLUBE ERP_CHAVE_ENTREGA ERP_CHAVE_ACOMPANHE
export ERP_PIX_SIMULADOR_SEGREDO="segredo-de-mentira-do-simulador-so-para-a-carga-local"
# Atrás de um proxy nosso (como na homologação): o IP vem do X-Forwarded-For. O teste manda IPs fictícios (faixas de
# documentação) para cada aparelho, e assim o limite por IP vale por aparelho, como na loja de verdade.
export CONFIAR_PROXY=1
export NEXT_TELEMETRY_DISABLED=1
