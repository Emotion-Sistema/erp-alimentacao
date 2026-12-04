-- DESTRUTIVA: apaga capacidades por turno, prioridades, ajustes da estimativa, tempos medidos, o que foi
-- prometido a cada rodada e os avisos da estimativa.
DROP INDEX producao_item_evento_situacao_em;
DROP TABLE estimativa_alerta;
DROP TABLE rodada_estimativa;
DROP TABLE produto_tempo_calculo;
DROP TABLE produto_tempo_medido;
DROP TABLE estimativa_config;
DROP TABLE pedido_prioridade;
DROP TABLE tipo_producao_capacidade_turno;
