# 2026-12-30: os presentes do worker, uma conta por transação (e os testes das duas travas da fatura)

## Pedido (revisão do PR 752)
- L1: as duas travas da fatura do convênio sem teste (`loja-pagamento.ts`: a conferência que desiste e o "a devolver").
- L2: a rotina dos presentes tratava até 500 contas numa transação só: uma conta por transação, a mesma ordem das travas.

## Feito (branch `fix/presentes-uma-conta-por-vez`, migração 0210, nada publicado)
- L1: dois testes em `loja-convenio-travas.teste.ts`, com a mesma pausa forçada: a conferência do worker desistindo de um
  pedido com troca e convênio, e o Pix que chega depois do prazo ("a devolver"), cada um junto do cancelamento de outro
  pedido da mesma conta. Com as travas: nenhum impasse. Sabotagem de cada trava: impasse nas 4 rodadas.
- L2: `clube_presentes_candidatas` (lista, sem travar) e `clube_presente_sentimos_falta_dar` (uma conta, com a trava só
  dela); o worker (`darPresentesDoClube`) chama uma por conta, cada uma na sua transação; um erro numa conta não para as
  outras. Só do worker (`papeis-regras.ts` e a lista da gestão no `ensaio-local.sh`). O teste antigo da "volta de outro worker
  em andamento" virou "um erro numa conta não para as outras; dois workers dão uma vez".
- Medido: o cancelamento da mesma conta (com o ingrediente travado) esperava 1,68 s com a rotina antiga e 0,25 s com a nova
  (8 contas, pausa de 0,2 s por presente). Sabotagens: o worker numa transação só (vermelho) e sem o "erro não para" (vermelho).

## Lição
- A pausa forçada no banco (um gatilho só do teste) serve também para medir quanto tempo uma trava fica presa.
