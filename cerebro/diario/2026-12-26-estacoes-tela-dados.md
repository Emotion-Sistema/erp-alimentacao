# 2026-12-26: "Escolher a tela" das estações abria em "Tudo" (achado no CI do PR 600)

- Assunto: falha do teste de tela `producao-telas.spec.ts` ("tela da cafeteria") no CI do PR 600 (plano G3, PR 4), sem
  relação com o PR 600. Branch `fix/estacoes-tela-dados-completos`, worktree `/home/user/wt-estacoes`.

## Causa
`Estacoes` (`apps/gestao/app/configuracoes/SecaoCozinha.tsx`) mostrava a lista assim que `/api/estacoes` respondia; a tela
de cada estação (`/api/estacoes/telas`) chegava numa segunda leitura. Nesse meio, o cartão usava "Tudo" como padrão e o
"Escolher a tela" tocado ali abria marcado em "Tudo" (e ficava assim quando a tela chegava). No CI, mais lento, o teste
tocou nessa janela (captura da falha: "Tela: Por tipo de produto (Cafeteria)" no cartão e o rádio em "Tudo"). Um gerente
com internet lenta podia salvar "Tudo" sem querer.

## O que foi feito
- As três leituras juntas (`Promise.all`); a lista só aparece com as telas. Os tipos (permissão `cadastros.ver`) continuam
  opcionais, como antes.
- Teste de tela: a resposta das telas atrasada 1,5 s; o formulário abre na tela que o tablet tem. Verde (7 de 7 e, com
  `estacao.spec.ts` e `entregas-prestacao.spec.ts`, 16 de 16); sabotagem (o código antigo) deixa vermelho com o mesmo erro
  do CI.

## 👉 Ficou para o responsável
- Nada desta vez.
