# 27/12/2026: Totem T5-2c, o cartão na tela do totem (branch feat/totem-cartao-na-tela)

- Pré-requisito da revisão do PR 645: a última cobrança do totem considera todas as formas e diz a forma; o cartão na maquininha
  volta com a frase do bloqueio. A situação e o cancelar do Pix só aceitam o Pix; os do cartão, só o cartão (L2). O teste antigo
  (totem-cartao.teste.ts, "a do cartão não volta") foi invertido, mais (a) Pix pago e depois cartão aberto, (b) Pagar do Pix
  recusado com o cartão aberto, (c) reinício com o cartão na maquininha.
- Tela: botão "Cartão" ligado só com maquininha e provedor (o cardápio diz `loja.cartao`); `app/telas/Cartao.tsx` (espera e fim);
  o mesmo Pagar, consulta, encerrar e retomada de `app/partes/pix.ts`, agora com a forma. A porta única ganhou "bloquear".
- Rotas novas em `servidor/rotas-cartao.ts`; o provedor do cartão em `servidor/cartao.ts`.
- H297 (pedido do coordenador, caminho 2 da 0066): o servidor do totem nunca tem a credencial da Mercado Pago. Só o simulador é
  montado nele; com a credencial no ambiente, não sobe. O trajeto pelo worker ou pela gestão (com a espera medida) fica para a
  T5-2c parte 2. Até lá, com `mercado_pago_point`, o totem fica só com o Pix.
- Sem migração. Hipóteses H297 a H304 na 0066. Sabotagens: 9, todas vermelhas e desfeitas.
- Lição: `git checkout -- arquivo` para desfazer sabotagem só depois de fazer o commit do que está pronto (perdi uma vez o arquivo
  novo e refiz).
- Pendência: a homologação não tem `ERP_CARTAO_PRESENCIAL_PROVEDOR` no servidor do totem (o cartão não aparece lá até alguém pôr
  `simulador`).
