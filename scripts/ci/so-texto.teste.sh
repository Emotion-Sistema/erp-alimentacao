#!/usr/bin/env bash
# Prova a regra do so-texto.sh: listas de arquivos, um repositório de mentira com PR de verdade e a conferência de que nenhum
# teste lê um arquivo de docs/ ou cerebro/ que a regra chame de "só texto". Roda no CI (trabalho "Base"), em todo PR.
set -euo pipefail
cd "$(dirname "$0")/../.."
REGRA="$PWD/scripts/ci/so-texto.sh"
falhas=0
conferir() { # <esperado> <o que é> <veio>
  if [ "$3" = "$1" ]; then echo "ok: $2 -> $1"; else echo "FALHOU: $2 -> esperado \"$1\", veio \"$3\"" >&2; falhas=$((falhas + 1)); fi
}
caso() { # <esperado> <o que é> <arquivos...>
  local esperado="$1" nome="$2"; shift 2
  conferir "$esperado" "$nome" "$(if [ $# -gt 0 ]; then printf '%s\0' "$@"; fi | bash "$REGRA" --lista 2>/dev/null)"
}

echo "== listas de arquivos"
caso sim "só o cérebro" cerebro/00-estado-atual.md cerebro/diario/2026-12-26-faxina.md
caso sim "só docs" docs/01-requisitos.md
caso sim "cérebro e docs juntos, com foto, PDF e página" cerebro/para-voce-fazer.md docs/decisoes/0066-totens-de-autoatendimento.md docs/testes/roteiro.pdf docs/a.html docs/tela.png
caso sim "nome com espaço e acento" "docs/juridico/política de privacidade.md"
caso nao "lista vazia"
caso nao "texto e código misturados (código por último)" cerebro/00-estado-atual.md docs/01-requisitos.md packages/dominio/src/pedidos.ts
caso nao "texto e código misturados (código primeiro)" packages/dominio/src/pedidos.ts cerebro/00-estado-atual.md
caso nao "só código" apps/loja/app/page.tsx
caso nao "o próprio CI" .github/workflows/ci.yml
caso nao "migração" packages/banco/migracoes/0001_inicio.up.sql
caso nao "texto fora das duas pastas: CLAUDE.md" CLAUDE.md
caso nao "texto fora das duas pastas: README.md" README.md
caso nao "skill (um teste lê a skill publicar)" .claude/skills/publicar/SKILL.md
caso nao "LEIA-ME da homologação (uma conferência lê)" infra/homologacao/LEIA-ME.md
caso nao "pasta docs de dentro de um pacote" packages/dominio/docs/nota.md
caso nao "pasta com nome parecido" docs-antigos/a.md
caso nao "programa dentro de docs" docs/juridico/clube/converter-fontes.py
caso nao "programa dentro do cérebro" cerebro/frentes/prototipo/app.js
caso nao "arquivo de ajuste dentro do cérebro" cerebro/empresa/.gitignore
caso nao "tipo desconhecido" docs/dados.json
caso nao "final que só parece texto" docs/a.md.ts
caso nao "sobe de pasta" docs/../packages/a.md
caso nao "quebra de linha no nome" $'docs/a.md\npackages/a.md'
caso nao "roteiro de treino (treino-documentos.teste.ts lê a pasta)" docs/treinamento/caixa.md
caso nao "decisão 0042 (inventario-das-telas.teste.ts lê)" docs/01-requisitos.md docs/decisoes/0042-layout-novo-da-gestao.md
caso nao "decisão 0011 (conferir-pessoas-de-teste.sh lê)" docs/decisoes/0011-matriz-de-permissoes-e-acesso.md

registro="$(printf '%s\0' $'docs/a\n::error::x.ts' | bash "$REGRA" --lista 2>&1 >/dev/null)"
conferir 1 "nome com quebra de linha não solta linha no registro" "$(wc -l <<<"$registro")"

echo "== PR de mentira, como o GitHub monta"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
g() { git -C "$T" -c user.name=teste -c user.email=teste@exemplo.invalid -c commit.gpgsign=false "$@"; }
# <nome do ramo> <comando que muda os arquivos>: sai da main, muda, a main anda com CÓDIGO e o GitHub junta os dois.
montar() {
  g checkout -q -b "$1" base; (cd "$T" && eval "$2"); g add -A; g commit -qm "$1"
  g checkout -q --detach main; g merge -q --no-ff -m junta "$1"
}
veio() { (cd "$T" && GITHUB_EVENT_NAME="${1:-pull_request}" GITHUB_BASE_REF="${2-main}" bash "$REGRA" 2>/dev/null); }
g init -q -b main; mkdir -p "$T"/{docs,cerebro,packages}
echo a >"$T/docs/a.md"; echo a >"$T/cerebro/a.md"; seq 40 >"$T/packages/a.md"; g add -A; g commit -qm base; g branch base
echo novo >"$T/raiz.ts"; g add -A; g commit -qm "a main andou com código"
montar texto "echo b >docs/a.md; echo b >cerebro/novo.md"
conferir sim "PR só de texto, com a main já andada" "$(veio)"
conferir nao "o mesmo commit num push na main" "$(veio push)"
conferir nao "o mesmo commit rodado à mão" "$(veio workflow_dispatch)"
conferir nao "PR empilhado: a base é outro ramo" "$(veio pull_request feat/outro)"
conferir nao "PR sem base informada" "$(veio pull_request "")"
montar link "ln -s ../packages/a.md docs/link.md"
conferir nao "link simbólico com nome de texto" "$(veio)"
montar vira-link "rm docs/a.md; ln -s ../packages/a.md docs/a.md"
conferir nao "texto que vira link simbólico" "$(veio)"
montar submodulo "git update-index --add --cacheinfo 160000,$(g rev-parse HEAD),docs/sub.md; mkdir docs/sub.md"
conferir nao "submódulo com nome de texto" "$(veio)"
montar permissao "chmod +x docs/a.md"
conferir sim "texto que só muda de permissão" "$(veio)"
montar espaco "echo x >'docs/um nome (novo) é.md'"
conferir sim "nome com espaço e acento num PR" "$(veio)"
montar misto "echo b >docs/a.md; echo b >packages/b.ts"
conferir nao "PR misturado" "$(veio)"
montar apaga "rm docs/a.md"
conferir sim "PR que apaga um texto" "$(veio)"
montar apaga-codigo "rm packages/a.md"
conferir nao "PR que apaga código" "$(veio)"
montar move "git mv packages/a.md docs/movido.md"
conferir nao "PR que move um arquivo do pacote para docs/ (renomeado)" "$(veio)"
g checkout -q --detach texto
conferir nao "commit que não é junção" "$(veio)"
git clone -q --depth 1 "file://$T" "$T/raso"
conferir nao "checkout sem o commit anterior" "$(cd "$T/raso" && GITHUB_EVENT_NAME=pull_request GITHUB_BASE_REF=main bash "$REGRA" 2>/dev/null)"

echo "== nenhum teste lê texto sem a regra saber"
# Todo arquivo de teste (ou programa que um teste ou o CI roda) que cita docs/ ou cerebro/ FORA de comentário. Apareceu um novo:
# se ele lê o arquivo, ponha o caminho em LIDO_POR_TESTE (so-texto.sh), um caso acima e o nome aqui.
CONHECIDOS="apps/gestao/testes/inventario-das-telas.teste.ts
infra/homologacao/conferir-pessoas-de-teste.sh
packages/dominio/testes/matricula-revisao.teste.ts
packages/dominio/testes/treino-documentos.teste.ts"
achados="$(git ls-files -z -- 'apps/*/testes*' 'packages/*/testes*' 'infra/*.sh' infra/homologacao/erp eslint.config.mjs vitest.config.ts scripts/teste.sh scripts/testes-preparar.ts |
  xargs -0 awk '
    FNR == 1 { bloco = 0 }
    /^[[:space:]]*\/\*/ { bloco = 1 }
    { comentario = bloco || $0 ~ /^[[:space:]]*(\/\/|#|\*)/ }
    /\*\// { bloco = 0 }
    !comentario && /["\047`\/. ](docs|cerebro)(["\047`]|\/)/ { print FILENAME; nextfile }' | sort -u)"
conferir "$CONHECIDOS" "testes que leem docs/ ou cerebro/" "$achados"

if [ "$falhas" -gt 0 ]; then echo "CONFERÊNCIA DO SÓ TEXTO: $falhas falha(s)." >&2; exit 1; fi
echo "CONFERÊNCIA DO SÓ TEXTO: tudo certo."
