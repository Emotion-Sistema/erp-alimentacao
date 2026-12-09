-- Volta o esquema sem perder nada (RC-17): as versões do fechamento da sorveteria ficam numa tabela de arquivo (só
-- leitura). Os lançamentos do financeiro com origem `sorveteria_dia` ficam onde estão (são da 0062). Reaplicada, a 0063
-- recria a tabela vazia; lançar de novo um dia que já está no financeiro com os mesmos números não gera diferença
-- (o lançamento compara com o que já foi lançado). Limite: reverter uma segunda vez pede renomear antes o arquivo da
-- primeira.
DROP TRIGGER sorveteria_fechamento_regra ON sorveteria_fechamento;
DROP FUNCTION sorveteria_fechamento_regra();

ALTER TABLE sorveteria_fechamento RENAME TO sorveteria_fechamento_arquivo_0063;
ALTER TABLE sorveteria_fechamento_arquivo_0063 RENAME CONSTRAINT sorveteria_fechamento_pkey TO sorveteria_fechamento_arquivo_0063_pkey;
ALTER TABLE sorveteria_fechamento_arquivo_0063 RENAME CONSTRAINT sorveteria_fechamento_um_por_versao TO sorveteria_fechamento_arquivo_0063_um_por_versao;
ALTER TABLE sorveteria_fechamento_arquivo_0063 DROP CONSTRAINT sorveteria_fechamento_unidade_id_fkey;
ALTER TABLE sorveteria_fechamento_arquivo_0063 DROP CONSTRAINT sorveteria_fechamento_por_fkey;
ALTER TABLE sorveteria_fechamento_arquivo_0063 DROP CONSTRAINT sorveteria_fechamento_lancamento_id_fkey;
ALTER SEQUENCE sorveteria_fechamento_id_seq RENAME TO sorveteria_fechamento_arquivo_0063_id_seq;
ALTER INDEX sorveteria_fechamento_dia RENAME TO sorveteria_fechamento_arquivo_0063_dia;
