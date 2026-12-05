-- DESTRUTIVA: apaga a apuração e a conferência dos fechamentos. Só volta com o banco sem alertas
-- (linhas de aviso com natureza 'alerta' seriam recusadas pela regra antiga).
ALTER TABLE aviso DROP CONSTRAINT aviso_alerta_tem_validade;
ALTER TABLE aviso DROP CONSTRAINT aviso_natureza_check;
ALTER TABLE aviso ADD CONSTRAINT aviso_natureza_check CHECK (natureza IN ('operacional', 'comunicado'));
DROP TABLE caixa_conferencia;
DROP FUNCTION caixa_conferencia_outro();
DROP TABLE caixa_apuracao;
ALTER TABLE caixa_config DROP COLUMN tolerancia_centavos;
