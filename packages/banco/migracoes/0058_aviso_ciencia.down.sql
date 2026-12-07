-- Reversão da 0058 (só desenvolvimento). Tira o registro do "Dar ciência": esses alertas voltam a ficar em
-- aberto até vencer. A ciência dada continua na auditoria. Reverta junto o código que usa a tabela
-- (packages/dominio/src/central-de-alertas.ts e avisos.ts).
DROP TABLE IF EXISTS aviso_ciencia;
