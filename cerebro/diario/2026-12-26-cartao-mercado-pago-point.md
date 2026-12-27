# 26/12/2026: o adaptador da Mercado Pago Point (tot-mp)

- Pedido: o adaptador real da porta `ProvedorCartaoPresencial` para a Mercado Pago Point, a maquininha escolhida pelo responsável.
  As respostas por escrito do Mercado Pago chegam depois do fim de semana. Até lá, só a documentação oficial (PR 628) e hipóteses
  H250 a H259 (adendo na 0066).
- Branch `feat/cartao-mercado-pago-point`, migração **0165**. A porta e o contrato são os da T5-2a (`feat/totem-cartao-motor`,
  merge sem rebase). Não mexi na porta, no motor nem em apps/totem.
- O que entrou:
  - o adaptador (`cartao-presencial-mercado-pago.ts`);
  - a 0165: referência → order_id, os envios e recusas certas, as devoluções;
  - a rota pública `/api/cartao-presencial/aviso/[provedor]` na gestão, com o dublê do tratador do motor;
  - a conferência da configuração na partida da gestão;
  - o servidor da Mercado Pago falso para os testes.
- Achados:
  - a Mercado Pago não consulta pela nossa referência, por isso o `order_id` fica guardado;
  - a assinatura do aviso não cobre o corpo, por isso a decisão vem sempre da consulta;
  - se a resposta da criação se perder, o aviso autêntico liga a ordem à cobrança.
- Defeito achado pelo teste e corrigido: no teste do tempo esgotado, a ordem era criada no falso depois que o adaptador desistia
  e ocupava o terminal do teste seguinte. Agora esse teste usa um terminal só dele.
- Sabotagens feitas, todas vermelhas: sem a assinatura, `action_required` aprovando, chave aleatória.
- Depois do merge da T5-2a, que agora traz o `tratarAvisoCartaoPresencial`:
  - a rota foi ligada a ele;
  - entrou o teste de ponta a ponta;
  - o totem passou a usar quatro funções estreitas da 0165 (B4), que estão em FUNCOES_DO_TOTEM e no ensaio-local.sh.
- O CI achou o teste da 0149, que passava pela migração errada: a volta da 0161 desistia antes da dela. Corrigi o teste.
  Também achou o gatilho adiado novo da 0161 no senha-do-dia; isso é da T5-2a e avisei o coordenador.
- Falta:
  - o "ok" nas H250 a H259;
  - as respostas do Mercado Pago;
  - a credencial no cofre, só quando for ligar.
- Revisão do PR 630 (aprovado, sem bloqueadores). Os leves foram feitos no mesmo PR, com as hipóteses H260 a H262:
  - L1: testes do cancelamento incerto (500 e tempo esgotado), em que a ordem continua esperando;
  - L2: a assinatura conferida com texto e HMAC literais, calculados com o openssl;
  - L3 (H260): uma ordem `refunded` sem pedido de devolução nosso vira "conferir" e nunca vai para a cozinha. O pedido fica
    gravado antes do `/refund`, numa tabela nova da 0165. A pergunta 10 entrou na mensagem à Mercado Pago;
  - L4: o risco do token da conta inteira no servidor do totem está registrado como decisão antes do T5-2c (pergunta 11).
    O segredo do aviso só é exigido na gestão;
  - L5 e L6: o texto da H254 corrigido e o efeito da H256 na regra "pago depois de vencer" escrito;
  - L7 (H261): o número da ordem normalizado num lugar só;
  - L8: `cartao_presencial_mp_linha` virou VOLATILE e a H262 registra o `refunds[]` da resposta 201.
- 2ª revisão (re-aprovado). Os leves novos foram feitos e a main foi juntada (c7f029e6):
  - L9: o número gravado é comparado na forma normalizada. O teste usa números em minúsculas na criação e no aviso;
  - L10: a chave de devolução já pedida para outro pagamento é recusada;
  - L11: o texto da janela da H256 foi corrigido (até alguns segundos; inofensivo);
  - L12: a citação "via API, activity, or terminal" foi conferida na página "Situações" em 27/12, com o link.
  - Sabotagens de L9 e L10, todas vermelhas.
- 27/12: o CI do 630 caiu depois do merge da main. O PR 656 (T5-2b, H291) passou a guardar o número da maquininha em maiúsculas,
  e o teste de ponta a ponta sorteava o serial com minúsculas. A causa foi corrigida em três pontos:
  - o teste passa o terminal pela mesma `maquininhaNormalizada` que a gestão usa, sem maiúsculas escritas à mão;
  - o adaptador compara o `terminal_id` da Mercado Pago normalizado dos dois lados, com `mesmoTerminalMp` (H261 com a H291). Tem teste
    com o falso devolvendo o terminal em minúsculas, e a sabotagem ficou vermelha;
  - só esse teste sorteava o serial; os outros usam números fixos em maiúsculas.
