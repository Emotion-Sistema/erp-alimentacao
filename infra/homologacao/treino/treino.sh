#!/usr/bin/env bash
# AMBIENTE DE TREINO no servidor de homologação (E24, decisão 0050). Chamado pelo comando do servidor:
#   erp treino ligar      cria as senhas do treino (uma vez), nasce o banco (se não existe), sobe gestão, loja e worker
#                         do treino e liga os endereços treino.<domínio> e loja-treino.<domínio>
#   erp treino zerar      guarda quem já fez o roteiro, apaga e recria o banco do treino com os dados fictícios e
#                         devolve quem já fez (é o "começar de novo" do treino)
#   erp treino atualizar  passa o treino para a versão que está no ar na homologação, sem apagar nada
#   erp treino desligar   para o treino e tira os endereços (o banco fica guardado para o próximo ligar)
#   erp treino situacao   mostra o que está de pé
# Nunca mexe no projeto da homologação (erp), só no erp-treino, e nunca na produção.
set -euo pipefail
RAIZ="${ERP_RAIZ:-/opt/erp}"
CODIGO="$RAIZ/codigo"
SEGREDOS="$RAIZ/segredos/treino.env"
SEGREDOS_DA_HOMOLOGACAO="$RAIZ/segredos/erp.env"
PROGRESSO="$RAIZ/treino/progresso.json"
SITE="$RAIZ/caddy/sites/treino.caddy"
umask 077

# Trava: o treino nunca liga num servidor configurado como produção.
if grep -qE '^ERP_AMBIENTE=producao' "$SEGREDOS_DA_HOMOLOGACAO" 2>/dev/null; then
  echo "Treino recusado: este servidor está configurado como produção (ERP_AMBIENTE=producao)." >&2
  exit 1
fi
versao="$(cat "$RAIZ/estado/atual" 2>/dev/null || true)"
[ -n "$versao" ] || { echo "A homologação ainda não tem versão no ar: o treino usa a mesma versão." >&2; exit 1; }
dominio="$(grep '^ERP_DOMINIO=' "$SEGREDOS_DA_HOMOLOGACAO" | cut -d= -f2-)"

compose() { ERP_VERSAO="$versao" docker compose -p erp-treino --env-file "$SEGREDOS" -f "$CODIGO/infra/homologacao/treino/compose.yml" "$@"; }
compose_da_homologacao() { ERP_VERSAO="$versao" docker compose -p erp --env-file "$SEGREDOS_DA_HOMOLOGACAO" -f "$CODIGO/infra/homologacao/compose.yml" "$@"; }

# Senhas próprias do treino: geradas aqui uma vez, só root lê. Nenhuma é a da homologação.
senhas() {
  [ -f "$SEGREDOS" ] && return 0
  install -d -m 700 "$RAIZ/segredos"
  {
    echo "ERP_DOMINIO=$dominio"
    for v in ERP_TREINO_SENHA_POSTGRES ERP_TREINO_SENHA_DONO ERP_TREINO_SENHA_APP ERP_TREINO_SENHA_WORKER; do echo "$v=$(openssl rand -hex 24)"; done
    echo "ERP_TREINO_CHAVE_SEGREDOS=$(openssl rand -base64 32)"
  } > "$SEGREDOS"
  echo "senhas do treino criadas em $SEGREDOS"
}

banco_de_pe() { compose ps --status running --services 2>/dev/null | grep -qx banco-treino; }

# Quem já fez o roteiro, por login (o banco vai ser apagado). Falhou: para antes de apagar.
guardar() {
  install -d -m 700 "$RAIZ/treino"
  if banco_de_pe; then
    compose run --rm -T ferramentas node_modules/.bin/tsx scripts/treino.ts guardar - > "$PROGRESSO.novo"
    mv -f "$PROGRESSO.novo" "$PROGRESSO"
  fi
}

zerar() {
  senhas
  guardar || { echo "Não consegui guardar quem já fez o roteiro: nada foi apagado." >&2; exit 1; }
  compose down -v --remove-orphans
  compose up -d --wait banco-treino
  compose run --rm migrar
  if [ -s "$PROGRESSO" ]; then
    compose run --rm -T ferramentas node_modules/.bin/tsx scripts/treino.ts semear - < "$PROGRESSO"
  else
    compose run --rm -T ferramentas node_modules/.bin/tsx scripts/treino.ts semear
  fi
  compose up -d gestao-treino loja-treino worker-treino
}

ligar_enderecos() {
  install -d -m 755 "$(dirname "$SITE")"
  install -m 644 "$CODIGO/infra/homologacao/treino/treino.caddy" "$SITE"
  compose_da_homologacao restart caddy
  echo "Treino no ar: https://treino.$dominio (loja do cliente: https://loja-treino.$dominio)"
}

case "${1:-situacao}" in
  ligar)
    senhas
    if docker volume inspect erp-treino_treino-banco >/dev/null 2>&1; then
      compose up -d --wait banco-treino
      compose up -d gestao-treino loja-treino worker-treino
    else
      zerar
    fi
    ligar_enderecos ;;
  zerar)
    zerar
    [ -f "$SITE" ] && echo "Treino zerado: https://treino.$dominio" || echo "Treino zerado. Para abrir os endereços: erp treino ligar" ;;
  atualizar)
    senhas
    compose up -d --wait banco-treino
    compose run --rm migrar
    compose up -d gestao-treino loja-treino worker-treino
    echo "Treino na versão $versao." ;;
  desligar)
    [ -f "$SEGREDOS" ] && compose down --remove-orphans
    rm -f "$SITE"
    compose_da_homologacao restart caddy
    echo "Treino desligado (o banco do treino ficou guardado; erp treino zerar começa do zero)." ;;
  situacao)
    [ -f "$SEGREDOS" ] || { echo "O treino nunca foi ligado neste servidor (erp treino ligar)."; exit 0; }
    compose ps
    [ -f "$SITE" ] && echo "Endereços ligados: https://treino.$dominio e https://loja-treino.$dominio" || echo "Endereços desligados." ;;
  *) echo "uso: erp treino ligar | zerar | atualizar | desligar | situacao"; exit 1 ;;
esac
