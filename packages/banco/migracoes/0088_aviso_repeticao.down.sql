-- Reverte a 0088 (só em desenvolvimento): a tabela das repetições sai, com o que ela guardava (os contadores dos avisos
-- agrupados). Os avisos ficam. Com a volta do código anterior, cada recusa volta a gerar o seu aviso.

DROP TABLE aviso_repeticao;
