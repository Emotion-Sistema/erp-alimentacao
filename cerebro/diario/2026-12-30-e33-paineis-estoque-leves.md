# 30/12/2026: E33 Painéis, leves da 2ª revisão do PR 761 (Estoque)

- Branch `fix/paineis-estoque-leves`, da main (o 761 entrou). Sem migração.
- L1: com contagem aberta, para quem conta às cegas, a gaveta dos movimentos e a da sobra do item vêm vazias ("em contagem"),
  como o histórico do estoque.
- L2: os dias de estoque dividem o consumo pelos dias desde o primeiro consumo do item, até 28; a tela avisa "menos de 28
  dias de movimento". A loja recém-aberta já recebe o "acaba logo".
- L3: a tela diz que o alerta é mais completo em 7 dias ou no Mês.
- 0081: desempenho do Mês da 2ª revisão (4,8 a 5,6 s).
