# 2026-12-31: a loja só encerra a sessão da conta do próprio cliente (Segurança S8d)

- Assunto: achado da revisão do PR 778. A loja encerrava a sessão de outro cliente (com a hora no passado) e, com isso, o alerta
  de alergia dele sumia do item da mesa, mesmo já na cozinha.
- Branch: `fix/seg-s8d-sessao-do-cliente`. Migração 0226 (livre).

## O que foi feito
- Migração 0226: `cliente_sessao_so_encerra_com_o_segredo` (só `erp_loja`): o segredo de uma sessão da mesma conta nesta
  transação, e a hora do fim do banco.
- Código: o segredo na transação em sair deste aparelho, sair de todos e na sessão anterior ao entrar de novo.

## Testes
- `loja-sessao-so-com-o-segredo.teste.ts` (6), o teste da mesa em `clube-mesa.teste.ts` e `migracao-0226.teste.ts`.
- 7 sabotagens vermelhas.

## Pendências
- PR depois do S8c. Implantação: a loja nova sobe junto (nota na skill `publicar`).
