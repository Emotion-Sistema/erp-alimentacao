-- Reversão da 0066 (só desenvolvimento). Tira o batimento: a saúde e o vigia passam a ver o worker como "sem sinal".
-- Não há histórico nesta tabela (uma linha por processo, a última batida), então sai inteira. Reverta junto o código
-- que a usa (packages/dominio/src/operacao.ts e apps/worker/src/index.ts).
DROP TABLE IF EXISTS processo_batimento;
