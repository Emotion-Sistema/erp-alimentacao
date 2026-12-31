# 2026-12-31: o pedido, os avisos e o Clube só da própria conta (Segurança S8g)

- Assunto: achado da revisão do PR 797. A loja agia em nome de outro cliente só pelo número da conta: o pedido online (pontos,
  troca e presente do Clube), os avisos do pedido e quatro funções (carrinho do Clube, código de funcionário, cortesia).
- Branch: `fix/seg-s8g-pedido-da-conta` (sobre a S8e, que traz a `loja_sessao_da_conta_nesta_transacao`). Migração 0237.

## O que foi feito
- Gatilhos para `erp_loja` em `loja_pedido` (a sessão da conta) e `loja_aviso_inscricao` (o link e, na conta, a sessão); as
  quatro funções exigem a sessão da conta nesta transação.
- O código põe o segredo em cada caminho; a rota dos avisos passa o cookie.
- Adendo S8g na decisão 0059 e a ordem da 0237 na skill `publicar`.

## Testes
- `loja-pedido-da-propria-conta.teste.ts` (4) e `migracao-0237.teste.ts`. 9 sabotagens vermelhas.
- Na revisão do 797 entraram aqui o L1 (sessão nula recusada na entrada) e o L2 (texto do adendo). Os contadores
  (`limite_tentativa`, `limite_publico`) ficaram para a S8h (mexem no "Apagar a conta", que é de outro PR); as funções só de
  leitura sobre qualquer conta, para a S8i.
- 10 arquivos de teste das outras conferências passaram a pôr o segredo da conta (a loja comprometida deles o tem).

## Pendências
- PR depois da S8e (fila: S8e, S8g, S8f, S10a, S10b, S7b, S7c, S7d).
