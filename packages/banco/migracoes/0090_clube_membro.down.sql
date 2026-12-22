-- Reverte a 0090 (só em desenvolvimento e nos ensaios). Recusa se já há pedido online com desconto do Clube, versão das
-- regras salva depois da migração ou membro gravado (o histórico do pedido, das regras e da conta não se perde em silêncio); sem isso, tira tudo o que a 0090 pôs, na ordem
-- contrária. As regras de clube_regras (a linha única) ficam como estavam.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido WHERE desconto_tipo = 'clube') THEN
    RAISE EXCEPTION 'Há pedido online com desconto do Clube: a 0090 não volta (o histórico do pedido se perderia).';
  END IF;
  -- As versões salvas pela gestão depois da 0090 (a 1 é desta migração): apagar a tabela levaria o histórico das regras.
  IF (SELECT count(*) FROM clube_regras_versao) > 1 THEN
    RAISE EXCEPTION 'Há versão das regras do Clube salva depois da 0090: a 0090 não volta (o histórico das regras se perderia).';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_membro) THEN
    RAISE EXCEPTION 'Há membro do Clube gravado: a 0090 não volta (o histórico da conta se perderia).';
  END IF;
  IF EXISTS (SELECT 1 FROM cliente_aceite WHERE tipo <> 'conta') OR EXISTS (SELECT 1 FROM cliente_evento WHERE tipo IN ('clube_entrou', 'clube_saiu',
      'clube_endereco_mudou', 'clube_ofertas_mudaram', 'alergias_mudaram', 'alergias_retiradas', 'clube_recusado')) THEN
    RAISE EXCEPTION 'Há aceite ou evento do Clube gravado: a 0090 não volta.';
  END IF;
END $$;

DROP TRIGGER loja_pedido_desconto_clube ON loja_pedido;
DROP FUNCTION loja_pedido_confere_desconto_clube();
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_clube;
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_desconto_tipo_check;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_desconto_tipo_check CHECK (desconto_tipo IN ('funcionario', 'convenio'));
ALTER TABLE loja_pedido DROP COLUMN clube_versao_id;

ALTER TABLE cliente_evento DROP CONSTRAINT cliente_evento_tipo_check;
ALTER TABLE cliente_evento ADD CONSTRAINT cliente_evento_tipo_check CHECK (tipo IN ('criada', 'entrou', 'saiu', 'saiu_de_todos', 'dados_mudaram', 'endereco_mudou',
    'funcionario_ligado', 'funcionario_desligado', 'funcionario_errou', 'convenio_pedido', 'convenio_desligado',
    'apagada'));
ALTER TABLE cliente_aceite DROP CONSTRAINT cliente_aceite_tipo_check;
ALTER TABLE cliente_aceite ADD CONSTRAINT cliente_aceite_tipo_check CHECK (tipo IN ('conta'));

DROP FUNCTION loja_conta_apagar_clube(integer);
DROP TABLE clube_membro_alergia;
DROP FUNCTION clube_membro_alergia_confere();
DROP TABLE clube_membro_dados;
DROP FUNCTION clube_membro_dados_confere();
DROP FUNCTION clube_membro_ativo(integer);
DROP TABLE clube_membro_fim;
DROP TABLE clube_membro;
DROP FUNCTION clube_membro_confere();
DROP FUNCTION clube_versao_vigente();
DROP TABLE clube_regras_versao;
