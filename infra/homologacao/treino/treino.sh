#!/usr/bin/env bash
# AMBIENTE DE TREINO no servidor de homologação (E24, decisão 0050). Chamado pelo comando do servidor:
#   erp treino ligar      cria as senhas do treino e a porta (uma vez), nasce o banco (se não existe) ou aplica as
#                         migrações novas, sobe gestão, loja e worker do treino e liga os endereços treino.<domínio> e
#                         loja-treino.<domínio>, protegidos pela porta (usuário e senha do treino)
#   erp treino zerar      guarda quem já fez o roteiro, apaga e recria o banco do treino com os dados fictícios e
#                         devolve quem já fez (é o "começar de novo" do treino). Se não conseguir guardar, não apaga.
#   erp treino atualizar  passa o treino para a versão que está no ar na homologação, sem apagar nada
#   erp treino desligar   para o treino e tira os endereços (o banco fica guardado para o próximo ligar)
#   erp treino situacao   mostra o que está de pé e a porta (usuário e senha) para repassar à equipe
# Nunca mexe no projeto da homologação (erp), só no erp-treino, e nunca na produção.
# Sem "comando | grep -q": com pipefail, o grep que para cedo mata o comando com SIGPIPE e o resultado sai errado.
set -euo pipefail
RAIZ="${ERP_RAIZ:-/opt/erp}"
CODIGO="$RAIZ/codigo"
SEGREDOS="$RAIZ/segredos/treino.env"
SEGREDOS_DA_HOMOLOGACAO="$RAIZ/segredos/erp.env"
PROGRESSO="$RAIZ/treino/progresso.json"
SITE="$RAIZ/caddy/sites/treino.caddy"
VOLUME="erp-treino_treino-banco"
REDE="${ERP_REDE_DO_TREINO:-erp_borda-treino}"
umask 077

# Trava: o treino nunca liga num servidor configurado como produção. Igual ao infra/conferir-sem-simulador.sh: aspas
# opcionais em volta do nome e do valor, "export " na frente (revisão do PR 389), ":" ou "=", e o que vem depois de # é
# comentário.
if [ -f "$SEGREDOS_DA_HOMOLOGACAO" ]; then
  configuracao="$(sed -E 's/#.*$//' "$SEGREDOS_DA_HOMOLOGACAO")"
  if grep -qiE "^[[:space:]]*(export[[:space:]]+)?[\"']?ERP_AMBIENTE[\"']?[[:space:]]*[:=][[:space:]]*[\"']?producao" <<<"$configuracao"; then
    echo "Treino recusado: este servidor está configurado como produção (ERP_AMBIENTE=producao)." >&2
    exit 1
  fi
fi
versao="$(cat "$RAIZ/estado/atual" 2>/dev/null || true)"
[ -n "$versao" ] || { echo "A homologação ainda não tem versão no ar: o treino usa a mesma versão." >&2; exit 1; }
dominio="$(sed -n 's/^ERP_DOMINIO=//p' "$SEGREDOS_DA_HOMOLOGACAO")"

compose() { ERP_VERSAO="$versao" ERP_REDE_DO_TREINO="$REDE" docker compose -p erp-treino --env-file "$SEGREDOS" -f "$CODIGO/infra/homologacao/treino/compose.yml" "$@"; }
compose_da_homologacao() { ERP_VERSAO="$versao" docker compose -p erp --env-file "$SEGREDOS_DA_HOMOLOGACAO" -f "$CODIGO/infra/homologacao/compose.yml" "$@"; }
valor() { sed -n "s/^$1=//p" "$SEGREDOS"; }
# O par de chaves do Web Push (o mesmo gerador da homologação: só o openssl, formato conferido byte a byte).
# shellcheck source=infra/homologacao/chaves-web-push.sh
. "$(dirname "${BASH_SOURCE[0]}")/../chaves-web-push.sh"

# Senhas próprias do treino e a porta: geradas aqui uma vez, só root lê. Nenhuma é a da homologação.
senhas() {
  install -d -m 700 "$RAIZ/segredos"
  if [ ! -f "$SEGREDOS" ]; then
    {
      echo "ERP_DOMINIO=$dominio"
      for v in ERP_TREINO_SENHA_POSTGRES ERP_TREINO_SENHA_DONO ERP_TREINO_SENHA_APP ERP_TREINO_SENHA_WORKER ERP_TREINO_SENHA_LOJA; do echo "$v=$(openssl rand -hex 24)"; done
      echo "ERP_TREINO_CHAVE_SEGREDOS=$(openssl rand -base64 32)"
    } > "$SEGREDOS"
    echo "senhas do treino criadas em $SEGREDOS"
  fi
  # A porta dos endereços do treino (basic_auth no Caddy). Também num treino.env antigo, que ainda não tinha.
  if [ -z "$(valor ERP_TREINO_PORTA_USUARIO)" ]; then
    { echo "ERP_TREINO_PORTA_USUARIO=equipe"; echo "ERP_TREINO_PORTA_SENHA=$(openssl rand -hex 6)"; } >> "$SEGREDOS"
    echo "porta do treino criada (erp treino situacao mostra o usuário e a senha)"
  fi
  # A senha do papel da loja pública do treino (E27 parte 3, decisão 0059). Também num treino.env antigo.
  if [ -z "$(valor ERP_TREINO_SENHA_LOJA)" ]; then
    echo "ERP_TREINO_SENHA_LOJA=$(openssl rand -hex 24)" >> "$SEGREDOS"
  fi
  # O segredo só do simulador do Pix da loja do treino (E27, decisão 0057). Também num treino.env antigo.
  if [ -z "$(valor ERP_TREINO_PIX_SIMULADOR_SEGREDO)" ]; then
    echo "ERP_TREINO_PIX_SIMULADOR_SEGREDO=$(openssl rand -hex 32)" >> "$SEGREDOS"
  fi
  # Avisos no celular da loja do treino (E28 parte 3, decisão 0071; H8 revista pelo responsável em 19/12/2026: "Treino
  # deve simular tudo"): um par do Web Push SÓ do treino (nunca o da homologação; o banco e as inscrições são outros). A
  # privada vai só para o worker do treino; a pública, para a loja do treino (o botão "Avisar no celular" aparece). Também
  # num treino.env antigo. Não vai no kit de recuperação: o treino é descartável (o "zerar" recria tudo).
  if [ -z "$(valor ERP_TREINO_WEB_PUSH_CHAVE_PRIVADA)" ]; then
    local par
    if par="$(chaves_web_push)"; then
      # Uma pública sozinha (sem a privada) não serve: sai antes de gravar o par novo.
      sed -i '/^ERP_TREINO_WEB_PUSH_CHAVE_PUBLICA=/d' "$SEGREDOS"
      sed 's/^ERP_WEB_PUSH_/ERP_TREINO_WEB_PUSH_/' <<<"$par" >> "$SEGREDOS"
    else
      echo "não consegui gerar as chaves do Web Push do treino agora (avisos no celular desligados no treino); tento de novo no próximo ligar ou atualizar" >&2
    fi
  fi
  # A chave própria do Clube do treino (decisão 0072). Também num treino.env antigo.
  if [ -z "$(valor ERP_TREINO_CHAVE_CLUBE)" ]; then
    echo "ERP_TREINO_CHAVE_CLUBE=$(openssl rand -base64 32)" >> "$SEGREDOS"
  fi
  # A chave própria do código da entrega do treino (E29 parte 2, decisão 0073). Também num treino.env antigo.
  if [ -z "$(valor ERP_TREINO_CHAVE_ENTREGA)" ]; then
    echo "ERP_TREINO_CHAVE_ENTREGA=$(openssl rand -base64 32)" >> "$SEGREDOS"
  fi
  # A chave própria do link do "Acompanhe" do treino (decisão 0076), só na gestão do treino. Também num treino.env antigo.
  if [ -z "$(valor ERP_TREINO_CHAVE_ACOMPANHE)" ]; then
    echo "ERP_TREINO_CHAVE_ACOMPANHE=$(openssl rand -base64 32)" >> "$SEGREDOS"
  fi
}

volume_existe() { docker volume inspect "$VOLUME" >/dev/null 2>&1; }
banco_de_pe() {
  local servicos
  servicos="$(compose ps --status running --services 2>/dev/null || true)"
  grep -qx banco-treino <<<"$servicos"
}

# Quem já fez o roteiro, por login (o banco vai ser apagado). Grava ao lado e só troca o arquivo bom se deu certo e não
# veio vazio. Banco parado com o volume existindo: sobe o banco antes, para não perder nada. Falhou: devolve erro.
# (Chamada dentro de um "if": o set -e não vale aqui, por isso cada passo confere o próprio resultado.)
guardar() {
  install -d -m 700 "$RAIZ/treino" || return 1
  if ! banco_de_pe; then
    volume_existe || return 0
    compose up -d --wait banco-treino || return 1
  fi
  rm -f "$PROGRESSO.novo"
  if ! compose run --rm -T ferramentas node_modules/.bin/tsx scripts/treino.ts guardar - > "$PROGRESSO.novo"; then
    rm -f "$PROGRESSO.novo"
    return 1
  fi
  if [ ! -s "$PROGRESSO.novo" ]; then
    rm -f "$PROGRESSO.novo"
    return 1
  fi
  mv -f "$PROGRESSO.novo" "$PROGRESSO"
}

zerar() {
  senhas
  if ! guardar; then
    echo "Não consegui guardar quem já fez o roteiro: nada foi apagado (veja: docker compose -p erp-treino logs banco-treino)." >&2
    exit 1
  fi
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

# O Caddy da homologação lê os endereços de novo (só se ele estiver de pé; num ensaio sem homologação, não há).
reiniciar_caddy() {
  local caddy
  caddy="$(compose_da_homologacao ps -q caddy 2>/dev/null || true)"
  if [ -n "$caddy" ]; then compose_da_homologacao restart caddy; else echo "(o Caddy da homologação não está de pé: nada a reiniciar)"; fi
}

# Grava os endereços do treino com a porta: o hash (bcrypt) sai do próprio Caddy, com a senha pela entrada (nunca na
# linha de comando). O arquivo só root lê.
ligar_enderecos() {
  local usuario senha hash modelo
  usuario="$(valor ERP_TREINO_PORTA_USUARIO)"
  senha="$(valor ERP_TREINO_PORTA_SENHA)"
  # ERP_ENSAIO_ESPELHO: só no ensaio (CI e sessão), para não depender do Docker Hub; no servidor, a "caddy:2" de sempre.
  hash="$(printf '%s\n' "$senha" | docker run --rm -i "${ERP_ENSAIO_ESPELHO:-}caddy:2" caddy hash-password)"
  [[ "$hash" =~ ^\$2[aby]\$[0-9]+\$[./A-Za-z0-9]+$ ]] || { echo "Não consegui gerar a porta do treino." >&2; exit 1; }
  modelo="$(cat "$CODIGO/infra/homologacao/treino/treino.caddy")"
  modelo="${modelo//__USUARIO__/$usuario}"
  modelo="${modelo//__HASH__/$hash}"
  install -d -m 755 "$(dirname "$SITE")"
  printf '%s\n' "$modelo" > "$SITE.novo"
  chmod 600 "$SITE.novo"
  mv -f "$SITE.novo" "$SITE"
  reiniciar_caddy
  echo "Treino no ar: https://treino.$dominio (loja do cliente: https://loja-treino.$dominio)"
  echo "Porta do treino: usuário $usuario, senha $senha"
}

# A rede só do Caddy com o treino nasce com a homologação (infra/homologacao/compose.yml, versão com a E24).
exigir_rede() {
  docker network inspect "$REDE" >/dev/null 2>&1 && return 0
  echo "Falta a rede $REDE: a homologação no ar ainda não tem a versão com o treino (erp situacao; erp atualizar)." >&2
  exit 1
}

case "${1:-situacao}" in
  ligar)
    exigir_rede
    senhas
    if volume_existe; then
      compose up -d --wait banco-treino
      compose run --rm migrar
      compose up -d gestao-treino loja-treino worker-treino
    else
      zerar
    fi
    ligar_enderecos ;;
  zerar)
    exigir_rede
    zerar
    if [ -f "$SITE" ]; then echo "Treino zerado: https://treino.$dominio"; else echo "Treino zerado. Para abrir os endereços: erp treino ligar"; fi ;;
  atualizar)
    exigir_rede
    senhas
    compose up -d --wait banco-treino
    compose run --rm migrar
    compose up -d gestao-treino loja-treino worker-treino
    echo "Treino na versão $versao." ;;
  desligar)
    if [ -f "$SEGREDOS" ]; then compose down --remove-orphans; fi
    rm -f "$SITE"
    reiniciar_caddy
    echo "Treino desligado (o banco do treino ficou guardado; erp treino zerar começa do zero)." ;;
  situacao)
    [ -f "$SEGREDOS" ] || { echo "O treino nunca foi ligado neste servidor (erp treino ligar)."; exit 0; }
    compose ps
    if [ -f "$SITE" ]; then
      echo "Endereços ligados: https://treino.$dominio e https://loja-treino.$dominio"
      echo "Porta do treino (repasse à equipe): usuário $(valor ERP_TREINO_PORTA_USUARIO), senha $(valor ERP_TREINO_PORTA_SENHA)"
    else
      echo "Endereços desligados."
    fi ;;
  *) echo "uso: erp treino ligar | zerar | atualizar | desligar | situacao"; exit 1 ;;
esac
