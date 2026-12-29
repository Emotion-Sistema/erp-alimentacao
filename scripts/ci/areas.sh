#!/usr/bin/env bash
# Quais partes do CI o PR precisa rodar? (29/12/2026: o GitHub limita os trabalhos ao mesmo tempo, 20 no plano gratuito e 40
# no Pro, assinado em 29/12; cada PR pedia 14 e, com 8 a 10 PRs abertos, a fila travava.) Responde, uma por linha, no formato do $GITHUB_OUTPUT:
#   gestao_tela=sim|nao   testes de tela 1 a 4 e o treino (gestão, loja e site sobem juntos nesses testes)
#   totem=sim|nao         testes de tela do totem
#   homologacao=sim|nao   o ensaio da homologação (a imagem inteira, os 5 aplicativos, os papéis do banco, as conferências)
#   backup=sim|nao        o ensaio do backup (os scripts do backup; o ensaio de restauração tem a regra própria no ci.yml)
#   partes_tela=[...]     as partes da matriz "tela" que rodam (lista JSON; vazia = o trabalho é pulado)
# Os testes do vitest (trabalho "testes") e a base NÃO dependem desta regra: rodam em todo PR que não é só de texto.
# Na DÚVIDA responde "sim" para tudo: lista vazia, comando que falhou, arquivo que não é comum (link, submódulo), pasta ou
# tipo desconhecido, PR empilhado, push na main. O motivo vai para o registro (saída de erro).
#
#   bash scripts/ci/areas.sh            no GitHub: compara o PR com a main (o checkout precisa do commit anterior)
#   bash scripts/ci/areas.sh --lista    lê os arquivos da entrada, separados por \0 (casos em areas.teste.sh)
set -uo pipefail

# A matriz inteira da tela, na ordem do ci.yml (areas.teste.sh confere que o ci.yml usa esta mesma lista no push da main).
PARTES_GESTAO='"1","2","3","4","treino"'
PARTES_TOTEM='"totem"'
# Texto que nenhuma tela e nenhum ensaio lê (areas.teste.sh confere). Outro tipo dentro dessas pastas: roda tudo.
TEXTO='^(cerebro|docs)/.+\.(md|txt|csv|pdf|html|png|jpg|jpeg|webp)$'
# Texto de docs/ que um ensaio da homologação lê (conferir-pessoas-de-teste.sh procura a senha de teste nele).
LIDO_PELA_HOMOLOGACAO='^docs/decisoes/0011-matriz-de-permissoes-e-acesso\.md$'

tudo() { # <motivo>
  echo "$1: roda tudo" >&2
  printf '%s\n' gestao_tela=sim totem=sim homologacao=sim backup=sim "partes_tela=[$PARTES_GESTAO,$PARTES_TOTEM]"
}

# areas_do_arquivo <arquivo>: as áreas que o arquivo afeta (g = gestão/loja/site, t = totem, h = homologação, b = backup),
# "-" para nenhuma, ou "tudo". A primeira regra que casa vale; o que nenhuma regra conhece é "tudo".
areas_do_arquivo() {
  local a="$1"
  if [[ "$a" == *$'\n'* || "$a" == *..* || "$a" == /* ]]; then echo tudo; return; fi
  if [[ "$a" =~ $LIDO_PELA_HOMOLOGACAO ]]; then echo h; return; fi
  if [[ "$a" =~ $TEXTO ]]; then echo -; return; fi
  case "$a" in
    # Ninguém roda nas telas nem nos ensaios; a imagem nem copia (.dockerignore). O vitest lê skills (roda em todo PR).
    .claude/*) echo - ;;
    # Testes do vitest de um aplicativo: só o trabalho "testes" os roda; nenhuma tela os importa (areas.teste.sh confere).
    apps/gestao/testes/* | apps/loja/testes/* | apps/site/testes/* | apps/totem/testes/* | apps/worker/testes/*) echo - ;;
    # Os testes de tela da gestão (1 a 4) e do treino: o treino usa o conferente.ts de testes-tela.
    apps/gestao/testes-tela/* | apps/gestao/testes-treino/*) echo g ;;
    apps/totem/testes-tela/*) echo t ;;
    # Os testes de tela 1 a 4 sobem a gestão, a loja e o site; o treino, a gestão e a loja. Todos vão na imagem.
    apps/gestao/* | apps/loja/* | apps/site/*) echo gh ;;
    apps/totem/*) echo th ;;
    # O worker não sobe nas telas (o conferente.ts usa só packages/); sobe no ensaio da homologação.
    apps/worker/*) echo h ;;
    # Os dois ensaios leem as duas pastas (o do backup carrega ensaio-comum.sh e o compose da homologação).
    infra/homologacao/* | infra/backup/*) echo hb ;;
    # packages/ (domínio, banco, migrações, interface), scripts/ (treino.ts, pessoas-de-teste.ts, os do CI), o próprio CI,
    # a configuração da raiz (package.json, pnpm-lock.yaml, tsconfig*, docker-compose.yml, .dockerignore...), o resto de
    # infra/, aplicativo novo e qualquer pasta desconhecida: tudo.
    *) echo tudo ;;
  esac
}

decidir() {
  local arquivo quantos=0 areas g=nao t=nao h=nao b=nao partes=""
  while IFS= read -r -d '' arquivo; do
    quantos=$((quantos + 1))
    # Só uma resposta conhecida vale. A regra que falhou ou respondeu outra coisa (revisão do PR 704, L1): tudo.
    if ! areas="$(areas_do_arquivo "$arquivo")"; then tudo "a regra falhou em $(printf %q "$arquivo")"; return; fi
    case "$areas" in
      - | g | t | h | gh | th | hb) ;;
      tudo) tudo "afeta tudo: $(printf %q "$arquivo")"; return ;;
      *) tudo "resposta inesperada da regra ($(printf %q "$areas")) em $(printf %q "$arquivo")"; return ;;
    esac
    [[ "$areas" == *g* ]] && g=sim
    [[ "$areas" == *t* ]] && t=sim
    [[ "$areas" == *h* ]] && h=sim
    [[ "$areas" == *b* ]] && b=sim
  done
  if [ "$quantos" = 0 ]; then tudo "nenhum arquivo na lista"; return; fi
  [ "$g" = sim ] && partes="$PARTES_GESTAO"
  [ "$t" = sim ] && partes="${partes:+$partes,}$PARTES_TOTEM"
  echo "$quantos arquivo(s): gestão/loja/site $g, totem $t, homologação $h, backup $b" >&2
  printf '%s\n' "gestao_tela=$g" "totem=$t" "homologacao=$h" "backup=$b" "partes_tela=[$partes]"
}

if [ "${1:-}" = --lista ]; then decidir; exit 0; fi

if [ "${GITHUB_EVENT_NAME:-}" != pull_request ]; then tudo "não é PR (${GITHUB_EVENT_NAME:-sem evento})"; exit 0; fi
# PR empilhado: a regra valeria só para o pedaço de cima; quando a base virasse a main, o CI não rodaria de novo.
if [ "${GITHUB_BASE_REF:-}" != main ]; then tudo "a base do PR não é a main ($(printf %q "${GITHUB_BASE_REF:-}"))"; exit 0; fi
# Como em so-texto.sh: o GitHub testa a junção do PR com a main; a diferença para o primeiro pai é o que o PR muda.
# --no-renames: arquivo movido aparece também no lugar de onde saiu.
if ! git rev-parse --verify --quiet 'HEAD^2' >/dev/null; then tudo "o commit não é a junção do PR"; exit 0; fi
mudancas=""; lista=""; trap 'rm -f "$mudancas" "$lista"' EXIT
if ! mudancas="$(mktemp)" || ! lista="$(mktemp)"; then tudo "não consegui criar os arquivos temporários"; exit 0; fi
if ! git diff --raw --no-abbrev --no-renames -z 'HEAD^1' HEAD >"$mudancas"; then tudo "não consegui comparar com a main"; exit 0; fi
# Só arquivo comum (100644, 100755) ou nenhum (000000: criado ou apagado); link simbólico e submódulo: tudo.
while IFS= read -r -d '' dados && IFS= read -r -d '' arquivo; do
  if [[ ! "$dados" =~ ^:(000000|100644|100755)\ (000000|100644|100755)\  ]]; then tudo "não é arquivo comum: $(printf %q "$arquivo")"; exit 0; fi
  # Gravação que falhou (disco cheio...) deixaria a lista pela metade: tudo (revisão do PR 704, L1).
  if ! printf '%s\0' "$arquivo" >>"$lista"; then tudo "não consegui gravar a lista dos arquivos"; exit 0; fi
done <"$mudancas"
decidir <"$lista"
