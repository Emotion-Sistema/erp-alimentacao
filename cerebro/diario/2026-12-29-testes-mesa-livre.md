# 29/12/2026: mesa livre nos testes, uma ajuda só

- Assunto: o CI do PR 711 caiu no teste "L2 e L3" da 0175 porque as 11 mesas do mapa estavam todas com comanda aberta deixada
  por outros arquivos (banco de teste único, ordem sorteada; seed 1798558601432). A mesma fraqueza existia em
  `senha-impressa`, `acompanhe` e `senha-do-balcao` (cópias de `mesaLivre`).
- Branch / PR: `fix/testes-mesa-livre`.

## O que foi feito
- `mesaLivreDeTeste(db, { unidadeId, dosMeus })` em `packages/dominio/testes/apoio.ts`: procura uma mesa livre; sem nenhuma,
  libera a última do mapa sem pedido aberto do próprio arquivo, fechando as comandas que sobraram nela (o mesmo de
  pedidos-comanda, caixa-conta e mesa-qr). Só no banco de teste. As 3 cópias trocadas por ela.
- Prova: um `setupFiles` temporário (não commitado) abriu comanda nas 11 mesas antes de cada arquivo. Antes: 6 testes
  vermelhos (o mesmo `TypeError` e `expected undefined to be defined`). Depois: 29 de 29 verdes. Sem ocupar: 29 de 29.

## O que ficou pendente
- A cópia de `loja-convenio.teste.ts` está no PR 711 (em revisão); trocar por esta ajuda quando ele entrar na main.

## Skills usadas
Nenhuma específica (só testes).
