# 2026-12-26: falhas soltas do CI do PR 630 perto da meia-noite UTC

- Assunto: duas falhas no CI do PR 630 (head 59a96775, por volta de 00:12 UTC de 27/12). Branch `fix/testes-meia-noite`,
  worktree `/home/user/wt-meianoite`, banco `erp_meianoite_teste`. Só teste e cérebro.

## 1. senha-do-dia.teste.ts, "passado o teto do dia" (corrigido no PR 633, não aqui)
- Confirmado rodando DENTRO da janela: às 00:23 UTC o arquivo falhou com `pedido_senha_dia_pkey` (21 de 22); a correção
  (a leste, sempre o dia seguinte ao UTC, com o fuso passando de 24 h, que o PostgreSQL aceita) deu 22 de 22 às 00:27 UTC.
- Causa: `fusoParaMarcar(1800, false)` calculava o fuso pelo resto da divisão por 24 h; entre 00:00 e 00:30 UTC dava poucos
  minutos e o "dia seguinte" virava o dia de hoje, já usado por outros testes.
- O coordenador avisou que o PR 633 (`feat/totem-cartao-motor`) já corrige este arquivo com a mesma ideia: a mudança aqui
  foi desfeita para não dar conflito. `fusoParaMarcar` só existe nesse arquivo.

## 2. retiradas.spec.ts:119, "Entregue às" sumido depois do reload (corrigido aqui)
- NÃO é a meia-noite: o teste passou 3 de 3 rodando às 00:29 UTC; na loja (UTC-3) eram 21h, sem virada de dia.
- Causa: o atendente clicava "Entregue" e recarregava a página na hora; o reload cortava o pedido no meio. Provas: o
  servidor do CI registrou "aborted" no instante do reload; o retrato da falha mostra a faixa ainda com "Entregar Mesa 9"
  (a parte da cozinha não foi gravada). Reproduzido com o pedido do "Entregue" atrasado em 1,5 s: a mesma falha.
- Correção: esperar o aviso sumir (a tela só fecha depois que o servidor grava) antes do reload. Com o mesmo atraso, 3 de 3.
- Os outros testes de tela com clique seguido de reload (aparelhos, menu-agrupado, site) não dependem de gravação pendente.

## A mesma armadilha em outros testes (fuso e amanhã/ontem perto da meia-noite)
- Procurados: contas com 86400, data UTC do JavaScript, `current_date`/`now()::date` (o banco é UTC), "dia seguinte",
  `AT TIME ZONE` com intervalos. Os outros partem do dia da loja (`hoje_na_loja`, `AT TIME ZONE` do fuso) ou têm folga de
  dias, ou comparam instantes. Nenhum outro com o defeito.

## 👉 Ficou para o responsável
- Nada desta vez.
