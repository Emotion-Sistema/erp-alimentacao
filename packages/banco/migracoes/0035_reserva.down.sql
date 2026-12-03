-- Desfaz a 0035 (DESTRUTIVA). Apaga o histórico das reservas (o estoque não muda: reserva não mexe no
-- saldo físico). NÃO rodar em produção depois que houver pedido de verdade.
DROP TABLE IF EXISTS estoque_reserva_fim;
DROP TABLE IF EXISTS estoque_reserva_linha;
DROP TABLE IF EXISTS estoque_reserva;
DROP FUNCTION IF EXISTS estoque_reserva_confere();
