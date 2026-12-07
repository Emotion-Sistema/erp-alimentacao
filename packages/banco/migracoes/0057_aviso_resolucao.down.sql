-- Reversão da 0057 (só desenvolvimento). Tira o registro de "Resolver" e "Desfazer" da central de alertas:
-- a situação volta a ser só a de aviso_destino (o que foi desfeito na central volta a contar como resolvido).
-- Reverta junto o código que usa a tabela (packages/dominio/src/central-de-alertas.ts e avisos.ts).
DROP TABLE IF EXISTS aviso_resolucao;
