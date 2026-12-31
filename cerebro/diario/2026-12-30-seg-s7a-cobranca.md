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

## Revisão do PR 773 (reprovado no head 46fe2c85; corrigido na própria 0215)
- **B1:** a loja ainda cancelava o pedido de outro cliente por `pedido_fim` (um INSERT, vários pedidos), com a cobrança
  esperando. Gatilho novo `loja_pedido_fim_sem_cobranca_aberta`: recusa o fim com cobrança em "criando" ou "aguardando". Testes
  com Pix, cartão e vários pedidos de uma vez; 2 sabotagens vermelhas.
- **Outros caminhos (sondagem):** aceitos e fora deste PR, para o coordenador decidir: `pedido_item_para_quem` no item de outro
  (a marcação de alergia), `cliente_conta_fim` (apaga a conta de outro), `cliente_funcionario_fim` (tira o desconto de outro),
  `mesa_sessao_evento` "encerrou"/"removida" na mesa de outro; `clube_membro_fim` e `cliente_convenio_fim` sem gatilho (não
  provados). O resto já era recusado. Lista no adendo da 0059.
- **L1:** a skill `publicar` diz que a loja nova sobe junto com a 0215 e como voltar (a volta da 0215, não o `migrar` antigo);
  a 0211 e a 0213 não têm esse efeito. **L2:** limite de entrar na conta da vítima no adendo. **L3:** comentário de
  `pedirConferencia` no lugar.

## Pendências
- S7b (reposição), S7c (UPDATE por coluna) e S7d (alarme de sequência), um PR por vez.

## Revisão do PR 773, 2ª rodada (aprovado e juntado; 2 leves em texto, PR só de docs)
- **L1:** a volta da 0215 na skill `publicar` não funcionava (`reverterUltima` recusa com `NODE_ENV=production` e desfaz sempre
  a de número mais alto; a 0219 já está na frente). Agora: o `.down.sql` da 0215 como `erp_dono` e a linha `0215` apagada de
  `migracao_aplicada`, numa transação só, pelo `psql` do contêiner do banco. Ensaiado num PostgreSQL de sessão com a versão de
  hoje (0215 e 0219): sai só a 0215; com erro no meio, nada muda; o `migrar` seguinte aplica a 0215 de novo.
- **L2:** o limite "entrar na conta da vítima" na 0059: a própria loja invadida, com o e-mail, gera o código e entra (o M1 da
  revisão do PR 470, ainda aberto).
