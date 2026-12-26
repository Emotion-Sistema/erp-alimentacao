# 2026-12-26: faxina do código, fase 3 (as "talvez", 45 a 73; terminada)

- Pedido do responsável (26/12): 12 px em todas as telas; apagar as fotos antigas do layout; PR só de texto roda só o básico; fazer todas as "talvez".
- Trilhas em cópias próprias, revisor independente no que é dinheiro, estoque, área pública, servidor e portão do CI.

## Onde está cada item (fim, 26/12)
Tudo na `main`, do PR 581 em diante: 45 (589, migração 0149), 46 (581), 47 (584), 48 (582), 49 (621), 50 (585 e 609), 51 (609), 52 e 61 (619), 53 (583 e 609), 54 passo A (588),
55 e o conserto da observação (601), 56 (591), 57 e 58 (632), 59 (596), 60 e 62 (602), 63 (603), 64 (586), 65 (615), 66 (587, migração 0148), 67 (599 e 605),
68 (605), 69 (592), 70 (593), 71 (597), 72 (595), 73 (617) e PR só de texto (614).

## Medidas que valem lembrar
- Envio à cozinha com 3 lanches e 13 insumos: estoque travado de 51 a 71 para 12 a 17 ms; 40 envios, 10 juntos: de cerca de 3 s para menos de 1 s. Com 1 insumo,
  igual. Na disputa pesada por um mesmo item, o ganho não se confirmou.
- Com 82 mil pedidos: lista do atendente de 35 para 3 ms, do caixa de 29 para 3,6, mesas de 28 para 2,5.
- Caixa com 2 anos de dados: resumo do dia de 30 para 7 ms, consumo do mês de 115 para 26, aviso das contas de 81 para 8.

## Decisões da coordenação (delegadas)
- 54: só o passo A. O passo B tiraria a recusa "O preço mudou agora", que é a única defesa do preço no pedido comum com Pix ou cartão.
- 66: saem 4 índices, não 5: sem o quinto, uma lista ficava mais lenta.
- 70: sem serviço sempre ligado, para cada chamada continuar num processo limpo.
- 72: tarefa com hora marcada pode começar até 30 s depois; tentativas de uma que falha ficam a 30 s uma da outra.

## Achados e consertos no caminho
- **Totem, seis defeitos** (PR 631) no encontro do PR 562 com o 567 (prêmio que ficava marcado para a próxima conta, "Gerar novo Pix" que não fazia nada ou cobrava o preço cheio
  sem mostrar antes, números de confirmação atrasados, pontos presos por 15 min, recusa que se repetia com preço mudado). Nenhum ponto gasto em dobro, nenhuma segunda cobrança.
- Cardápio online: a cada 60 s o cursor saía da observação e o texto do cliente se perdia.
- O revisor barrou duas versões: PR empilhado passava como "só texto"; servidor com restauração pendente ficava sem as chaves.
- Testes que falhavam por acaso: relógio na virada do minuto (598).
- Anotado, não mudado: `quitarFatura` (convenios-fatura.ts), a 2ª leitura da chave repetida não confere de quem ela é; `reservarRodada` grava a auditoria por outra
  conexão dentro da transação (nenhum aplicativo a chama hoje).

## Lição
Duas mudanças de dinheiro feitas em separado no mesmo lugar precisam de conferência depois de juntas: cada uma estava certa sozinha.
