# 2026-12-29: boas-vindas do Clube no Pago do caixa do pagar na entrega (migração 0201)

## Pedido
- Decidido pelo responsável (29/12): o Pago do caixa no pagar na entrega também dá o presente de boas-vindas, como o online.
- Coordenador (29/12): sem retroativo (H209); "primeiro pedido" = o primeiro enviado à cozinha (H210). Registrado na 0072.

## Feito (branch `feat/clube-boas-vindas-na-entrega`, migração 0201, nada publicado)
- `clube_boas_vindas_vez(conta, pedido, desde)` e a marca `clube_boas_vindas_adiada` (ver abaixo, "Ganha no próximo"). Usadas
  no online (`loja_pagamento_presente_boas_vindas`), no gatilho novo `pedido_conta_evento_boas_vindas_na_entrega` (no
  "quitada", com o Pago do caixa de pé; autor o caixa) e na conferência do extrato.
- Testes em `entregas-na-entrega.teste.ts` (5) e `migracao-0201.teste.ts`. Sabotagens: "antes" vira "qualquer outro"
  (vermelho no caso em aberto + online); a conferência sem o Pago do caixa (4 vermelhos).

## Lição
- A regra antiga era "nenhum outro pedido enviado", que no online é igual a "nenhum antes"; no pagar na entrega (enviado no
  "Pagar", pago depois) não é: um pedido feito no meio tempo tirava o presente do primeiro. Por isso a regra comum.
- Testes pesados (membro pela loja, motoboy, caixa) com a máquina em carga 37: 14 s cada; ganharam 90 s de limite.

## Aberto
- Número: a 0198 era do PR 715 (segurança da loja); o coordenador trocou para a 0201.

## Revisão do PR 737 (aprovado sem bloqueador; L1 a L4 no mesmo branch)
- L1: a conferência do extrato exige o caixa que marcou Pago como autor das boas-vindas (como no ganho). Teste: o gerente
  como autor é recusado. Sabotagem (sem o autor): vermelho.
- L2: o texto das boas-vindas para o cliente vale para o pagar na entrega; versão das regras dos prêmios 2026-12-29 (resumo
  novo no teste). Anotado na 0072 que o dossiê jurídico precisa do texto novo.
- L3: o responsável decidiu o caso de canto: "Ganha no próximo". A marca de adiado guarda o motivo (só nasce com a 0201 e com o
  presente ligado: sem retroativo, H54 e H209). Testes do caso de canto e da marca; sabotagens nos dois sentidos.
- L4: corrida entre o Pago do caixa e a confirmação de um online da mesma conta: um presente só.
- Lição: o servidor PostgreSQL "próprio" na porta 5744 era de outro agente (a porta estava ocupada e o initdb não subiu); criei
  um banco lá por engano e apaguei pelo nome. Conferir a porta livre ANTES de subir o servidor.

## Revisão 2 do PR 737 (aprovado; L1 a L4 com decisões do coordenador, autorizado pelo responsável)
- L1: a janela entre a vez e a marca: `clube_boas_vindas_decidir` decide de novo na mesma transação quando a marca é recusada.
  Teste com pausa forçada no banco (um gatilho só do teste, antes da conferência) e o anterior cancelado no meio. Lição: o
  cancelamento com devolução ao estoque esperava a confirmação (as linhas do estoque); no teste, sem devolver material.
- L2: a marca ganhou o motivo: `presente_de_pe` (pago com o presente de outro de pé; o próximo ganha depois que ele sair).
- L3: `convenio` (o pago inteiro pela empresa não segura), gravado no "quitada" do resto zero; sem mexer no convênio.
- L4: o dossiê jurídico com o texto novo.
- Sabotagens: sem a nova tentativa, sem a marca do presente de pé, sem a marca do convênio (vermelhos).
