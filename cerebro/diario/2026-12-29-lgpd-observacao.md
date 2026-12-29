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
