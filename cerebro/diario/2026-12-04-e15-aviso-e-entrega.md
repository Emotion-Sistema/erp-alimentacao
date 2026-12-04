# 2026-12-04: E15 aviso e entrega

- Assunto da sessão: E15 (RC-10 critérios 4 e 5; RC-17)
- Branch / PR: parte 1 `feat/e15-aviso` (PR 194, junto); parte 2 `feat/e15-historico-pr` (PR 195)

## O que foi pedido
"Faça a E15 completa".

## O que foi feito
- Parte 1 (migração 0041, só inserção): como o cliente quer receber, aviso de retirada ao atendente, Peguei (60 s e sobe para todos), Entregue, faixa fixa no aparelho, Entregue na comanda.
- Parte 2: `packages/dominio/src/pedidos-historico.ts` (buscarPedidos, opcoesDaBusca, linhaDoTempo); telas `/historico` e `/historico/<número>`; Imprimir e planilha CSV.
- Testes: 1000 testes contra PostgreSQL verdes (inclui recusa de alterar registro antigo, critério 2); `historico.spec.ts`; bateria de telas completa.

## O que foi decidido (e por quê)
Decisão 0036 (itens 1 a 15). Gestão → Histórico exige `pedidos.cancelar` (supervisor, gerente, dono, admin); o caixa abre pelo app dele, para continuar entrando direto no Caixa.

## Aprendizados
- `SELECT id::text AS id ... ORDER BY id` ordena como texto: sempre qualificar (`ORDER BY e.id`). Era a causa de um teste instável.
- O hook bloqueia push forçado: depois de juntar por squash, refazer a branch com outro nome.

## Pendências
Filtros de caixa, pagamento e Pago (E17); motoboy (delivery); ajustar os 60 s pela tela.
