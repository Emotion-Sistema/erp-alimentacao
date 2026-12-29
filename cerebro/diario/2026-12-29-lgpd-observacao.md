# 2026-12-29: LGPD, a observação do item e o pedido parado (pendências B4 e B5 da 0053)

- Assunto: itens 3a e 3c do grupo 5 (LGPD); decisão 0053 (adendo de 29/12, H33); migração 0177.
- Branch / PR: `fix/g5-lgpd-observacao`.

## O que foi pedido
- 3a (B4): a observação do item (`pedido_item.observacao`, texto livre do cliente) sai na anonimização, com a mesma regra e
  o mesmo prazo do contato; a 0177 troca as funções da 0137 e a volta devolve as da 0137 iguais.
- 3c (B5): o pedido parado (sem fim) também é anonimizado, 90 dias depois de criado (hipótese), com o prazo num lugar só, e
  nunca com pagamento em aberto ou em conferência.
- O 3b (`ip_resumo`) fica para depois (não mexer em `loja-pagamento.ts`).

## O que foi feito
- Migração 0177: `loja_pedido_anonimizavel` com o pedido parado e a guarda do pagamento; `loja_pedido_anonimizar` tira a
  observação dos itens; `loja_pedidos_anonimizar` acha também quem só tem observação a tirar (a regra é uma só: chama a
  `loja_pedido_anonimizavel`). Prazo em `loja_pedido_parado_prazo()` (90 dias).
- Achado: a observação também estava copiada no ticket da produção ("· Obs.: ..."). Sai junto
  (`producao_descricao_sem_observacao`); o gatilho do ticket aceita só essa troca, num pedido anonimizável.
- Os gatilhos do item (`pedido_item_trava`, `pedido_item_do_pedido_online`) aceitam só "tirar a observação" num pedido
  anonimizável (também o item já tirado da rodada aberta, para o worker não travar nele).
- Ajudantes novos fechados para a gestão e o worker (migração, `papeis-regras.ts` e `ensaio-local.sh`).
- Testes em `loja-acompanhar.teste.ts` (B4, B5, duas vezes, recusas do banco) e `migracao-0177.teste.ts`.
- Sabotagens (todas vermelhas, desfeitas): prazo de 89 dias; não tirar a observação do item; sem a guarda do pagamento em
  aberto; sem a exceção do item já tirado na trava.

## O que foi decidido (e por quê)
- "Pagamento em aberto ou em conferência" vale para todo pedido online; no parado, também o pago, o pagamento registrado
  não devolvido e o "pagar na entrega" (o dinheiro ou a cobrança existem e o pedido não terminou).
- Fora: a observação da comanda da mesa e do balcão (não é pedido online).

## Para o responsável
- H33 (90 dias para o pedido parado): APROVADA pelo responsável em 29/12/2026 ("Pode aprovar os 90 dias"). Registrada no
  adendo de 29/12 da 0053. Nada pendente dele neste assunto.

## Revisão do PR 694 (reprovado só por falta de testes; o código da 0177 estava certo)
- Juntada a `origin/main` por merge (0173, 0174 e 0179 entraram); as listas do `ensaio-local.sh` ficaram as da `main` mais os
  3 ajudantes, em ordem; conferidas contra o banco com todas as migrações. A 0179 não mexe no que a 0177 troca (a ordem não muda
  o banco: `migracoes-em-qualquer-ordem` verde).
- **B1:** um teste por guarda do dinheiro em aberto, cada pedido anonimizável sem ela: `incerto`, `estorno_pendente`,
  devolução `a_conferir` e Pix do caixa `aguardando` (CONCLUÍDOS há 91 dias); `pago` e pagamento registrado em casos
  separados, e "pagar na entrega" (PARADOS há 91 dias). Sabotagem: sem as 6 guardas de uma vez, os 6 casos ficaram vermelhos
  (com `expect.soft`, cada um aparece).
- **L1 (feito):** a loja apontava um pedido online para um pedido alheio (um balcão de 100 dias) e o worker o anonimizava.
  Gatilho novo na 0177: a loja só grava pedido online em pedido do canal delivery; o totem, só em pedido aberto pelo totem.
  Texto da 0053 corrigido ("estraga o próprio pedido" não era verdade). Sabotagem: sem o gatilho, a loja gravou (vermelho).
  Lição: no PL/pgSQL, a conferência de um papel em IF separado (o plano monta a consulta inteira e pede EXECUTE de tudo).
- **L2 (feito):** o corte no limite de 500 só tira o pedaço se o que sobrou for o começo da observação, do fim para o começo.
  Sabotagem: cortar sem conferir deixou o caso "com s" vermelho.
- **L3 (só anotado):** a gestão (`erp_app`) que tenta tirar a observação de um item enviado recebe "permission denied" (42501,
  a função ajudante é fechada para ela) em vez da mensagem da regra ("O item já foi enviado..."). É recusa do mesmo jeito.
- **L4 (pendência, para depois):** um pedido que o banco recusasse anonimizar faria a volta do worker falhar de hora em hora,
  sem aviso para a gerência (só no registro do worker). Anotado na 0053.

## Revisão do PR 694, 2ª rodada (aprovado sem bloqueador; leves feitos no mesmo branch, a 0177 ainda não está na main)
- Main juntada de novo (até 0181; nenhuma mexe no que a 0177 troca). Testes num PostgreSQL só meu (porta 5755).
- L1: o Pix vencido sem a resposta do provedor (0139) agora segura o contato enquanto o worker pergunta e por 30 dias depois
  do alerta "Pix não conferido" (decisão do coordenador); vale para concluído, parado e conta apagada. Teste: ainda
  perguntando e 29 dias, fica; 31 dias, sai. Os testes antigos do "Pix vencido" passaram a gravar a resposta do provedor.
- L2: teste do ramo do totem no gatilho novo (pedido alheio recusado; o que ele abre, aceito).
- L3: anotado na pendência L4 da 0053 (um pedido que muda no meio derruba a rodada inteira do worker).
- L4: o corte da descrição do ticket em 500 passou a ser por caractere de verdade (`descricaoDoTicket`), sem partir emoji.
- L5: corpo do PR atualizado.
- Depois da 2ª rodada (pedido do coordenador): a mesma guarda para o cartão online sem confirmação da operadora
  (`falhou`/`sem_confirmacao`, com alerta para a gerência): segura enquanto o sistema confere (`incerto`) e por 30 dias depois
  do alerta (a hora do alerta; encerramento de menos de 30 dias segura direto). Teste nos três momentos (concluído, parado,
  conta apagada), com um caso de worker atrasado (encerrada há 35 dias, alerta de 29). Sabotagens: sem a guarda e sem a
  busca do alerta, as duas vermelhas.
