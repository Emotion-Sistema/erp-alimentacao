# 29/12/2026: G2, pagamento online preso (itens 12 e 3b do levantamento)

Branch `fix/g2-pagamento-online-preso`, migração 0195.

- **Item 12 (PR 461, pendências 3 e 4):** a conferência do worker conta os erros de cada pagamento em aberto
  (`loja_pagamento_erro`) e, no 10º, desiste uma vez: "falhou / sem_confirmacao", reserva solta, pedido cancelado, alerta
  "Pagamento online não conferido" para a gerência. O Pix desistido segue na janela das encerradas (pago depois com dados
  certos vai para a devolução sozinho), sem repetir o "Pix não conferido". Os presos em "gerando" vão pela última conferência.
  Decisão 0057, atualização de 29/12.
- **Item 3b (LGPD B4):** `ip_resumo` com HMAC e chave própria da loja (`ERP_CHAVE_IP_LOJA`). Sem chave: de mentira nos testes;
  na produção a loja não sobe; nos outros ambientes não grava resumo. Infra da homologação já cria e passa a chave. Decisão
  0053, atualização de 29/12.
- Acréscimo do coordenador: o Pix de provedor que não está mais ligado no worker encerra (vencido) e alerta uma vez (encerrado
  sem resposta), marcando `sem_resposta_em`; assim a 0177 libera o contato 30 dias depois. Sem migração nova.
- Pendência para a E23: `infra/producao/` precisa passar `ERP_CHAVE_IP_LOJA` à loja.
- Testes contra PostgreSQL próprio (porta 5797), 7 sabotagens vermelhas (contagem, desistência dupla na corrida, ordem dos
  presos, marca do Pix, resumo sem sal, provedor desligado: sem o laço e sem as encerradas).

## Revisão do PR 719 (reprovado: 1 bloqueante e 9 leves), corrigido no mesmo branch
- B1: a desistência não vale para o totem (H270); teste e sabotagem no totem-pago-sem-confirmacao.
- L1: cartão no limite vai para incerto e segue até o prazo da dúvida. L2: textos e motivo pela forma (Pix/cartão) e canal.
- L3: só erros seguidos do provedor (inválida ou sem resposta); resposta válida zera; erro de banco não conta.
- L4: sem Pix ligado (ou nome desconhecido) nada é "de outro provedor"; só provedor conhecido e diferente.
- L5: a 0195 muda a regra da 0177 (Pix desistido segura 30 dias), com a volta exata. L6: lock_timeout. L7: permissão por coluna
  (só o worker). L8: o ensaio confere que gestão, worker e totem não recebem a chave do IP. L9: teste da partida da loja.
- 11 sabotagens vermelhas (B1, L1, L2, L3 x2, L4, corrida, L5, L9, ordem dos presos, IP sem sal).

## 2ª revisão do PR 719 (reprovado: B2 e N1 a N4)
- B2: "sem resposta" não conta mais (só o "paga" inválido); teste do cenário do revisor (10 voltas sem resposta e o aviso
  assinado depois: pago, 1 baixa, 1 ticket) e sabotagem.
- N1: só liga provedor da lista; teste liga a lista a provedorPixDoAmbiente. N2: Pix desligado: registro de hora em hora e um
  alerta por episódio. N3: anotado na 0057. N4: uma contagem por consulta (janela de 20 s), teste com dois workers.
