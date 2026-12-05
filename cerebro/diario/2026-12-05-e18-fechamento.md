# 05/12/2026: E18 parte 1, conferência do fechamento

- Pedido: "Comece E18". Plano em 4 partes (decisão 0039).
- Decisões do responsável usadas: só gerente para cima vê valores do dia; fechamento cego; supervisor fica no
  caixa (segunda contagem do gerente no envelope, parte 2); sem foto da maquininha nem câmera; Pix e cartão
  integrados depois (E19 e maquininha).
- Hipóteses: tolerância R$ 2,00 (pergunta 19); gerente geral vê fechamentos e não o financeiro do mês (pergunta 20).
- Feito: migração 0048, `caixa-fechamento.ts`, tela Fechamentos do caixa, tolerância em Ajustes do caixa,
  alertas persistentes, evento outbox para a E21. Revisor aprovou com ressalvas; corrigidas as importantes.
- Testes: 1094 de unidade verdes; tela caixa, cascas e cargos verdes.
