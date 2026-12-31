# 31/12/2026: E30 PR 12, a tela dos Valores a receber e o cadastro das taxas (sem migração)

- `/financeiro/valores-a-receber`: aba Agenda (o que cai por dia e por forma, bruto, taxa e líquido; o sem taxa à parte e em
  destaque, nunca como zero, com o botão de cadastrar; o "calculando" em destaque; as faturas das empresas e a conta dos
  funcionários) e aba Taxas do cartão (lista padrão; gaveta com as versões; cada mudança é uma versão nova).
- A proteção do envio das outras telas do financeiro; a ajuda dos campos sem número de taxa que pareça real.
- Os avisos do recebível levam a esta tela (D83). L1: teste por força bruta das três cópias da regra (30 rodadas, semente
  fixa, sabotagem vermelha). L2: a leitura soma o período uma vez (GROUPING SETS).
