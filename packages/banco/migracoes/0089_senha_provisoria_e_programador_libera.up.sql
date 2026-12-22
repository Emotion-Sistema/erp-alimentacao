-- 0089: senha provisória e o programador que libera (decisão 0011, respostas do responsável de 19/12/2026).
--
-- 1. Senha provisória ("Programador pode conseguir excluir qualquer um, inclusive em casos de perda de celular ou
--    senha"). "Definir nova senha" (sócio investidor fora da quarentena e programador) grava uma senha gerada pelo sistema
--    e liga esta marca: com ela, o login não abre sessão; a pessoa cria a senha dela na mesma tela de entrada, e a marca
--    desliga. A senha provisória nunca é guardada (só o hash, como toda senha). Só adiciona: as linhas que já existem
--    ficam com "não" (nada muda para quem já entra).
-- 2. "Programador pode fazer tudo!!!": o programador também libera a venda sem saldo (CARGOS_QUE_LIBERAM, revisão do
--    PR 366). A liberação grava o cargo de quem liberou; a regra do banco passa a aceitar o programador. Nada é apagado.
-- O programador NÃO entra na capacidade da estimativa de tempo (função capacidade_por_quem_entrou, 0082): ele entra no
-- tablet para testar ou dar suporte, e contá-lo deixaria a previsão otimista (revisão do PR 366).

ALTER TABLE usuario ADD COLUMN senha_provisoria boolean NOT NULL DEFAULT false;

ALTER TABLE pedido_rodada_liberacao DROP CONSTRAINT pedido_rodada_liberacao_cargo_check;
ALTER TABLE pedido_rodada_liberacao ADD CONSTRAINT pedido_rodada_liberacao_cargo_check
  CHECK (cargo IN ('supervisor', 'gerente_geral', 'gerente', 'programador'));
