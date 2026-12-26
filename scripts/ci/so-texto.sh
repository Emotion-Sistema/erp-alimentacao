#!/usr/bin/env bash
# O PR mexe só em texto? (faxina de 26/12/2026, aprovado pelo responsável). Responde "sim" ou "nao" na saída; o motivo do
# "nao" vai para o registro. Com "sim", o CI (.github/workflows/ci.yml) roda só o básico: lint, tipos, build e as conferências
# rápidas dos scripts do servidor. Na DÚVIDA responde "nao", e roda tudo: lista vazia, comando que falhou, arquivo de outra
# pasta ou de outro tipo, push na main.
#
#   bash scripts/ci/so-texto.sh            no GitHub: compara o PR com a main (o checkout precisa do commit anterior)
#   bash scripts/ci/so-texto.sh --lista    lê os arquivos da entrada, separados por \0 (casos em so-texto.teste.sh)
set -uo pipefail

# Só texto: dentro de cerebro/ ou docs/ e de um tipo que nenhum programa executa (há .py, .js e .css nessas pastas).
TEXTO='^(cerebro|docs)/.+\.(md|txt|csv|pdf|html|png|jpg|jpeg|webp)$'
# Arquivos de docs/ que TESTES leem: mexer neles pode quebrar um teste, então roda tudo. Teste novo que ler outro arquivo de
# docs/ ou cerebro/ entra aqui (so-texto.teste.sh falha até entrar).
LIDO_POR_TESTE='^docs/(treinamento/|decisoes/(0011-matriz-de-permissoes-e-acesso|0042-layout-novo-da-gestao)\.md$)'

decidir() {
  local arquivo quantos=0
  while IFS= read -r -d '' arquivo; do
    quantos=$((quantos + 1))
    if [[ "$arquivo" == *$'\n'* || "$arquivo" == *..* || ! "$arquivo" =~ $TEXTO ]]; then echo "não é só texto: $(printf %q "$arquivo")" >&2; echo nao; return; fi
    if [[ "$arquivo" =~ $LIDO_POR_TESTE ]]; then echo "um teste lê este arquivo: $(printf %q "$arquivo")" >&2; echo nao; return; fi
  done
  if [ "$quantos" = 0 ]; then echo "nenhum arquivo na lista: na dúvida, roda tudo" >&2; echo nao; return; fi
  echo "só texto ($quantos arquivo(s))" >&2
  echo sim
}

if [ "${1:-}" = --lista ]; then decidir; exit 0; fi

if [ "${GITHUB_EVENT_NAME:-}" != pull_request ]; then echo "não é PR (${GITHUB_EVENT_NAME:-sem evento}): roda tudo" >&2; echo nao; exit 0; fi
# PR empilhado (a base é outro ramo): "só texto" valeria só para o pedaço de cima. Quando a base virasse a main, o CI não rodaria de
# novo e o código do ramo de baixo entraria sem testes. Então roda tudo.
if [ "${GITHUB_BASE_REF:-}" != main ]; then echo "a base do PR não é a main ($(printf %q "${GITHUB_BASE_REF:-}")): roda tudo" >&2; echo nao; exit 0; fi
# No PR, o GitHub testa a junção do PR com a main: o primeiro pai é a main, o segundo é o PR. A diferença para o primeiro pai é
# exatamente o que o PR muda. --no-renames: arquivo de código movido para docs/ aparece também no lugar de onde saiu.
if ! git rev-parse --verify --quiet 'HEAD^2' >/dev/null; then echo "o commit não é a junção do PR: roda tudo" >&2; echo nao; exit 0; fi
mudancas="$(mktemp)"; lista="$(mktemp)"; trap 'rm -f "$mudancas" "$lista"' EXIT
if ! git diff --raw --no-abbrev --no-renames -z 'HEAD^1' HEAD >"$mudancas"; then echo "não consegui comparar com a main: roda tudo" >&2; echo nao; exit 0; fi
# Cada mudança: ":modo-antes modo-depois resumo resumo letra" e o nome. Só arquivo comum (100644, 100755) ou nenhum (000000: criado
# ou apagado) pode ser texto; link simbólico e submódulo com nome de texto, não.
while IFS= read -r -d '' dados && IFS= read -r -d '' arquivo; do
  if [[ ! "$dados" =~ ^:(000000|100644|100755)\ (000000|100644|100755)\  ]]; then echo "não é arquivo comum: $(printf %q "$arquivo")" >&2; echo nao; exit 0; fi
  printf '%s\0' "$arquivo" >>"$lista"
done <"$mudancas"
decidir <"$lista"
