# 2026-12-30: a loja só muda a cobrança do próprio cliente (Segurança S7a)

- Assunto: o limite L3 da S4. A loja invadida encerrava a cobrança de outro cliente? Primeiro testar e contar; depois fechar no
  banco. Pagamento.
- Branch / PR: `fix/seg-s7-cobranca-e-reposicao`, da main com a S6. Migração 0215 (reservada; livre). A S7 foi dividida em 4 PRs
  (uma regra crítica por PR): S7a (cobrança, 0215), S7b (reposição, 0216), S7c (UPDATE por coluna, 0217) e S7d (alarme de
  sequência, sem migração).

## O teste (contado ao maestro)
Sim, encerrava. O `UPDATE loja_pagamento SET estado = 'falhou'` no Pix de outro cliente passou. Com isso a reserva foi solta e o
pedido cancelado. O cliente pagou, e o pedido não foi para a cozinha. Com a conferência das encerradas (o intervalo dela zerado
no teste), o worker cria a devolução, então o dinheiro volta; só o pedido se perde.

## O que foi feito
- Migração 0215: o gatilho `loja_pagamento_so_do_proprio_link`. A loja só muda o estado, o motivo, o fim, o txid, o copia e
  cola e a validade com o segredo do link daquele pedido posto nesta transação (o banco confere o sha256).
- Código: `comOLinkDoCliente` no "Pagar" (o Pix gerado, o Pix não gerado, o cartão recusado, o processando e o incerto);
  `encerrarSemPagamento` ganhou o parâmetro do link.
- Achado ao montar os testes: a loja inseria um link seu em qualquer pedido e, com ele, passava pela regra. Agora o link só nasce
  do pedido gravado nesta transação, da chave do carrinho desta transação (o "Pagar" repetido) ou da sessão da conta desta
  transação (o "Acompanhar" da conta). Gatilho `loja_pedido_link_so_para_o_proprio`.

## Testes
- Novos: `loja-cobranca-so-do-proprio.teste.ts` (7) e `migracao-0215.teste.ts`. Ajustados: os encerramentos pela loja no
  `loja-estoque-so-da-propria-baixa` e no `loja-convenio` passam o link.
- 9 sabotagens, todas vermelhas. Ajustados também: `loja-pago-so-provedor` e `loja-preco-revisao`.

- O CI do head 8cea4bd3 caiu em `sangria-cega` (não é da S7a): o teste procurava "de R$ 30,00" no painel do gerente e achava os
  alertas de Pix de R$ 30,00 de outros arquivos, conforme a ordem sorteada. Agora procura a frase da diferença ("falta/sobra de
  R$ 30,00", como o caixa escreve).

## Pendências
- S7b (reposição), S7c (UPDATE por coluna) e S7d (alarme de sequência), um PR por vez.
