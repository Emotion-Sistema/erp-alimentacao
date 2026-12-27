# 2026-12-26: o teste "fora do horário" do carrinho dependia da hora em que rodava

- Assunto da sessão: a main ficou vermelha (5fdce38f, Testes parte 3). Falhou `carrinho-nos-dois-canais.teste.ts`, no teste
  "fora do horário...", rodado às 23h20 de São Paulo.
- Branch / PR: fix/teste-carrinho-horario (só teste; a regra de horário não mudou).

## O que foi encontrado
- Recebido: "Fora do horário agora." no lugar de "Fora do horário agora. Volta às 00:06.".
- A regra `situacao_de_venda` (migração 0010) só promete a hora em que a pausa acaba se ela acabar antes do fim do dia da
  loja ("se ainda abre hoje"). Os testes abrem a loja das 00h às 24h. A pausa de 45 min criada depois das 23h15 da loja
  acaba depois da meia-noite, e a hora some.
- Isso é a regra funcionando como foi decidida, não um defeito: com o horário real (último pedido às 23h, fecha às 23h30),
  uma pausa que passa do fechamento também não promete hora.
- Repetido aqui às 23h36 de São Paulo: o teste caiu do mesmo jeito ("Volta às 00:21").

## O que foi feito
- Só enquanto o teste dura, a unidade passa a um fuso de verdade (o PostgreSQL e o Intl do Node conhecem) em que agora é
  entre 6h e 18h. O fuso de verdade volta no `finally`.
- A lista tem 7 fusos espalhados (Kiritimati, Tóquio, Calcutá, Berlim, São Paulo, Chicago, Honolulu).
  - Conferido de 5 em 5 minutos, num dia de inverno e num de verão: sempre há um deles nessa faixa.
  - Os 7 existem no PostgreSQL.
- Às 23h37 de São Paulo, com a correção: os 6 testes do arquivo passaram.

## O que ficou pendente
- Outra falha da mesma main, que não é deste assunto: `acompanhe.teste.ts` (Testes parte 2), "sem senha do dia (... o
  balcão antes do gatilho do PR 1)...", recebeu um link.
  - O PR 627 supõe que o balcão sem `darSenha` fica sem senha. O PR 624 (0155), juntado depois, dá a senha ao balcão no
    1º envio à cozinha.
  - É uma junção dos dois PRs, não a hora. Ficou para o coordenador.
