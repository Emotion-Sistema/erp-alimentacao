# 29/12/2026: a loja pública não marca a conta paga sozinha (migração 0175)

- Assunto da sessão: recomendação de segurança pendente ("a loja ainda marca pago sozinha; tirar isso por função do sistema").
- Branch / PR: `fix/loja-nao-marca-pago` (PR no relatório do coordenador).

## O que foi pedido
Confirmar se o papel `erp_loja` ainda consegue gravar "pago" e, se sim, fechar pelo banco com função estreita.

## O que foi feito
- Diagnóstico: o "pago" da cobrança online já estava fechado desde a 0132 (gatilho `loja_pagamento_a_loja_nao_confirma`), e o
  Pago de caixa desde a 0077. O que sobrava: a loja INSERIA direto em `pedido_conta_evento` ("quitada" = conta paga) em qualquer
  pedido, e "reaberta" em pedido pago. Provado com teste na main antes da correção (a inserção no pedido de balcão passou).
- Migração 0175: tira a inserção da loja nessa tabela (a leitura fica) e cria `loja_conta_quitada_na_fatura` (SECURITY DEFINER,
  só da loja), usada só no resto zero do convênio (`loja-pagamento.ts`). Listas em `papeis-regras.ts`, `ensaio-local.sh` e
  `loja-papel.teste.ts`. Adendo na decisão 0059.

## O que foi decidido (e por quê)
- Função estreita em vez de gatilho: a loja não tem mais o poder de inserir; o banco decide o valor e o autor.
- Números: 0173 é do PR 684; 0174 pode estar reservada; usei 0175 (livre na main e nos PRs abertos em 29/12).

## Revisão do PR 691 (reprovado com 1 bloqueador; corrigido no mesmo PR)
- B1: a função travava e depois conferia, o que só vale em READ COMMITTED; em REPEATABLE READ a loja comprometida gravava
  `quitada,quitada` ou a conta paga de um pedido cancelado. Agora recusa fora de READ COMMITTED (como 0079/0080).
- L1: teste de duas conexões sobrepostas (uma aceita, a outra espera a trava e é recusada). L2: recusas da mesa, balcão,
  convênio parcial, cancelado e totem (o banco nem deixa montar totem com fatura, regra loja_pedido_do_totem). L3: a função
  confere a unidade (pedido da `site_unidade` e convênio da mesma unidade). L4: ordem da publicação na skill `publicar` e
  na 0059 (loja antiga + banco novo: o resto zero falha sem gravar nada; risco aceito na homologação).
- Sabotagens: sem o isolamento (B1 vermelho), sem a trava (L1 vermelho), sem a unidade (L3 vermelho); desfeitas.
- Para montar as sondas, o teste apaga a conta paga do resto zero só no banco de teste, sem gatilhos (como pedidoPagoDeTeste).

- 2ª rodada (aprovada com 2 leves): main juntada (0178: `clube_pontos_algum_vencido` na lista da loja, sem SECURITY
  DEFINER); casos e sabotagens para rodada não enviada, pedido encerrado, cobrança online aberta e pagar na entrega. Testes
  num PostgreSQL só meu (outra porta), por causa dos papéis compartilhados.

## O que ficou pendente
Nada desta correção. O revisor deve olhar as condições da função (resto zero) e se algum outro papel público insere em tabela
que decide "pago" (o totem não insere em `pedido_conta_evento`).

## O que deu errado ou surpreendeu
A nota antiga citava "0076"; não havia texto igual no cérebro. O furo real estava na tabela da conta paga, não na cobrança.

## Skills usadas / skill que valeria criar
`migracao-segura`, `matriz-de-permissoes` (nenhum cargo mudou; o Pago do caixa segue exclusivo do caixa e do Programador).
