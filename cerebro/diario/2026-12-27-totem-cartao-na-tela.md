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
- Revisão do PR 660 (reprovado com B1 a B3 e L1 a L5), corrigida no mesmo PR: o cartão perdido e pago vira a cobrança do aparelho
  (a senha aparece); "nada foi cobrado" só depois de perguntar à maquininha e nunca depois de um cartão sem confirmação; a chave
  repetida com outro total não devolve a cobrança velha (Pix e cartão; o Pix já tinha o defeito na main); o cartão recusado com Pix
  aberto. Mais 9 sabotagens, todas vermelhas. O servidor imitado das telas ganhou as rotas do cartão.
- Re-revisão do PR 660 (B2 resto, B4, L6, L7), corrigida no mesmo PR: o cartão perdido sem confirmação nunca vira "nada
  cobrado"; o Recomeçar espera o Pagar a caminho; a chave do cartão perdido fica 60 s (H305); aviso do Recomeçar em qualquer
  tela; "nesta tentativa". Juntei a main com os PRs 662, 664, 665, 666 e 667 (conflitos na fonte, no servidor imitado e na 0066).
- 27/12 (PR de seguimento do 660, branch fix/totem-cartao-l11-l12): um 5xx do proxy no "Pagar com cartão" mantém a janela de 60 s (L11); a retomada no descanso não passa o "sem confirmação" de quem já foi para a próxima pessoa (L12, opção b).
