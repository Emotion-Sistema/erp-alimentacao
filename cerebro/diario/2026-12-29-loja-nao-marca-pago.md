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

## O que ficou pendente
Nada desta correção. O revisor deve olhar as condições da função (resto zero) e se algum outro papel público insere em tabela
que decide "pago" (o totem não insere em `pedido_conta_evento`).

## O que deu errado ou surpreendeu
A nota antiga citava "0076"; não havia texto igual no cérebro. O furo real estava na tabela da conta paga, não na cobrança.

## Skills usadas / skill que valeria criar
`migracao-segura`, `matriz-de-permissoes` (nenhum cargo mudou; o Pago do caixa segue exclusivo do caixa e do Programador).
