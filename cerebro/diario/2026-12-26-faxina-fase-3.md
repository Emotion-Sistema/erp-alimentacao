# 2026-12-26: faxina do código, fase 3 (as "talvez", 45 a 73)

- Pedido do responsável (26/12): 12 px em todas as telas; apagar as fotos antigas do layout; PR só de texto roda só o básico; fazer todas as "talvez".
- Trilhas em cópias próprias, revisor independente no que é dinheiro, estoque, área pública, servidor e portão do CI.

## Onde está cada item (18h55 UTC)
- **Na `main`:** (PRs 581 a 605) 45 (lista curta de pedidos abertos, migração 0149), 46, 47, 48, 50 e 53 (parte), 54 (passo A), 55, 56, 59, 60, 62, 63, 64, 66 (migração 0148),
  67, 68, 69, 70, 71, 72.
- **Em PR:** 609 (resto do 50 e do 53, e o 51).
- **Prontos e aprovados, esperando o PR 574** (mexe no `ci.yml`): 65 (`fix/faxina-65-ordem-das-migracoes`), PR só de texto (`fix/faxina-ci-so-texto`), 73 (`fix/faxina-73-preparo-repetido`, sai do
  anterior). Também esperam o 574: 52 e depois 61 (`rotas.ts`).
- **49, envio em lote** (`fix/faxina-49-envio-em-lote`): aprovado pelo revisor; juntando com o PR 600. Tempo com o estoque travado: de 50 a 68 para 14 a 17 ms por pedido.
- **57 e 58 (totem):** em construção, depois de conferir queda de internet com ponto gasto (562 e 567 foram escritos em separado).

## Decisões da coordenação (delegadas)
- 54: só o passo A. O passo B tiraria a recusa "O preço mudou agora", que é a única defesa do preço no pedido comum com Pix ou cartão.
- 66: saem 4 índices, não 5: sem o quinto, uma lista ficava mais lenta.
- 70: sem serviço sempre ligado, para cada chamada continuar num processo limpo.
- 72: tarefa com hora marcada pode começar até 30 s depois; tentativas de uma que falha ficam a 30 s uma da outra.

## Achados e consertos no caminho
- Cardápio online: a cada 60 s o cursor saía da observação e o texto do cliente se perdia (corrigido, PR 601).
- O revisor barrou duas versões: PR empilhado passava como "só texto"; servidor com restauração pendente ficava sem as chaves. Corrigidas.
- Teste do relógio falhava se o minuto virasse no meio (corrigido, PR 598).
- Anotado, não mudado: `quitarFatura` (convenios-fatura.ts), a 2ª leitura da chave repetida não confere de quem ela é; quase impossível.
- Anotado: `reservarRodada` grava a auditoria por outra conexão dentro da transação; nenhum aplicativo a chama hoje.
