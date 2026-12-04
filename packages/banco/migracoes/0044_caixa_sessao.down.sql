-- DESTRUTIVA: apaga terminais, ajustes, sessões, sangrias, suprimentos e fechamentos do caixa.
DROP TABLE caixa_fechamento;
DROP TABLE caixa_movimento;
DROP FUNCTION caixa_sessao_aberta();
DROP TABLE caixa_sessao;
DROP FUNCTION caixa_sessao_so_fecha();
DROP TABLE caixa_config;
DROP TABLE caixa_terminal_desativado;
DROP TABLE caixa_terminal;
