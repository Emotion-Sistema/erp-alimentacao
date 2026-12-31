# 2026-12-30: a loja só marca "para quem" no item do próprio pedido (Segurança S8a)

- Assunto: o primeiro dos 5 caminhos aceitos na sondagem da revisão do PR 773 (série S8, um PR por regra, antes do S7b, S7c e
  S7d). A loja gravava `pedido_item_para_quem` 'outra' no item do pedido de outro cliente: o alerta de alergia não ia para a
  cozinha.
- Branch: `fix/seg-s8a-alergia`, da main. Migração 0221 (livre em todos os branches; a 0219 é do E30 PR 8).

## O que foi feito
- Migração 0221: gatilho `pedido_item_para_quem_so_do_proprio` (só `erp_loja`): a escolha só no item de um `loja_pedido`
  gravado nesta transação (o "Pagar"). A mesa segue pelas funções do banco.

## Testes
- `clube-alergias.teste.ts`: o ataque (membro que registra a alergia antes de pagar; recusado e o alerta aparece) e vários itens
  de dois clientes num INSERT só. `migracao-0221.teste.ts`.
- 2 sabotagens vermelhas. Clube, mesa, cliente, loja-pagamento e papéis: 26 arquivos, 500 testes, verdes.

## Pendências
- PR só depois que o 773 entrar (juntar a main e resolver o adendo da 0059).
- Depois: S8b (0222, fins de vínculo de outro cliente), S8c (0223, mesa), e então S7b, S7c e S7d.
