#!/usr/bin/env bash
# Prova a regra do areas.sh: listas de arquivos, um repositório de mentira com PR de verdade e as conferências de que as telas
# e os ensaios não leem nada que a regra deixe de fora. Roda no CI (trabalho "Base"), em todo PR.
set -euo pipefail
cd "$(dirname "$0")/../.."
REGRA="$PWD/scripts/ci/areas.sh"
falhas=0
conferir() { # <esperado> <o que é> <veio>
  if [ "$3" = "$1" ]; then echo "ok: $2"; else printf 'FALHOU: %s\n  esperado: %s\n  veio:     %s\n' "$2" "$1" "$3" >&2; falhas=$((falhas + 1)); fi
}
# A resposta numa linha só: "g t h b [partes]" com sim/nao de cada área.
resumo() { awk -F= '{ v[$1] = $2 } END { print v["gestao_tela"], v["totem"], v["homologacao"], v["backup"], v["partes_tela"] }'; }
TUDO='sim sim sim sim ["1","2","3","4","treino","totem"]'
NADA='nao nao nao nao []'
GESTAO='sim nao sim nao ["1","2","3","4","treino"]'
caso() { # <esperado> <o que é> <arquivos...>
  local esperado="$1" nome="$2"; shift 2
  conferir "$esperado" "$nome" "$(if [ $# -gt 0 ]; then printf '%s\0' "$@"; fi | bash "$REGRA" --lista 2>/dev/null | resumo)"
}

echo "== listas de arquivos"
caso "$NADA" "só docs" docs/01-requisitos.md docs/decisoes/0066-totens-de-autoatendimento.md
caso "$NADA" "só o cérebro" cerebro/00-estado-atual.md cerebro/diario/2026-12-29-ci-so-o-afetado.md
caso "$NADA" "roteiro de treino (só o vitest lê; as telas leem packages/dominio/src/treino-roteiros.ts)" docs/treinamento/caixa.md
caso "nao nao sim nao []" "decisão 0011 (conferir-pessoas-de-teste.sh, na homologação, lê)" docs/decisoes/0011-matriz-de-permissoes-e-acesso.md
caso "$TUDO" "programa dentro de docs" docs/juridico/clube/converter-fontes.py
caso "$TUDO" "tipo desconhecido em docs" docs/dados.json
caso "$NADA" "skill (só o vitest lê)" .claude/skills/publicar/SKILL.md
caso "$GESTAO" "só apps/site" apps/site/app/page.tsx
caso "$GESTAO" "só apps/loja" apps/loja/app/page.tsx apps/loja/public/foto.webp
caso "$GESTAO" "só apps/gestao" apps/gestao/app/caixa/page.tsx
caso "$GESTAO" "site com texto" apps/site/app/page.tsx docs/01-requisitos.md cerebro/00-estado-atual.md
caso "sim nao nao nao [\"1\",\"2\",\"3\",\"4\",\"treino\"]" "só testes de tela da gestão" apps/gestao/testes-tela/caixa.spec.ts
caso "sim nao nao nao [\"1\",\"2\",\"3\",\"4\",\"treino\"]" "só o treino na tela" apps/gestao/testes-treino/roteiros.spec.ts
caso "nao sim sim nao [\"totem\"]" "só apps/totem" apps/totem/app/page.tsx apps/totem/servidor/rotas.ts
caso "nao sim nao nao [\"totem\"]" "só testes de tela do totem" apps/totem/testes-tela/pedido.spec.ts
caso "sim sim sim nao [\"1\",\"2\",\"3\",\"4\",\"treino\",\"totem\"]" "apps/site e apps/totem" apps/site/app/page.tsx apps/totem/app/page.tsx
caso "nao nao sim nao []" "só o worker" apps/worker/src/index.ts
caso "$NADA" "só testes do vitest de aplicativos" apps/gestao/testes/a.teste.ts apps/loja/testes/b.teste.ts apps/totem/testes/c.teste.ts apps/worker/testes/d.teste.ts apps/site/testes/e.teste.ts
caso "$TUDO" "só migração" packages/banco/migracoes/0175_nova.up.sql packages/banco/migracoes/0175_nova.down.sql
caso "$TUDO" "só packages/dominio" packages/dominio/src/pedidos.ts
caso "$TUDO" "só testes de packages/dominio (as telas importam ajudantes de lá)" packages/dominio/testes/servidor-de-push-falso.ts
caso "$TUDO" "packages/interface" packages/interface/src/botao.tsx
caso "nao nao sim sim []" "só infra/homologacao" infra/homologacao/compose.yml
caso "nao nao sim sim []" "só infra/backup" infra/backup/backup.sh
caso "$TUDO" "o resto de infra/" infra/conferir-sem-simulador.sh
caso "$TUDO" "scripts/ (o treino na tela roda scripts/treino.ts)" scripts/treino.ts
caso "$TUDO" "a própria regra" scripts/ci/areas.sh
for config in package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json eslint.config.mjs vitest.config.ts docker-compose.yml .dockerignore .github/workflows/ci.yml .github/actions/preparar/action.yml README.md CLAUDE.md; do
  caso "$TUDO" "config: $config" apps/site/app/page.tsx "$config"
done
caso "$TUDO" "aplicativo novo" apps/novo/app/page.tsx
caso "$TUDO" "pasta desconhecida" outra/coisa.ts
caso "$TUDO" "lista vazia"
caso "$TUDO" "sobe de pasta" apps/site/../../packages/a.ts
caso "$TUDO" "quebra de linha no nome" $'apps/site/a.ts\npackages/a.ts'
caso "$TUDO" "caminho absoluto" /etc/passwd

echo "== PR de mentira, como o GitHub monta"
T="$(mktemp -d)"; trap 'rm -rf "$T" "$T.raso"' EXIT
g() { git -C "$T" -c user.name=teste -c user.email=teste@exemplo.invalid -c commit.gpgsign=false "$@"; }
montar() { # <nome do ramo> <comando que muda os arquivos>: sai da main, muda, a main anda e o GitHub junta os dois.
  g checkout -q -b "$1" base; (cd "$T" && eval "$2"); g add -A; g commit -qm "$1"
  g checkout -q --detach main; g merge -q --no-ff -m junta "$1"
}
veio() { (cd "$T" && GITHUB_EVENT_NAME="${1:-pull_request}" GITHUB_BASE_REF="${2-main}" bash "$REGRA" 2>/dev/null | resumo); }
g init -q -b main; mkdir -p "$T"/{docs,apps/site,apps/totem,packages/dominio}
echo a >"$T/docs/a.md"; echo a >"$T/apps/site/a.ts"; echo a >"$T/apps/totem/a.ts"; echo a >"$T/packages/dominio/a.ts"; seq 40 >"$T/packages/dominio/fica.ts"
g add -A; g commit -qm base; g branch base
echo novo >"$T/packages/dominio/b.ts"; g add -A; g commit -qm "a main andou com packages/"
montar site "echo b >apps/site/a.ts"
conferir "$GESTAO" "PR só do site, com a main já andada em packages/" "$(veio)"
conferir "$TUDO" "o mesmo commit num push na main" "$(veio push)"
conferir "$TUDO" "o mesmo commit rodado à mão" "$(veio workflow_dispatch)"
conferir "$TUDO" "PR empilhado: a base é outro ramo" "$(veio pull_request feat/outro)"
conferir "$TUDO" "PR sem base informada" "$(veio pull_request "")"
montar totem "echo b >apps/totem/a.ts; echo b >docs/a.md"
conferir "nao sim sim nao [\"totem\"]" "PR do totem com texto" "$(veio)"
montar texto "echo b >docs/a.md"
conferir "$NADA" "PR só de texto" "$(veio)"
montar dominio "echo b >packages/dominio/a.ts"
conferir "$TUDO" "PR de packages/" "$(veio)"
montar link "ln -s ../packages/dominio/a.ts apps/site/link.ts"
conferir "$TUDO" "link simbólico" "$(veio)"
montar submodulo "git update-index --add --cacheinfo 160000,$(g rev-parse HEAD),apps/site/sub; mkdir apps/site/sub"
conferir "$TUDO" "submódulo" "$(veio)"
montar move "git mv packages/dominio/a.ts apps/site/movido.ts"
conferir "$TUDO" "PR que move um arquivo de packages/ para o site (renomeado)" "$(veio)"
montar apaga "rm apps/totem/a.ts"
conferir "nao sim sim nao [\"totem\"]" "PR que apaga um arquivo do totem" "$(veio)"
g checkout -q --detach site
conferir "$TUDO" "commit que não é junção" "$(veio)"
git clone -q --depth 1 "file://$T" "$T.raso"
conferir "$TUDO" "checkout sem o commit anterior" "$(cd "$T.raso" && GITHUB_EVENT_NAME=pull_request GITHUB_BASE_REF=main bash "$REGRA" 2>/dev/null | resumo)"

echo "== a regra quebrada roda tudo (revisão do PR 704, L1)"
# Cópias estragadas do areas.sh: a resposta de cada arquivo e a gravação da lista não podem virar "nao" em silêncio.
sabotada() { # <nome> <programa python que troca o texto do areas.sh>
  python3 -c "import sys; s = open(sys.argv[1]).read(); $2; open(sys.argv[2], 'w').write(s)" "$REGRA" "$T/$1.sh"
}
sabotada falha "s = s.replace('areas_do_arquivo() {\n', 'areas_do_arquivo() {\n  return 1\n', 1)"
conferir "$TUDO" "a regra do arquivo falha sem responder" "$(printf '%s\0' packages/a.ts | bash "$T/falha.sh" --lista 2>/dev/null | resumo)"
sabotada falha-com-resposta "s = s.replace('areas_do_arquivo() {\n', 'areas_do_arquivo() {\n  echo -; return 1\n', 1)"
conferir "$TUDO" "a regra do arquivo responde \"-\" mas falha" "$(printf '%s\0' packages/a.ts | bash "$T/falha-com-resposta.sh" --lista 2>/dev/null | resumo)"
sabotada estranha "s = s.replace('areas_do_arquivo() {\n', 'areas_do_arquivo() {\n  echo nada; return 0\n', 1)"
conferir "$TUDO" "a regra do arquivo responde algo desconhecido" "$(printf '%s\0' apps/site/a.ts | bash "$T/estranha.sh" --lista 2>/dev/null | resumo)"
sabotada vazia "s = s.replace('areas_do_arquivo() {\n', 'areas_do_arquivo() {\n  return 0\n', 1)"
conferir "$TUDO" "a regra do arquivo não responde nada" "$(printf '%s\0' apps/site/a.ts | bash "$T/vazia.sh" --lista 2>/dev/null | resumo)"
# A gravação da lista falha depois do primeiro arquivo (disco que enche no meio): o PR muda o site e packages/, e a lista
# ficaria só com o site. Tem de rodar tudo, não só a tela da gestão.
sabotada disco-cheio "s = s.replace('set -uo pipefail\n', 'set -uo pipefail\ngravar() { [ -s \"\$lista\" ] && return 1; printf \"%s\\\\0\" \"\$1\" >>\"\$lista\"; }\n', 1).replace('printf \'%s\\\\0\' \"\$arquivo\" >>\"\$lista\"', 'gravar \"\$arquivo\"', 1)"
conferir 1 "a sabotagem da gravação mudou mesmo a cópia" "$(grep -c '^ *if ! gravar "\$arquivo"\|^ *gravar "\$arquivo"$' "$T/disco-cheio.sh")"
montar site-e-pacote "echo c >apps/site/a.ts; echo c >packages/dominio/a.ts"
conferir "$TUDO" "a lista dos arquivos não grava inteira" \
  "$(cd "$T" && GITHUB_EVENT_NAME=pull_request GITHUB_BASE_REF=main bash "$T/disco-cheio.sh" 2>/dev/null | resumo)"
conferir "$TUDO" "não dá para criar os arquivos temporários" \
  "$(cd "$T" && TMPDIR="$T/nao-existe" GITHUB_EVENT_NAME=pull_request GITHUB_BASE_REF=main bash "$REGRA" 2>/dev/null | resumo)"

echo "== o ci.yml usa a regra do jeito certo"
CI=.github/workflows/ci.yml
conferir 1 "no push da main, a matriz da tela é a inteira (a mesma do areas.sh)" \
  "$(grep -cF "fromJSON(github.event_name == 'pull_request' && needs.mudou.outputs.partes_tela || '[\"1\",\"2\",\"3\",\"4\",\"treino\",\"totem\"]')" "$CI")"
conferir 1 "o push na main não é cancelado pela junção seguinte (a rede de segurança termina)" \
  "$(grep -cxF "  cancel-in-progress: \${{ github.event_name == 'pull_request' }}" "$CI")"
conferir 1 "o trabalho \"O que mudou\" grava as áreas" "$(grep -cF 'bash scripts/ci/areas.sh >> "$GITHUB_OUTPUT"' "$CI")"
# As travas (revisão do PR 704, L2): cada condição que pula um trabalho, e o "verificar" inteiro (sem os comentários), têm
# de ser exatamente estas. Mudou de propósito? Mude aqui também, com o mesmo cuidado.
trabalho() { awk -v j="  $1:" '$0 == j { dentro = 1; print; next } dentro && /^  [a-z_]+:$/ { exit } dentro' "$CI"; }
condicao() { trabalho "$1" | grep -m1 '^    if: '; }
conferir "    if: \${{ !cancelled() && needs.mudou.outputs.so_texto != 'sim' }}" "condição dos testes do vitest" "$(condicao testes)"
conferir "    if: \${{ !cancelled() && (github.event_name != 'pull_request' || (needs.mudou.outputs.so_texto != 'sim' && needs.mudou.outputs.partes_tela != '[]')) }}" \
  "condição da tela" "$(condicao tela)"
conferir "    if: \${{ !cancelled() && (github.event_name != 'pull_request' || needs.mudou.outputs.homologacao != 'nao') }}" \
  "condição da homologação" "$(condicao homologacao)"
conferir "    if: \${{ !cancelled() && (github.event_name != 'pull_request' || needs.mudou.outputs.backup != 'nao') }}" \
  "condição do backup" "$(condicao backup)"
VERIFICAR='  verificar:
    name: Lint, tipos, testes e build
    runs-on: ubuntu-latest
    needs: [mudou, base, testes, tela]
    if: always()
    steps:
      - name: Tudo passou?
        env:
          MUDOU: ${{ needs.mudou.result }}
          SO_TEXTO: ${{ needs.mudou.outputs.so_texto }}
          PARTES_TELA: ${{ needs.mudou.outputs.partes_tela }}
          EVENTO: ${{ github.event_name }}
          BASE: ${{ needs.base.result }}
          TESTES: ${{ needs.testes.result }}
          TELA: ${{ needs.tela.result }}
        run: |
          echo "o que mudou: $MUDOU (só texto: ${SO_TEXTO:-sem resposta}; partes da tela: ${PARTES_TELA:-sem resposta}) | base: $BASE | testes: $TESTES | tela: $TELA"
          test "$MUDOU" = "success"
          test "$BASE" = "success"
          esperado=success
          if [ "$SO_TEXTO" = "sim" ] && [ "$EVENTO" = "pull_request" ]; then esperado=skipped; fi
          test "$TESTES" = "$esperado"
          if [ "$PARTES_TELA" = "[]" ] && [ "$EVENTO" = "pull_request" ]; then esperado=skipped; fi
          test "$TELA" = "$esperado"'
conferir "$VERIFICAR" "o \"verificar\" (teste obrigatório) aceita pulado só onde a regra manda" "$(trabalho verificar | grep -v '^[[:space:]]*#' | sed '/^$/d')"

echo "== as telas e os ensaios não usam nada que a regra deixe de fora"
# 1. Para onde apontam os import/require relativos das três suítes de tela (pasta de cima: apps/<app>[/<testes...>] ou
# packages/<pacote>). Apareceu um destino novo: ajuste areas_do_arquivo (areas.sh) e ponha o destino aqui.
CONHECIDOS="apps/gestao/testes-tela -> apps/gestao
apps/gestao/testes-tela -> apps/gestao/testes-tela
apps/gestao/testes-tela -> packages/banco
apps/gestao/testes-tela -> packages/dominio
apps/gestao/testes-treino -> apps/gestao/testes-treino
apps/gestao/testes-treino -> packages/banco
apps/gestao/testes-treino -> packages/dominio
apps/totem/testes-tela -> apps/totem
apps/totem/testes-tela -> apps/totem/testes-tela"
# destinos <partes da origem> <pathspec...>: "origem -> destino" de cada import/require relativo, sem repetir.
destinos() {
  local nivel="$1"; shift
  git ls-files -z -- "$@" | xargs -0 grep -oHE "(from|import\(|require\()[[:space:]]*[\"'][.][^\"']*[\"']" |
    awk -v nivel="$nivel" '
      function normal(c,   n, p, i, k, out) {
        n = split(c, p, "/"); k = 0
        for (i = 1; i <= n; i++) { if (p[i] == "" || p[i] == ".") continue; if (p[i] == "..") { if (k > 0) k--; continue } out[++k] = p[i] }
        c = ""; for (i = 1; i <= k; i++) c = c (i > 1 ? "/" : "") out[i]; return c
      }
      {
        arquivo = $0; sub(/:.*/, "", arquivo); alvo = substr($0, length(arquivo) + 2); sub(/^[^"\047]*["\047]/, "", alvo); sub(/["\047]$/, "", alvo)
        pasta = arquivo; sub(/\/[^\/]*$/, "", pasta)
        split(pasta, s, "/"); origem = s[1]; for (i = 2; i <= nivel; i++) origem = origem "/" s[i]
        split(normal(pasta "/" alvo), d, "/")
        destino = d[1] "/" d[2]; if (d[1] == "apps" && d[3] ~ /^testes/) destino = destino "/" d[3]
        print origem " -> " destino
      }' | sort -u
}
destinos="$(destinos 3 'apps/gestao/testes-tela/*.ts' 'apps/gestao/testes-treino/*.ts' 'apps/totem/testes-tela/*.ts')"
conferir "$CONHECIDOS" "destinos dos imports das suítes de tela" "$destinos"
# Sem isso, mexer só num aplicativo poderia quebrar outro sem a tela dele rodar: o código de um aplicativo (fora dos testes) só
# importa dele mesmo e de packages/.
conferir "" "nenhum aplicativo importa de outro aplicativo (fora dos testes)" \
  "$(destinos 2 ':(glob)apps/*/**/*.ts' ':(glob)apps/*/**/*.tsx' ':(glob)apps/*/*.mjs' ':(glob,exclude)apps/*/testes/**' ':(glob,exclude)apps/*/testes-*/**' |
    awk '{ split($1, o, "/"); split($3, d, "/"); if (d[1] != "packages" && (d[1] != o[1] || d[2] != o[2] || d[3] ~ /^testes/)) print }')"
# 2. Os aplicativos que cada configuração de tela monta e sobe (pnpm --filter @erp/<app>).
conferir "@erp/gestao @erp/loja @erp/site" "a tela 1 a 4 sobe a gestão, a loja e o site" \
  "$(grep -oE -- '--filter @erp/[a-z]+' apps/gestao/testes-tela/playwright.config.ts | sed 's/--filter //' | sort -u | xargs)"
conferir "@erp/banco @erp/gestao @erp/loja" "o treino sobe a gestão e a loja (e liga o papel da loja pelo banco)" \
  "$(grep -oE -- '--filter @erp/[a-z]+' apps/gestao/testes-treino/playwright.config.ts | sed 's/--filter //' | sort -u | xargs)"
conferir "@erp/totem" "a tela do totem sobe só o totem" \
  "$(grep -oE -- '--filter @erp/[a-z]+' apps/totem/testes-tela/playwright.config.ts | sed 's/--filter //' | sort -u | xargs)"
# 3. Quem lê docs/ ou cerebro/ FORA de comentário entre os aplicativos (menos os testes do vitest) e os ensaios. Apareceu um
# novo: ponha o arquivo lido na regra (como LIDO_PELA_HOMOLOGACAO) e o leitor aqui.
LEITORES="infra/homologacao/conferir-pessoas-de-teste.sh"
achados="$(git ls-files -z -- ':(glob)apps/*/**' ':(glob)infra/homologacao/**' ':(glob)infra/backup/**' ':(glob,exclude)apps/*/testes/**' \
    ':(glob,exclude)**/*.md' ':(glob,exclude)**/*.png' ':(glob,exclude)**/*.jpg' ':(glob,exclude)**/*.webp' ':(glob,exclude)**/*.ico' ':(glob,exclude)**/*.xlsx' |
  xargs -0 awk '
    FNR == 1 { bloco = 0 }
    /^[[:space:]]*\/\*/ { bloco = 1 }
    { comentario = bloco || $0 ~ /^[[:space:]]*(\/\/|#|\*)/ }
    /\*\// { bloco = 0 }
    !comentario && /["\047`\/. ](docs|cerebro)(["\047`]|\/)/ { print FILENAME; nextfile }' | sort -u)"
conferir "$LEITORES" "aplicativos e ensaios que leem docs/ ou cerebro/" "$achados"
conferir 1 "o que conferir-pessoas-de-teste.sh lê de docs/ é o LIDO_PELA_HOMOLOGACAO" \
  "$(grep -c 'docs/decisoes/0011-matriz-de-permissoes-e-acesso\.md' infra/homologacao/conferir-pessoas-de-teste.sh)"

if [ "$falhas" -gt 0 ]; then echo "CONFERÊNCIA DAS ÁREAS: $falhas falha(s)." >&2; exit 1; fi
echo "CONFERÊNCIA DAS ÁREAS: tudo certo."
