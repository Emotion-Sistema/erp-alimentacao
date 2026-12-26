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
