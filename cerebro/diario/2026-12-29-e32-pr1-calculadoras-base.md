# 2026-12-29: E32 PR 1, base das calculadoras

- Assunto da sessão: E32 (calculadoras, RC-16), PR 1 do plano `cerebro/frentes/plano-e32-calculadoras.md`.
- Branch / PR: `feat/e32-calculadoras-base`.

## O que foi pedido
O PR 1 do plano: decisão nova, quem vê cada calculadora (H1), o formato comum do resultado e a tela "Calculadoras" já com o
conversor de unidades e embalagens. Sem nada que dependa da E30 (que está sendo construída ao mesmo tempo).

## O que foi feito
- Decisão 0083 (calculadoras). Catálogo das 16 calculadoras do RC-16 em `calculadoras-comum.ts`, com quem vê escrito pelas
  ações da matriz; o servidor confere em cada chamada (`exigirCalculadora`, recusa na auditoria).
- Ação nova `calculadoras.negocio` (financeira): sócios, administrador, financeiro e programador. Tabela da 0011 atualizada.
- Formato comum do resultado (`montarResultado`): a marca "Simulação" sai sempre dos números trocados.
- Conversor: unidades padrão e embalagens ativas do ingrediente; conta exata; embalagem digitada à mão vira simulação; não
  grava nada. Rotas `GET /api/calculadoras`, `GET` e `POST /api/calculadoras/conversor`.
- Tela `/calculadoras` (Painel + gaveta), no menu agrupado (Cozinha e estoque), no app Cadastros e no app Financeiro.
- Testes: tabela de quem vê (pura), cargo x calculadora contra PostgreSQL real, conversor com exemplos à mão, matriz da API,
  tela e ajuda nos campos. Três sabotagens (servidor ignorando a regra; ação de negócio indo ao gerente; marca de simulação
  sumindo): todas ficaram vermelhas e foram desfeitas.

## O que foi decidido (e por quê)
- O PR 1 não precisou ser reordenado: nada dele depende da E30.
- A tela pede `cadastros.ver` (sem ação nova para a tela): é exatamente o grupo das calculadoras de cozinha.
- O item ficou em "Cozinha e estoque", não em "Relatórios": o supervisor também usa (e não vê Relatórios).
- O conversor faz a conta em frações (não pela função do banco, que arredonda para 4 casas no caminho).

## O que ficou pendente
- H1 continua hipótese (pergunta 1 do plano ao responsável). Hipótese nova: o auxiliar de cozinha não vê calculadora.
- "Porção" no conversor fica para a escala de receita (PR 2), que lê a ficha técnica.
- PRs 2 a 7 da E32.

## O que deu errado ou surpreendeu
- A decisão começou como 0078; a E30 (PR 700) reservou a 0079 e a E31 (PR 701) usa a 0082: ficou 0083 (o próximo livre
  acima dos PRs abertos; a 0078 ficou livre). Sem migração neste PR.
- Revisão do PR 702 (1 bloqueador e 10 leves), corrigidos no mesmo branch: "0.250" virava 250 (o ponto é decimal com zero à
  esquerda, como "0.250", e quando não vêm três dígitos depois dele: "1.5", "1.50" e "1.5000" valem 1,5; "1.500" e
  "1.500,5" são recusados, com a mesma orientação das importações); "menos de 0,0001" no resultado minúsculo;
  aviso sem dizer que algo fica guardado; as áreas (`porArea`) ligadas em `exigirCalculadora`, com teste cargo por cargo;
  custo do prato por área; a API e a tela sem a regra interna de quem vê; id sem espaço no bloco; resposta antiga do
  conversor descartada.
- O CI do PR (Testes de tela 1) falhou no `avisos.spec.ts`, fora das calculadoras: o "Li e entendi" gravava o resolvido
  com o `now()` do início da transação, e a central tinha gravado o visto no meio, mais novo; a regra do banco
  (`aviso_destino_check2`) recusava. Corrigido em `resolverAviso` (o resolvido fica no mais novo dos dois), com teste que
  reproduz a corrida contra o PostgreSQL (vermelho sem a correção, com o mesmo erro do CI).
- O nome `Conversao` já existia nos cadastros: o tipo do conversor virou `ConversaoDaCalculadora`.

## 👉 Ficou para o responsável
Nada novo neste PR (a confirmação da H1 já está nas perguntas do plano).

## Skills usadas / skill que valeria criar
`matriz-de-permissoes`, `tela-da-gestao`, `checklist-pr`.
