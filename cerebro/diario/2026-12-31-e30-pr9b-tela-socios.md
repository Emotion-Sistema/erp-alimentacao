# 31/12/2026: E30 PR 9b, a tela do movimento dos sócios (sem migração)

- `/financeiro/socios` na lista padrão com gaveta: aporte, retirada e pró-labore com o sócio, o valor, o dia e a conta (ou a
  conta a pagar paga pelo sócio); totais por sócio e por tipo sem os estornados; lançar e estornar (motivo, uma vez só).
- Só `financeiro.socios` (sócios e programador) vê o item e a tela; administrador, financeiro e gerente não (e a API dá 403).
- A mesma proteção do envio das contas a pagar e das despesas fixas (pendência por operador e por tipo, 409 com código,
  Descartar com confirmação, resposta atrasada). Link "Ver o aporte do sócio" na gaveta da conta a pagar, só para os sócios.
- Escolhas reversíveis no adendo do PR 9b da 0079 (período em pílulas, visões, quais contas a pagar o sócio pode pagar).
