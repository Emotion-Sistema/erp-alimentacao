# 2026-12-26: o teste do "histórico grande" da produção contava leituras que não eram da fila

- Assunto da sessão: o teste corrigido no PR 626 caiu no CI do PR 624 (senha no balcão) com
  `expected 3921 to be less than 1000`, em 735 ms.
- Branch / PR: fix/teste-historico-grande-2 (só testes; nenhuma regra do sistema mudou).

## O que foi pedido
Achar a causa sem rodar o CI de novo, corrigir num PR próprio e manter provada a garantia "a fila lê menos de 1.000 linhas
do histórico".

## O que foi encontrado
- Repetido na máquina da sessão: junção da main com feat/senha-no-balcao, `pnpm teste --shard=1/3
  --sequence.seed=1798327684264`: caiu com 3.361 linhas.
- A fila não tinha culpa. Com a medida instrumentada, a transação já COMEÇAVA mostrando 3.832 leituras sequenciais do
  histórico. A própria fila leu 0 sequenciais e 81 pelo índice. O plano da fila usa o índice (ticket_item_id, id DESC).
- Causa: do PostgreSQL 15 em diante, `pg_stat_xact_user_tables` também mostra o que as transações ANTERIORES da mesma
  conexão leram e ainda não foi passado às estatísticas gerais. Isso só acontece com a conexão parada, no máximo uma vez
  por segundo. Confirmado no psql: logo depois de um `count(*)` em outra transação, a transação nova mostrou as 100.091
  linhas; depois de 1,5 s, zero. O ANALYZE não entra na conta.
- O que leu as linhas antes foi o `tocarItens` logo antes da medida. Ele roda antes do ANALYZE e com o histórico recém
  montado. Depende da conexão que o pool entrega e da pressa da máquina, por isso só apareceu com outra ordem de arquivos.
- As hipóteses do coordenador:
  - (a) Não: não há gatilho de resumo na tabela.
  - (b) Não: o ANALYZE já rodava e o plano da fila estava bom.
  - (c) Só indireta: o PR 624 mudou os arquivos do shard e o tempo.

## O que foi feito
- `contandoLeituras` (testes/apoio.ts): mede a DIFERENÇA entre o começo e o fim da transação. Dentro da transação o
  PostgreSQL não passa nada adiante, então a diferença é exatamente o que a função medida leu.
- Usada no teste da produção e nos dois outros testes com a mesma falha escondida:
  - avisos-limpeza-indice: a função local foi trocada pela comum;
  - estoque-reposicao-periodo.
- A junção do shard que caía passou com a correção.
- Sabotagens (desfeitas):
  - a fila sem o índice: 100.002 pelo índice, o teste caiu;
  - a fila sem o índice e sem a ordem: 200.002 sequenciais, o teste caiu.

## Segundo achado, corrigido no mesmo PR (derrubou o CI dele)
- O teste `senha-do-dia.teste.ts`, "passado o teto do dia...", estava falho na main e caía quando o arquivo rodava entre
  00h00 e 00h30 UTC (21h00 e 21h30 em São Paulo).
  - O fuso "00h30 a leste" ficava a poucos minutos do UTC, e o dia era o MESMO que o teste das 23h59 acabara de usar. O
    resultado era `duplicate key ... pedido_senha_dia_pkey`.
  - Caiu aqui às 00h01 UTC de 27/12 e no CI do PR 635 (parte 1 de 3) logo depois da meia-noite UTC.
- Correção: `fusoParaMarcar(..., "leste, no dia seguinte ao do UTC")` soma 24 h quando o dia não viraria. O PostgreSQL
  aceita fuso POSIX acima de 24 h.
  - Conferido no psql para 7 horários do UTC (00h00 a 23h59): sempre dá 00h30 do dia seguinte.
- Prova com o horário deslocado para 04h00, às 00h37 UTC: a regra antiga caiu com a chave repetida; a nova passou.

## O que ficou pendente
Nada.
