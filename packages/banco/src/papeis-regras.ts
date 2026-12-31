/**
 * As permissões do aplicativo (erp_app) e do worker (erp_worker) nas tabelas e nas funções, que o papeis.ts aplica a cada
 * implantação.
 * Ficam aqui para os testes aplicarem exatamente as mesmas (por exemplo packages/dominio/testes/apoio.ts, bancoDoPapel e bancoDoTotem,
 * e os testes de migração que importam PERMISSOES_DAS_TABELAS).
 */
/**
 * As funções estreitas da 0133 (Portão 3, M1): a loja só chega aos dados pessoais da conta (nome, e-mail, telefone, endereço,
 * carrinho) e do Clube (CPF cifrado, nascimento, endereço, alergias) por elas. Recebem o SEGREDO da sessão do aparelho (o
 * cookie), calculam o resumo dentro do banco e mexem só na conta daquela sessão; um segredo inventado não acha nada. Entrar
 * (a conta nova e a sessão) também só por aqui. A exceção é loja_na_entrega_da_conta, pelo número da conta e pelo resumo do
 * telefone (0143), que devolve só dois sim ou não (o pedido para pagar na entrega em aberto e a suspensão), sem o telefone.
 */
export const FUNCOES_DA_SESSAO_DA_LOJA: string[] = [
  "loja_sessao_da_conta(text)",
  "loja_conta_entrar(text, bigint, text, integer, text, text, text)",
  "loja_conta_dados(text)",
  "loja_conta_mudar_dados(text, text, text)",
  "loja_conta_guardar_endereco(text, jsonb)",
  "loja_conta_guardar_carrinho(text, jsonb)",
  "loja_conta_apagar_dados(text)",
  // Migração 0143: com o resumo do telefone da conta (a loja calcula pelo telefone da sessão; nunca recebe o resumo de volta).
  "loja_na_entrega_da_conta(integer, bytea)",
  "loja_clube_cadastro(text)",
  "loja_clube_tem_alergia(text)",
  "loja_clube_mudar_endereco(text, text, jsonb)",
  "loja_clube_mudar_ofertas(text, boolean)",
  "loja_clube_guardar_alergias(text, text[], boolean)",
  "loja_clube_tirar_alergias(text)",
  "loja_clube_apagar_cadastro(text)",
];

/**
 * As colunas da pessoa da equipe (`usuario`) que o worker lê (Segurança S9). Sem os segredos do login: a senha, o código de
 * entrada, o segundo fator e as travas ficam só na gestão (erp_app), que faz o login. Coluna nova que o worker precise entra
 * AQUI (e o teste `papeis-segredos.teste.ts` e o ensaio da homologação conferem coluna por coluna).
 */
export const COLUNAS_DE_USUARIO_DO_WORKER = ["id", "nome", "login", "ativo"] as const;
/**
 * Os segredos de outras tabelas que o worker não lê (Segurança S9): a tabela e as colunas que ficam fora do SELECT dele.
 * O resto da tabela continua lido (e gravado, como antes).
 */
export const SEGREDOS_FORA_DO_WORKER: Record<string, string[]> = {
  convenio: ["sal"],
  convenio_pessoa_versao: ["cpf_resumo", "codigo_resumo", "resumo_parametros"],
  loja_codigo_funcionario: ["resumo", "sal"],
  estacao: ["token_hash"],
  site_previa: ["token_sha256"],
  caixa_autorizacao_pedido: ["resumo"],
  cliente_codigo: ["codigo_resumo", "aparelho_resumo", "email_resumo"],
  cliente_sessao: ["resumo"],
  loja_pedido_link: ["resumo"],
  mesa_qr: ["resumo"],
  mesa_sessao: ["resumo"],
};
/** Os segredos do login da equipe: nenhum papel além da gestão lê (Segurança S9). */
export const SEGREDOS_DE_USUARIO = ["senha_hash", "codigo_hash", "totp_segredo", "totp_pendente", "totp_ultimo_passo"] as const;

/**
 * Identidade, sessão e permissão (Segurança S11, achado da revisão do PR 790): o worker não grava em nenhuma destas tabelas. Com
 * a escrita na `sessao`, o worker invadido criava uma sessão de sócio (token próprio, segundo fator já conferido) e entrava na
 * gestão como qualquer pessoa da equipe. As únicas exceções (ESCRITAS_DE_IDENTIDADE_DO_WORKER) são as que as tarefas dele fazem,
 * só na operação e nas colunas que usam.
 */
export const IDENTIDADE_SEM_ESCRITA_DO_WORKER: string[] = [
  "caixa_autorizacao_pedido", "caixa_autorizacao_resposta", "caixa_autorizacao_uso", "caixa_autorizacao_visto", "caixa_sessao",
  "cliente_aceite", "cliente_codigo", "cliente_conta", "cliente_conta_fim", "cliente_convenio_decisao", "cliente_convenio_fim",
  "cliente_convenio_pedido", "cliente_dados", "cliente_evento", "cliente_funcionario", "cliente_funcionario_fim", "cliente_sessao",
  "equipe_autorizacao", "equipe_autorizacao_retirada", "equipe_modelo_autorizacao", "estacao", "estacao_presenca", "estacao_tela",
  "funcionario_desconto_chave", "loja_codigo_funcionario", "loja_codigo_tentativa", "mesa_qr", "mesa_sessao", "mesa_sessao_evento",
  "perfil", "sessao", "usuario_perfil",
];
/** O que o worker grava nelas, e só isso (o SQL de cada uma, na ordem da lista). */
export const ESCRITAS_DE_IDENTIDADE_DO_WORKER: string[] = [
  // A limpeza curta (limparDadosCurtosDaLoja): os códigos de entrada de mais de um dia.
  "GRANT DELETE ON cliente_codigo TO erp_worker",
  // O código de funcionário da loja que venceu (marcarCodigosDaLojaVencidos): só o fim.
  "GRANT UPDATE (encerrado_em, encerramento) ON loja_codigo_funcionario TO erp_worker",
  // O pedido da mesa pago pelo Pix que vai à cozinha (enviarRodadaNaTrx): o "enviado" do celular (RC-20).
  "GRANT INSERT (sessao_id, tipo, por) ON mesa_sessao_evento TO erp_worker",
  // A conferência do Pix do caixa (tratarPagamentoPix e o gatilho caixa_recebimento_na_sessao): SELECT ... FOR SHARE no caixa da
  // cobrança, que pede UPDATE em ao menos uma coluna. Só a coluna id, e o gatilho da migração 0238 recusa qualquer mudança do
  // worker: ele trava, nunca muda (Segurança S11b).
  "GRANT UPDATE (id) ON caixa_sessao TO erp_worker",
];
/**
 * As funções SECURITY DEFINER (fora as de gatilho) que o worker executa (Segurança S11): só as das tarefas dele. A cada
 * implantação o worker perde o EXECUTE em todas as outras, inclusive nas que nascerem depois (a regra se inverteu: antes ele
 * executava todas, menos as tiradas uma a uma). As funções comuns (sem SECURITY DEFINER) continuam: rodam com as permissões do
 * próprio worker e não dão nada a mais; as de gatilho não se chamam direto.
 */
export const FUNCOES_DO_WORKER: string[] = [
  "capacidade_por_quem_entrou(integer)", // a estimativa de tempo (acompanharEstimativas)
  "cartao_presencial_mp_linha(text)", // a maquininha (consultar e devolver)
  "cartao_presencial_simulador_cancelar(text)", // a maquininha simulada (cancelar a ordem que ficou incerta)
  "cartao_presencial_simulador_consultar(text)", // a maquininha simulada (consultar)
  "clube_avisos_de_vencimento(integer)",
  "clube_carrinhos_vencer()",
  "clube_codigos_comanda_limpar()",
  "clube_entradas_vencer(integer)",
  "clube_membro_ativo(integer)",
  "clube_mesa_descontos(integer)", // a conta (o vigia do caixa e a nota)
  "clube_pontos_vencer(integer)",
  "clube_presente_item_do_pedido(integer)",
  "clube_presente_sentimos_falta_dar(integer, text)",
  "clube_presentes_candidatas(integer, integer, integer)",
  "clube_recebe_ofertas(integer)",
  "empresa_orcamento_limpar()",
  "fin_cartao_fatura_fechar(bigint)", // a fatura do cartão que fechou vira conta a pagar (E30 PR 6b, migração 0243)
  "fin_compra_pagar_na_entrada(integer)", // o "já pago" da entrada, junto da conta da compra (E30 PR 6b, migração 0243)
  "loja_autor_tecnico()",
  "loja_convenio_pessoa_ativa(integer, integer)",
  "loja_estorno_confirmar(integer, text, integer, integer, text, integer)", // a devolução online
  "loja_fatura_online_confere(integer, integer, integer, integer, integer)", // o gatilho do pagamento online na fatura
  "loja_funcionario_da_conta(integer)", // as entradas da conta (o desconto)
  "loja_na_entrega_telefones_vencer(integer)",
  "loja_pedidos_anonimizar(integer)",
  "mesa_chamados_em_aberto(integer)",
  "pedido_item_para_quem_limpar(integer)",
  "totem_autor_tecnico()",
  "totem_sinal_vigiar()",
];
/**
 * Onde o worker grava, e só isso (Segurança S11b; a regra invertida também nas tabelas, L3 da revisão do PR 796). A cada
 * implantação sai do worker toda escrita (INSERT, UPDATE, DELETE, também por coluna) que não está nesta lista: uma tabela nova
 * nasce sem escrita para ele. Antes ele gravava em quase todas (SELECT, INSERT, UPDATE ON ALL TABLES), mesmo onde não usa,
 * inclusive no dinheiro. A lista saiu do caminho do código (tudo que apps/worker/src alcança, os métodos das classes dos provedores, as
 * funções comuns do banco que esse SQL chama e os gatilhos comuns das tabelas em que ele grava; `SELECT ... FOR UPDATE` e
 * `ON CONFLICT DO UPDATE` pedem UPDATE) e de uma bateria-sonda (os arquivos de teste com o papel do worker, com a lista no lugar).
 * Formato (o mesmo do ensaio da homologação): "tabela:OPERAÇÕES", e a operação só em algumas colunas como OPERAÇÃO(col,col).
 * Uma tarefa nova do worker que grave numa tabela entra AQUI (e no ensaio); o teste worker-escritas.teste.ts confere.
 * UPDATE(id) é só para travar a linha (SELECT ... FOR UPDATE ou FOR SHARE pede UPDATE em alguma coluna; o id é sempre gerado):
 * um gatilho só para o worker recusa qualquer mudança (caixa_sessao, migração 0238; o cardápio, migração 0242).
 */
export const ESCRITAS_DO_WORKER: string[] = [
  "acompanhe_aviso_envio:INSERT UPDATE", "acompanhe_aviso_inscricao:UPDATE", "auditoria:INSERT", "aviso:INSERT",
  "aviso_destino:UPDATE", "aviso_subida:INSERT", "caixa_sessao:UPDATE(id)", "caixa_vigia_alerta:INSERT", "cartao_presencial_mp_devolucao:INSERT",
  "cartao_presencial_mp_devolucao_pedida:INSERT", "cartao_presencial_simulador_cobranca:UPDATE",
  "cartao_presencial_simulador_fim:INSERT", "cartao_presencial_simulador_marca:INSERT", "cartao_simulador_cobranca:INSERT",
  "categoria:UPDATE(id)", "cliente_codigo:DELETE", "clube_aviso_envio:UPDATE", "clube_ofertas_inscricao:UPDATE",
  "clube_ofertas_inscricao_fim:INSERT", "equipe_aviso_envio:INSERT UPDATE", "equipe_aviso_inscricao:UPDATE",
  "estimativa_alerta:INSERT", "estoque_item:INSERT UPDATE", "estoque_lote:INSERT", "estoque_lote_aviso:INSERT",
  "estoque_movimento:INSERT", "estoque_movimento_item:INSERT", "estoque_movimento_linha:INSERT",
  "estoque_reposicao_estado:INSERT UPDATE", "estoque_reposicao_evento:INSERT", "estoque_reserva:UPDATE",
  "estoque_reserva_fim:INSERT", "estoque_saldo:INSERT UPDATE", "etiqueta_produto:UPDATE", "etiqueta_sequencia:INSERT UPDATE",
  "fin_automatico_aviso:INSERT(alvo,aviso_id,origem,tipo)", "fin_automatico_tentativa:INSERT(alvo,erro,origem)",
  "fin_compra_demora_aviso:INSERT(aviso_id,movimento_id)", "fin_compra_falha_aviso:INSERT(aviso_id,movimento_id)",
  "fin_compra_pago_desfeita_aviso:INSERT(aviso_id,movimento_id)", "fin_compra_sem_prazo_aviso:INSERT(aviso_id,conta_id)", "fin_compra_sem_valor_aviso:INSERT(aviso_id,movimento_id)",
  "fin_compra_tentativa:INSERT(erro,movimento_id)", "fin_conta_pagar:INSERT(criado_por,origem,unidade_id) UPDATE",
  "fin_conta_pagar_aprovacao:INSERT(conta_id,por,versao)",
  "fin_conta_pagar_aviso:INSERT(aviso_id,conta_id,dia,falta_centavos,parcela,tipo,vencimento,versao)",
  "fin_conta_pagar_cancelamento:INSERT(conta_id,motivo,por)", "fin_conta_pagar_compra:INSERT(conta_id,movimento_id)",
  "fin_conta_pagar_compra_acerto:INSERT(acao,aviso_id,conta_id,movimento_id)",
  "fin_conta_pagar_despesa_fixa:INSERT(automatica,conta_id,despesa_aprovacao_id,despesa_id,despesa_versao_id,mes)",
  "fin_conta_pagar_motoboy:INSERT(conta_id,geracao,prestacao_id)",
  "fin_conta_pagar_motoboy_acerto:INSERT(acao,ajuste_id,aviso_id,conta_id)",
  "fin_conta_pagar_parcela:INSERT(linha_digitavel,numero,valor_centavos,vencimento,versao_id)",
  "fin_conta_pagar_resumo:INSERT(atrasadas,aviso_id,dia,falta_centavos,unidade_id,vencem_hoje)",
  "fin_conta_pagar_versao:INSERT(categoria_id,chave,competencia,conta_id,descricao,fornecedor_id,motivo,parcelas,por,valor_centavos,versao)",
  "fin_despesa_fixa:UPDATE", "fin_despesa_fixa_falha:INSERT(aviso_id,despesa_id,erro,mes)",
  "fin_lancamento:INSERT(evento_id,motivo,natureza,origem_id,origem_tipo,unidade_id,versao)",
  "fin_lancamento_linha:INSERT(bandeira,canal,competencia,forma,lancamento_id,quantidade,tipo,valor_centavos)",
  "fin_lancamento_sem_caixa:INSERT(canal,forma,lancamento_id,pagamento_id,tipo,valor_centavos)",
  "fin_recebivel:INSERT(bandeira,bruto_centavos,dia_da_venda,dia_do_fato,fato,fato_id,forma,lancamento_id,maquininha,unidade_id)",
  "fin_recebivel_previsto:INSERT(data_prevista,liquido_centavos,motivo,recebivel_id,taxa_centavos,taxa_id,taxa_versao,versao)",
  "fiscal_documento:INSERT UPDATE", "fiscal_documento_evento:INSERT", "fiscal_documento_situacao:INSERT UPDATE",
  "fiscal_envio:INSERT", "fiscal_resposta:INSERT", "fiscal_simulador_cancelamento:INSERT UPDATE",
  "fiscal_simulador_cenario:INSERT UPDATE", "fiscal_simulador_chamada:INSERT", "fiscal_simulador_nota:INSERT",
  "funcionario_conta_aviso:INSERT", "limite_tentativa:DELETE", "loja_aviso_envio:INSERT UPDATE", "loja_aviso_inscricao:UPDATE",
  "loja_aviso_inscricao_fim:INSERT", "loja_codigo_funcionario:UPDATE(encerrado_em,encerramento)", "loja_estorno:UPDATE",
  "loja_estorno_evento:INSERT", "loja_pagamento:UPDATE",
  "loja_pagamento_erro:INSERT(loja_pagamento_id) UPDATE(desistiu_em,seguidos,total,ultima_em)", "mesa_chamado_degrau:INSERT",
  "mesa_sessao_evento:INSERT(por,sessao_id,tipo)", "outbox_evento:INSERT UPDATE", "outbox_falha:INSERT", "outbox_tratado:INSERT",
  "pedido:UPDATE", "pedido_conta_evento:INSERT", "pedido_fim:INSERT", "pedido_item:INSERT UPDATE", "pedido_item_consumo:INSERT",
  "pedido_pagamento:INSERT", "pedido_pagamento_estorno:INSERT", "pedido_rodada:INSERT UPDATE", "pedido_rodada_evento:INSERT",
  "pedido_rodada_liberacao:INSERT", "pix_aviso:INSERT", "pix_cobranca:UPDATE", "pix_simulador_cobranca:INSERT UPDATE",
  "pix_simulador_pagamento:INSERT", "processo_batimento:INSERT UPDATE", "producao_ticket:INSERT",
  "producao_ticket_alerta:INSERT", "producao_ticket_envio:INSERT", "producao_ticket_item:INSERT",
  "producao_ticket_parado:INSERT", "produto:UPDATE(id)", "produto_sem_venda:INSERT", "produto_sem_venda_fim:INSERT",
  "produto_sem_venda_ronda:INSERT UPDATE", "produto_tempo_calculo:INSERT", "produto_tempo_medido:INSERT",
  "retirada:INSERT UPDATE", "retirada_evento:INSERT", "rodada_estimativa:INSERT", "simulador_devolucao:INSERT",
  "site_vitrine_calculo:INSERT UPDATE", "sorvete_estado:INSERT UPDATE", "sorvete_estado_evento:INSERT",
  "sorvete_pote_aviso:INSERT", "sorvete_sabor:UPDATE(id)", "sorvete_sabor_mudanca:INSERT", "tipo_producao:UPDATE(id)",
  "totem_pago_visto:INSERT(loja_pagamento_id,origem,pago_em) UPDATE(aviso_id)",
];
const listaSql = (x: string[]) => x.map((n) => `'${n}'`).join(", ");

/**
 * As funções e procedures que as próximas migrações do erp_dono criarem (o papeis.ts aplica a cada implantação): ninguém
 * executa por ser PUBLIC; a gestão (erp_app) executa na hora; o worker, NÃO (Segurança S11a-2, L1 da revisão do PR 796). Antes
 * o worker também recebia na hora, e uma SECURITY DEFINER nova ficava com ele até as permissões de baixo rodarem. Agora ele
 * recebe só na reaplicação das permissões (PERMISSOES_DAS_TABELAS: as comuns, e das SECURITY DEFINER só as de
 * FUNCOES_DO_WORKER). O REVOKE de baixo tira a regra antiga de um servidor que já a tinha (ALTER DEFAULT PRIVILEGES fica
 * gravado no banco). "ON FUNCTIONS" vale também para as procedures.
 */
export const PADRAO_DAS_FUNCOES_NOVAS = `
    REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM PUBLIC;
    ALTER DEFAULT PRIVILEGES FOR ROLE erp_dono REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
    ALTER DEFAULT PRIVILEGES FOR ROLE erp_dono IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO erp_app;
    ALTER DEFAULT PRIVILEGES FOR ROLE erp_dono IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM erp_worker;`;

export const PERMISSOES_DAS_TABELAS = `
    GRANT USAGE ON SCHEMA public TO erp_app, erp_worker;
    GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO erp_app, erp_worker;
    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public FROM erp_app, erp_worker;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO erp_app, erp_worker;
    REVOKE ALL ON migracao_aplicada FROM erp_app, erp_worker;
    -- Unidades padrão são fixas (decisão 0015): só migração muda o fator de kg ou litro.
    REVOKE INSERT, UPDATE ON unidade_medida FROM erp_app, erp_worker;
    -- Contador do limite de requisições da página pública (não é histórico): a loja limpa as janelas velhas.
    GRANT DELETE ON limite_publico TO erp_app;
    -- Conta do cliente da loja online (migração 0070, decisão 0053): a exclusão a pedido (LGPD) apaga os dados pessoais;
    -- os códigos de entrada e os contadores de tentativas são limpos ao passar do prazo (pela loja e, de hora em hora,
    -- pelo worker). Os vínculos (funcionário e convênio) só se apagam pela função loja_conta_apagar_vinculos, que confere
    -- que a conta foi apagada (revisão da decisão 0061: com DELETE direto, qualquer papel ligava erp.exclusao_lgpd e apagava
    -- o fim de um vínculo encerrado). Eventos, aceites e a própria conta nunca se apagam.
    GRANT DELETE ON cliente_dados, cliente_codigo, limite_tentativa TO erp_app;
    GRANT DELETE ON cliente_codigo, limite_tentativa TO erp_worker;
    -- Clube E-MOTION (migração 0090, decisão 0072): o cadastro do membro e as alergias são dado pessoal, apagados quando a
    -- pessoa sai do Clube ou apaga a conta. O worker não precisa deles (nem para ler). As versões das regras e o membro
    -- são só de inserção (gatilhos).
    -- A gestão (erp_app) e o worker não têm NENHUM acesso ao cadastro do Clube nem às alergias (revisão do PR 365, rodadas 1
    -- e 2: nem o número da conta, que cruzado com cliente_dados daria a lista de quem tem alergia). A gestão conta os
    -- membros pela marca (clube_membro sem fim); a exclusão a pedido apaga pela função loja_conta_apagar_clube, só com a
    -- conta já apagada.
    REVOKE ALL ON clube_membro_dados, clube_membro_alergia FROM erp_app, erp_worker;
    REVOKE SELECT (conta_id) ON clube_membro_dados, clube_membro_alergia FROM erp_app;
    -- CPF do funcionário (migração 0081, decisão 0063): só a gestão (quem cadastra funcionários) lê e grava. O worker não
    -- precisa do CPF para nada: sem nenhuma permissão na tabela (revisão do PR 320).
    REVOKE ALL ON usuario_cpf FROM erp_worker;
    -- Os segredos da equipe (Segurança S9; revisão do PR 775): o worker não lê a senha (senha_hash), o código de entrada
    -- (codigo_hash), o segundo fator (totp_segredo, totp_pendente, totp_ultimo_passo) nem os contadores e travas do login. Ele só
    -- lê da pessoa o que os avisos, os resumos e as tarefas mostram ou conferem (COLUNAS_DE_USUARIO_DO_WORKER) e não grava nela.
    REVOKE SELECT, INSERT, UPDATE ON usuario FROM erp_worker;
    GRANT SELECT (${COLUNAS_DE_USUARIO_DO_WORKER.join(", ")}) ON usuario TO erp_worker;
    -- Os outros segredos que o worker não usa (Segurança S9): o sal e os resumos do CPF e do código do convênio (com o sal, os
    -- resumos do CPF se desfazem por tentativa), o código do desconto de funcionário, os resumos dos tokens (estação, prévia do
    -- site, autorização do caixa), os códigos e as sessões da conta do cliente, os links do pedido e os QR da mesa. Cada tabela
    -- fica com o SELECT em todas as outras colunas (SEGREDOS_FORA_DO_WORKER); a coluna nova entra lida, a não ser que seja segredo.
    DO $s9$
    DECLARE t record;
    BEGIN
      FOR t IN SELECT * FROM jsonb_each('${JSON.stringify(SEGREDOS_FORA_DO_WORKER)}'::jsonb) LOOP
        IF to_regclass('public.' || t.key) IS NULL THEN CONTINUE; END IF;
        EXECUTE format('REVOKE SELECT ON %I FROM erp_worker', t.key);
        EXECUTE (SELECT format('GRANT SELECT (%s) ON %I TO erp_worker', string_agg(format('%I', a.attname), ', ' ORDER BY a.attnum), t.key)
                 FROM pg_attribute a WHERE a.attrelid = ('public.' || t.key)::regclass AND a.attnum > 0 AND NOT a.attisdropped
                   AND NOT a.attname = ANY (ARRAY(SELECT jsonb_array_elements_text(t.value))));
      END LOOP;
    END $s9$;
    -- Aparelho conhecido da gestão (migração 0130, decisão 0014): só a gestão lê e grava; o worker não precisa.
    REVOKE ALL ON aparelho_conhecido, aparelho_conhecido_pessoa FROM erp_worker;
    -- Aparelho liberado pelo QR (migração 0152, decisão 0075): o worker não precisa. A gestão grava o QR e o marca usado ou
    -- encerrado só nessas colunas (o resto, a hora e o prazo, o banco põe e não deixa mudar); o portão é só inserção.
    REVOKE ALL ON aparelho_qr, aparelho_portao FROM erp_worker;
    REVOKE UPDATE ON aparelho_qr, aparelho_portao FROM erp_app;
    GRANT UPDATE (usado_em, aparelho_id, encerrado_em, encerramento, encerrado_por) ON aparelho_qr TO erp_app;
    -- Histórico da chave do desconto de funcionário (migração 0080, decisão 0062): só o gatilho da chave grava (SECURITY
    -- DEFINER); o aplicativo e o worker só leem. Fica AQUI porque o GRANT geral acima devolveria o INSERT a cada implantação.
    REVOKE INSERT, UPDATE ON funcionario_desconto_chave_mudanca FROM erp_app, erp_worker;
    -- Teto do formulário Para empresas (migração 0134; revisão do PR 469, B1 e B2): o sal da hora e os apelidos dos IPs, nem
    -- para ler (com o sal, a gestão desfaria os apelidos; o worker limpa pela função SECURITY DEFINER
    -- empresa_orcamento_limpar). O histórico das mudanças dos tetos, só o gatilho grava (SECURITY DEFINER): ninguém inventa
    -- uma mudança em nome de outro. Mudar os próprios tetos continua (o gatilho carimba autor e hora).
    REVOKE ALL ON empresa_orcamento_sal, empresa_orcamento_origem FROM erp_app, erp_worker;
    REVOKE INSERT, UPDATE ON empresa_orcamento_teto_mudanca FROM erp_app, erp_worker;
    -- Extrato de pontos do Clube (migração 0094, decisão 0072, parte 3): pontos são dinheiro. Só os gatilhos e as funções
    -- do banco gravam (SECURITY DEFINER: o ganho na confirmação do pagamento, o estorno no cancelamento, o vencimento e a
    -- conta apagada); o aplicativo e o worker só leem (só números, sem dado pessoal).
    REVOKE INSERT, UPDATE ON clube_ponto_movimento FROM erp_app, erp_worker;
    -- Boas-vindas adiadas do Clube (migração 0201, decisão 0072, "Ganha no próximo"): só os gatilhos do banco gravam a marca
    -- (SECURITY DEFINER); o aplicativo e o worker só leem. Com a condição: os testes de migrações de antes (ex.: o da 0200)
    -- aplicam estas permissões sem a 0201.
    DO $clube0201$ BEGIN
      IF to_regclass('public.clube_boas_vindas_adiada') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON clube_boas_vindas_adiada FROM erp_app, erp_worker;
      END IF;
    END $clube0201$;
    -- Prêmios e troca do Clube (migração 0095, decisão 0072, parte 4): as versões dos prêmios só o banco grava (o gatilho do
    -- catálogo, a cada gravação na gestão); os itens de prêmio do pedido só a loja grava, no "Pagar" (o banco confere). O
    -- valor de referência do ponto é da gestão (só de inserção); o worker não precisa dele. Desde a 0146, a linha da troca de
    -- qualquer papel só fica com a saída dos pontos na mesma transação (a conferência do fim da transação).
    REVOKE INSERT, UPDATE ON clube_premio_versao, clube_resgate_item FROM erp_app, erp_worker;
    -- O worker só lê o catálogo de prêmios e os presentes (a função dos presentes é do banco): nunca grava (revisão do PR
    -- 385, item 6).
    REVOKE INSERT, UPDATE ON clube_premio, clube_presente FROM erp_worker;
    REVOKE UPDATE ON clube_ponto_referencia FROM erp_app;
    REVOKE ALL ON clube_ponto_referencia FROM erp_worker;
    -- Entradas no Clube para conferir (migração 0097, decisão 0072, H44): a gestão só lê (a entrada, as contas que bateram e
    -- os critérios, sem dado pessoal) e decide pelas funções do banco; o cadastro guardado para a conferência ninguém lê
    -- (só as funções). O worker não lê nada delas: só vence as antigas pela função.
    REVOKE INSERT, UPDATE ON clube_entrada_conferencia, clube_entrada_conferencia_conta, clube_entrada_decisao FROM erp_app;
    REVOKE ALL ON clube_entrada_conferencia, clube_entrada_conferencia_conta, clube_entrada_decisao FROM erp_worker;
    REVOKE ALL ON clube_entrada_conferencia_dados FROM erp_app, erp_worker;
    -- O membro do Clube nasce só pela função da entrada (ou pela liberação do gerente), que confere o cadastro repetido
    -- (revisão do PR 396, item 2): nem a gestão nem o worker inserem a marca do membro.
    REVOKE INSERT, UPDATE ON clube_membro FROM erp_app, erp_worker;
    -- Alterações do Clube para conferir (migração 0098, decisão 0072: a reconferência ao mudar o endereço ou o telefone): só
    -- os gatilhos gravam; a gestão só lê (sem dado pessoal) e decide pelas funções; o worker não lê nada delas.
    REVOKE INSERT, UPDATE ON clube_alteracao_conferencia, clube_alteracao_conferencia_conta, clube_alteracao_decisao FROM erp_app;
    REVOKE ALL ON clube_alteracao_conferencia, clube_alteracao_conferencia_conta, clube_alteracao_decisao FROM erp_worker;
    -- Para quem é cada item quando a conta tem alergia (migração 0102, decisão 0072, H32 e H34): só a loja grava, no "Pagar";
    -- a gestão e o worker não leem (a existência da escolha diria quem tem alergia). O alerta na cozinha vem só pela função
    -- estreita producao_alertas_de_alergia (tickets em andamento, só os nomes das alergias), que o worker não executa.
    REVOKE ALL ON pedido_item_para_quem FROM erp_app, erp_worker;
    -- A limpeza dessas escolhas (H96 da 0072): só as funções do banco apagam e registram (só o número de linhas); o worker
    -- roda a do prazo (pedido_item_para_quem_limpar), a gestão não.
    REVOKE INSERT, UPDATE ON pedido_item_para_quem_limpeza FROM erp_app, erp_worker;
    -- Carrinhos dos membros do Clube (migração 0100, decisão 0072, parte 7): dado pessoal ligado à conta. A gestão só lê (a
    -- aba dos sócios, com clube.ver_membros); a loja só guarda pela função clube_carrinho_guardar; o worker não lê nada, só
    -- apaga os que passaram de 6 meses pela função clube_carrinhos_vencer; a exclusão da conta apaga pelo gatilho.
    REVOKE INSERT, UPDATE ON clube_carrinho FROM erp_app;
    REVOKE ALL ON clube_carrinho FROM erp_worker;
    -- Presentes de desconto em produto do Clube (migração 0107, decisão 0072, parte 6a): a gestão cria e encerra (o código
    -- confere clube.gerenciar; o presente e o fim nunca mudam, gatilhos) e lê os usos; o uso só o banco grava e desfaz
    -- (gatilhos do pedido online e da cobrança). O worker não lê nenhuma dessas tabelas: para a nota fiscal (migração 0117,
    -- decisão 0048, H10) ele lê só o item e o desconto do presente do pedido, pela função clube_presente_item_do_pedido.
    REVOKE UPDATE ON clube_presente_desconto, clube_presente_desconto_fim FROM erp_app;
    REVOKE INSERT, UPDATE ON clube_presente_uso FROM erp_app;
    REVOKE ALL ON clube_presente_desconto, clube_presente_desconto_fim, clube_presente_uso FROM erp_worker;
    -- Os itens do pedido online que entraram no desconto do Clube (migração 0117, decisão 0048, H10): só o gatilho do pedido
    -- online grava (só de inserção); a gestão e o worker leem (a nota fiscal leva o desconto nesses itens).
    REVOKE INSERT, UPDATE ON loja_pedido_clube_item FROM erp_app, erp_worker;
    -- Campanhas do Clube por notificação (migração 0108, decisão 0072, parte 6b): a chave geral e o disparo só de inserção (a
    -- gestão liga e desliga com clube.enviar_campanhas; o disparo só pela função do envio). Os aparelhos das ofertas: a gestão
    -- nunca lê o endereço, as chaves nem o código do descadastro, só conta (e encerra, na exclusão); o worker lê, manda e limpa,
    -- sem criar inscrição nem aviso direto (os avisos nascem da função do envio e da do vencimento).
    REVOKE UPDATE ON clube_chave FROM erp_app;
    REVOKE INSERT, UPDATE ON clube_campanha_disparo FROM erp_app;
    REVOKE ALL ON clube_ofertas_inscricao, clube_ofertas_inscricao_fim, clube_aviso_envio FROM erp_app;
    GRANT SELECT (id, conta_id, sessao_id) ON clube_ofertas_inscricao TO erp_app;
    GRANT SELECT (inscricao_id), INSERT ON clube_ofertas_inscricao_fim TO erp_app;
    GRANT SELECT (id, tipo, campanha_id, conta_id, situacao, criado_em, terminado_em) ON clube_aviso_envio TO erp_app;
    REVOKE INSERT, UPDATE ON clube_chave, clube_campanha_disparo FROM erp_worker;
    REVOKE INSERT ON clube_ofertas_inscricao, clube_aviso_envio FROM erp_worker;
    -- Entregas do motoboy (migração 0099, decisão 0073; revisão do PR 399, B3): só a gestão grava (o caixa e o motoboy, pelas
    -- rotas); o worker só lê (a etapa da página do pedido e os avisos no celular).
    REVOKE INSERT, UPDATE ON entrega_saida, entrega, entrega_evento FROM erp_worker;
    -- A lista dos pedidos de entrega abertos (migração 0099, B2 da 2ª rodada): só os gatilhos do banco gravam; a gestão só lê;
    -- o worker não precisa dela.
    REVOKE INSERT, UPDATE ON entrega_pedido_aberto FROM erp_app;
    REVOKE ALL ON entrega_pedido_aberto FROM erp_worker;
    -- A regra de quanto o motoboy recebe e a prestação de contas (migração 0105, decisão 0073, E29 parte 3): dinheiro. Só a
    -- gestão grava (o sócio, a regra; o caixa, a prestação), só de inserção (gatilhos). O worker não grava em nenhuma delas; desde
    -- a 0219 ele lê a prestação (o devido da conta a pagar do motoboy, no bloco da 0219), nunca a regra.
    REVOKE ALL ON entrega_regra_versao, entrega_regra_bairro, entrega_prestacao, entrega_prestacao_item, entrega_prestacao_diaria,
      entrega_prestacao_ajuste FROM erp_worker;
    -- O Clube na comanda (migração 0106, decisão 0072, parte 5b): o código do app (só o resumo), a comanda identificada, o
    -- fim e a cortesia lançada. A gestão lê a comanda (sem dado pessoal), nunca os códigos (revisão do PR 408, BAIXO 6), e
    -- grava só pelas funções; o worker não lê nada.
    REVOKE SELECT, INSERT, UPDATE ON clube_codigo_comanda FROM erp_app;
    REVOKE INSERT, UPDATE ON pedido_clube, pedido_clube_fim, pedido_clube_cortesia FROM erp_app;
    REVOKE ALL ON clube_codigo_comanda, pedido_clube, pedido_clube_fim, pedido_clube_cortesia FROM erp_worker;
    -- O Clube no QR da mesa (migração 0112, decisão 0072, parte 5e): o celular ligado à conta e o dono e o desconto de cada
    -- item (gravados no envio pelo gatilho). A gestão só lê (números de conta e de item, sem dado pessoal); ninguém grava
    -- direto; o worker não lê nada.
    REVOKE INSERT, UPDATE ON mesa_sessao_clube, pedido_item_clube, mesa_sessao_clube_acesso, mesa_sessao_clube_pontos, pedido_item_clube_limite FROM erp_app;
    REVOKE ALL ON mesa_sessao_clube, pedido_item_clube, mesa_sessao_clube_acesso, mesa_sessao_clube_pontos, pedido_item_clube_limite FROM erp_worker;
    -- Migração 0115 (H198): o presente escolhido pelo celular da mesa. A gestão só lê; o worker nada.
    REVOKE INSERT, UPDATE ON mesa_sessao_clube_presente FROM erp_app;
    REVOKE ALL ON mesa_sessao_clube_presente FROM erp_worker;
    -- Avisos no celular da loja online (migração 0087, decisão 0071): o endereço e as chaves do aparelho do cliente. A gestão
    -- nunca lê o endereço, as chaves nem os avisos enviados; só pode ENCERRAR a inscrição (como a loja), para a exclusão a
    -- pedido da conta (LGPD) rodar com o papel do aplicativo também. O worker lê, cria os avisos e apaga os dados do aparelho.
    REVOKE ALL ON loja_aviso_inscricao, loja_aviso_inscricao_fim, loja_aviso_envio FROM erp_app;
    GRANT SELECT (id, sessao_id) ON loja_aviso_inscricao TO erp_app;
    GRANT SELECT (inscricao_id), INSERT ON loja_aviso_inscricao_fim TO erp_app;
    -- Código de confirmação da entrega (migração 0104, decisão 0073, E29 parte 2): o banco guarda só o sal e o resumo (com a
    -- chave do cofre, fora do banco). A gestão grava o código no Saí e lê o sal (para o resumo do que o motoboy digitou);
    -- nunca lê o resumo. Como a gestão tem a chave e lê o sal, ela PODERIA calcular o código: a proteção é que nenhuma rota da
    -- gestão o expõe (teste entregas-codigo.teste.ts), não estas permissões. As tentativas só entram pela função
    -- entrega_codigo_tentar (SECURITY DEFINER: confere a trava de 3 erros e compara o resumo); a gestão só lê quantas foram e
    -- se acertaram. As liberações do caixa, a gestão lê e grava
    -- (só de inserção). O worker não precisa de nada disso.
    REVOKE ALL ON entrega_codigo, entrega_codigo_tentativa, entrega_codigo_liberacao FROM erp_worker;
    REVOKE ALL ON entrega_codigo FROM erp_app;
    GRANT SELECT (entrega_id, sal, criado_em), INSERT ON entrega_codigo TO erp_app;
    REVOKE INSERT, UPDATE ON entrega_codigo_tentativa FROM erp_app;
    REVOKE UPDATE ON entrega_codigo_liberacao FROM erp_app;
    -- E29 parte 4 (migração 0109, decisão 0073): o "Problema na entrega" e a retirada pelos motoboys do iFood, só de inserção
    -- (a gestão grava e lê; ninguém muda). O worker só lê o problema e não lê a retirada do iFood.
    REVOKE UPDATE ON entrega_problema, entrega_ifood_retirada, entrega_ifood_retirada_anulada FROM erp_app;
    REVOKE INSERT, UPDATE ON entrega_problema FROM erp_worker;
    REVOKE ALL ON entrega_ifood_retirada, entrega_ifood_retirada_anulada FROM erp_worker;
    -- O aviso no celular da equipe (migração 0109): a gestão liga e para o aviso do próprio aparelho (grava a inscrição e o fim),
    -- sem nunca ler o endereço nem as chaves do aparelho, nem os envios. O worker lê, termina e esvazia as inscrições (não cria)
    -- e cria e anda os envios.
    REVOKE ALL ON equipe_aviso_inscricao, equipe_aviso_envio FROM erp_app;
    GRANT SELECT (id, usuario_id, sessao_id, endpoint_resumo, criada_em, fim_em, fim_motivo), INSERT, UPDATE (fim_em, fim_motivo) ON equipe_aviso_inscricao TO erp_app;
    REVOKE INSERT ON equipe_aviso_inscricao FROM erp_worker;
    -- Pagar na entrega (migração 0110, decisão 0073, E29 parte 5): dinheiro. O pedido para pagar na entrega só a loja grava (no
    -- "Pagar"); a gestão só lê. O que o motoboy recebeu e a falta registrada pelo caixa, a gestão grava (só inserção; os
    -- gatilhos conferem); o Pago continua só pelo caminho do caixa. O worker não precisa de nada disso.
    -- Revisão do PR 414: a justificativa da forma diferente (M1) e a liberação das contas suspensas pelos sócios (M2), também só
    -- de inserção pela gestão; o worker não lê nada disso.
    REVOKE ALL ON loja_pedido_na_entrega, entrega_recebimento, entrega_recebimento_falta, entrega_recebimento_forma_diferente,
      loja_na_entrega_liberacao, loja_na_entrega_cancelamento, loja_na_entrega_decisao FROM erp_worker;
    REVOKE INSERT, UPDATE ON loja_pedido_na_entrega FROM erp_app;
    REVOKE UPDATE ON entrega_recebimento, entrega_recebimento_falta, entrega_recebimento_forma_diferente, loja_na_entrega_liberacao,
      loja_na_entrega_cancelamento, loja_na_entrega_decisao FROM erp_app;
    -- Totens de autoatendimento (migração 0118, decisão 0066, PR T1a): a gestão cadastra o totem, gera e encerra os códigos
    -- de pareamento e revoga, só nas colunas dela (o código sem a hora: o banco põe a hora e o prazo); nunca lê o sal, o
    -- resumo do código nem o do token do aparelho, nem as tentativas de pareamento (só as funções do banco, chamadas pelo
    -- papel do totem, gravam o pareamento). O worker não lê nenhuma delas (a vigia do sinal, PR T1b, é uma função do banco),
    -- menos o número e o nome do totem, desde a 0167 (o texto do aviso do Pix pago sem confirmação; decisão 0066, H270 a H274).
    REVOKE ALL ON totem, totem_codigo, totem_tentativa FROM erp_app, erp_worker;
    GRANT SELECT (id, unidade_id, nome, criado_em, criado_por, pareado_em, pareado_por, revogado_em, revogado_por),
      INSERT (unidade_id, nome, criado_por), UPDATE (revogado_em, revogado_por) ON totem TO erp_app;
    GRANT SELECT (id, totem_id, criado_em, criado_por, expira_em, encerrado_em, encerramento),
      INSERT (totem_id, sal, resumo, criado_por), UPDATE (encerrado_em, encerramento) ON totem_codigo TO erp_app;
    -- A TV de retirada (migração 0157, decisão 0077; ideia 28, PR 4), no molde do totem: a gestão cadastra a TV, gera e encerra
    -- os códigos e revoga, só nas colunas dela; nunca lê o sal, o resumo do código nem o do token, nem as tentativas. O worker,
    -- nenhuma delas.
    REVOKE ALL ON painel_tv, painel_tv_codigo, painel_tv_tentativa FROM erp_app, erp_worker;
    GRANT SELECT (id, unidade_id, nome, criado_em, criado_por, pareado_em, pareado_por, revogado_em, revogado_por),
      INSERT (unidade_id, nome, criado_por), UPDATE (revogado_em, revogado_por) ON painel_tv TO erp_app;
    GRANT SELECT (id, tv_id, criado_em, criado_por, expira_em, encerrado_em, encerramento),
      INSERT (tv_id, sal, resumo, criado_por), UPDATE (encerrado_em, encerramento) ON painel_tv_codigo TO erp_app;
    -- Batimento do totem (migração 0121, PR T1b): a última conexão só a batida grava (função do papel do totem); os episódios
    -- "sem sinal" e os lembretes só a vigia grava (função do worker). A gestão só LÊ a última conexão (Configurações, Totens)
    -- e, dos episódios, o número e quando acabaram (o alerta do episódio que acabou aparece resolvido pelo sistema). O worker,
    -- nenhuma delas (só a função).
    REVOKE ALL ON totem_conexao, totem_sem_sinal, totem_sem_sinal_lembrete FROM erp_app, erp_worker;
    GRANT SELECT (totem_id, ultima_em) ON totem_conexao TO erp_app;
    GRANT SELECT (id, fim_em) ON totem_sem_sinal TO erp_app;
    -- O Pix do totem pago e ainda sem confirmação (migração 0167, decisão 0066, H270 a H274): a gestão (o aviso autenticado do
    -- provedor) e o worker (a conferência) gravam o fato "o provedor disse pago"; só o worker marca o aviso à equipe (a vigia).
    REVOKE ALL ON totem_pago_visto FROM erp_app, erp_worker;
    GRANT SELECT, INSERT (loja_pagamento_id, pago_em, origem) ON totem_pago_visto TO erp_app;
    GRANT SELECT, INSERT (loja_pagamento_id, pago_em, origem), UPDATE (aviso_id) ON totem_pago_visto TO erp_worker;
    -- O texto do aviso traz o nome do totem: o worker lê só o número e o nome (nunca o token, o pareamento ou os códigos).
    GRANT SELECT (id, nome) ON totem TO erp_worker;
    -- Senha do dia (migração 0123, decisão 0066, PR T2b): só o gatilho da confirmação do totem grava (SECURITY DEFINER); a
    -- gestão e o worker só leem (a senha e o contador do dia, sem dado pessoal).
    REVOKE INSERT, UPDATE ON pedido_senha, pedido_senha_dia FROM erp_app, erp_worker;
    -- Pacote contábil (migração 0181, decisão 0082): quem gera, marca o envio e cadastra os dados da empresa é a gestão (com
    -- contabil.gerar e configuracao.gerenciar). O worker só lê (o aviso "o mês mudou depois do envio" vem num PR seguinte).
    -- A gestão fica com o UPDATE em contabil_pacote e contabil_pacote_versao: os gatilhos travam a linha (FOR UPDATE), e os
    -- gatilhos de "nada muda" recusam qualquer mudança de verdade.
    REVOKE INSERT, UPDATE ON empresa_cadastro, contabil_pacote, contabil_pacote_versao, contabil_pacote_entrega FROM erp_worker;
    -- Os degraus do escalonamento do chamado da mesa (migração 0199, revisão do PR 735, L3): só o worker grava; a gestão só lê.
    -- Com a condição: os testes de migrações de antes aplicam estas permissões sem a 0199.
    DO $mesa0199$ BEGIN
      IF to_regclass('public.mesa_chamado_degrau') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON mesa_chamado_degrau FROM erp_app;
        REVOKE UPDATE ON mesa_chamado_degrau FROM erp_worker;
      END IF;
    END $mesa0199$;
    -- Base do financeiro completo (migração 0185, decisão 0079): contas, saldo inicial e plano de contas são da gestão (com
    -- financeiro.gerenciar). O worker só lê (os lançamentos automáticos dos próximos PRs apontam para elas, não as mudam).
    -- Com a condição: os testes de migrações de antes (ex.: o da 0181) aplicam estas permissões sem a 0185.
    DO $fin0185$ BEGIN
      IF to_regclass('public.fin_conta') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_conta, fin_conta_saldo_inicial, fin_categoria FROM erp_worker;
      END IF;
      -- Contas a pagar (migração 0197, E30 PR 2): a gestão lança, muda, cancela e anexa; o worker só lê (a compra recebida do
      -- PR 6 diz depois se ele passa a lançar). A gestão fica com o UPDATE em fin_conta_pagar: os gatilhos travam a linha
      -- (FOR UPDATE) e o de "nada muda" recusa qualquer mudança de verdade.
      IF to_regclass('public.fin_conta_pagar') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_conta_pagar, fin_conta_pagar_versao, fin_conta_pagar_parcela, fin_conta_pagar_cancelamento, fin_conta_pagar_anexo FROM erp_worker;
        -- A gestão grava por coluna, sem o número nem a hora (revisão do PR 727, L8): ninguém escolhe o id (OVERRIDING SYSTEM
        -- VALUE) nem a hora do registro; o banco põe os dois.
        REVOKE INSERT ON fin_conta_pagar, fin_conta_pagar_versao, fin_conta_pagar_parcela, fin_conta_pagar_cancelamento, fin_conta_pagar_anexo FROM erp_app;
        GRANT INSERT (unidade_id, origem, criado_por) ON fin_conta_pagar TO erp_app;
        GRANT INSERT (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) ON fin_conta_pagar_versao TO erp_app;
        GRANT INSERT (versao_id, numero, vencimento, valor_centavos, linha_digitavel) ON fin_conta_pagar_parcela TO erp_app;
        GRANT INSERT (conta_id, motivo, por) ON fin_conta_pagar_cancelamento TO erp_app;
        GRANT INSERT (conta_id, tipo, conteudo, largura, altura, sha256, nome, por) ON fin_conta_pagar_anexo TO erp_app;
      END IF;
      -- Aprovar a conta a pagar (migração 0200, E30 PR 3): a gestão grava por coluna (sem o número nem a hora); o worker só lê.
      IF to_regclass('public.fin_conta_pagar_aprovacao') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_conta_pagar_aprovacao FROM erp_worker;
        REVOKE INSERT ON fin_conta_pagar_aprovacao FROM erp_app;
        GRANT INSERT (conta_id, versao, por) ON fin_conta_pagar_aprovacao TO erp_app;
      END IF;
      -- Pagar (migração 0202, E30 PR 4): a gestão grava por coluna (sem o número nem a hora); o worker só lê.
      IF to_regclass('public.fin_conta_pagar_baixa') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_conta_pagar_baixa, fin_conta_pagar_baixa_comprovante, fin_conta_pagar_baixa_estorno FROM erp_worker;
        REVOKE INSERT ON fin_conta_pagar_baixa, fin_conta_pagar_baixa_comprovante, fin_conta_pagar_baixa_estorno FROM erp_app;
        GRANT INSERT (conta_id, versao, parcela, conta_financeira_id, dia, principal_centavos, juros_centavos, multa_centavos, desconto_centavos, chave, por) ON fin_conta_pagar_baixa TO erp_app;
        GRANT INSERT (baixa_id, tipo, conteudo, largura, altura, sha256, nome) ON fin_conta_pagar_baixa_comprovante TO erp_app;
        GRANT INSERT (baixa_id, motivo, por) ON fin_conta_pagar_baixa_estorno TO erp_app;
      END IF;
      -- Aviso de vencimento (migração 0205, E30 PR 5b): só o worker grava a marca (por coluna, sem a hora); a gestão só lê.
      IF to_regclass('public.fin_conta_pagar_aviso') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_conta_pagar_aviso FROM erp_app, erp_worker;
        GRANT INSERT (conta_id, dia, tipo, versao, parcela, vencimento, falta_centavos, aviso_id) ON fin_conta_pagar_aviso TO erp_worker;
      END IF;
      -- O resumo das contas a pagar (migração 0230): só o worker grava a marca (por coluna, sem a hora); a gestão só lê.
      IF to_regclass('public.fin_conta_pagar_resumo') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_conta_pagar_resumo FROM erp_app, erp_worker;
        GRANT INSERT (unidade_id, dia, atrasadas, vencem_hoje, falta_centavos, aviso_id) ON fin_conta_pagar_resumo TO erp_worker;
      END IF;
      -- A compra recebida vira conta a pagar (migração 0212, E30 PR 6): QUEM GRAVA A CONTA DA COMPRA É O WORKER, por coluna (sem
      -- o número nem a hora): a conta, a versão, a parcela, o cancelamento da entrada desfeita, a ligação com a entrada e os
      -- acertos. A gestão só lê a ligação e os acertos; o vencimento informado na entrada é da gestão (junto da entrada), por coluna.
      IF to_regclass('public.fin_conta_pagar_compra') IS NOT NULL THEN
        GRANT INSERT (unidade_id, origem, criado_por) ON fin_conta_pagar TO erp_worker;
        -- Os gatilhos das contas travam a linha da conta (FOR UPDATE), que pede o UPDATE; o gatilho de "nada muda" recusa
        -- qualquer mudança de verdade (como na gestão).
        GRANT UPDATE ON fin_conta_pagar TO erp_worker;
        GRANT INSERT (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) ON fin_conta_pagar_versao TO erp_worker;
        GRANT INSERT (versao_id, numero, vencimento, valor_centavos, linha_digitavel) ON fin_conta_pagar_parcela TO erp_worker;
        GRANT INSERT (conta_id, motivo, por) ON fin_conta_pagar_cancelamento TO erp_worker;
        REVOKE INSERT, UPDATE ON fin_conta_pagar_compra, fin_conta_pagar_compra_acerto, fin_compra_inicio, estoque_entrada_vencimento, estoque_entrada_item_informado, fin_compra_tentativa, fin_compra_falha_aviso FROM erp_app, erp_worker;
        GRANT INSERT (movimento_id, item_id, valor_centavos, linhas, linhas_sem_custo) ON estoque_entrada_item_informado TO erp_app;
        GRANT INSERT (movimento_id, erro) ON fin_compra_tentativa TO erp_worker;
        GRANT INSERT (movimento_id, aviso_id) ON fin_compra_falha_aviso TO erp_worker;
        GRANT INSERT (conta_id, movimento_id) ON fin_conta_pagar_compra TO erp_worker;
        GRANT INSERT (conta_id, movimento_id, acao, aviso_id) ON fin_conta_pagar_compra_acerto TO erp_worker;
        GRANT INSERT (movimento_id, vence_em, por) ON estoque_entrada_vencimento TO erp_app;
      END IF;
      -- Os avisos da compra sem prazo e sem valor (migração 0231): só o worker grava a marca (por coluna, sem a hora); a gestão só lê.
      IF to_regclass('public.fin_compra_sem_valor_aviso') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_compra_sem_prazo_aviso, fin_compra_sem_valor_aviso FROM erp_app, erp_worker;
        GRANT INSERT (conta_id, aviso_id) ON fin_compra_sem_prazo_aviso TO erp_worker;
        GRANT INSERT (movimento_id, aviso_id) ON fin_compra_sem_valor_aviso TO erp_worker;
      END IF;
      -- Despesas fixas (migração 0214, E30 PR 7): a gestão lança e muda o modelo, aprova e lança a conta do mês à mão; o worker
      -- gera a conta do mês pelo "repetir" (a conta, a versão e a parcela já são dele pela 0212), a ligação, a aprovação herdada
      -- do modelo (o gatilho só deixa essa) e o aviso de falha. Tudo por coluna, sem o número nem a hora. O worker trava o
      -- modelo (FOR UPDATE, que pede o UPDATE; o gatilho de "nada muda" recusa qualquer mudança de verdade).
      IF to_regclass('public.fin_despesa_fixa') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_despesa_fixa, fin_despesa_fixa_versao, fin_despesa_fixa_rateio, fin_despesa_fixa_aprovacao, fin_conta_pagar_despesa_fixa, fin_despesa_fixa_falha, fin_compra_demora_aviso FROM erp_app, erp_worker;
        GRANT INSERT (movimento_id, aviso_id) ON fin_compra_demora_aviso TO erp_worker;
        GRANT INSERT (unidade_id, criado_por) ON fin_despesa_fixa TO erp_app;
        GRANT UPDATE ON fin_despesa_fixa TO erp_app, erp_worker;
        GRANT INSERT (despesa_id, versao, fornecedor_id, categoria_id, descricao, valor_centavos, dia_vencimento, repetir, desde, motivo, chave, por) ON fin_despesa_fixa_versao TO erp_app;
        GRANT INSERT (versao_id, frente, centesimos) ON fin_despesa_fixa_rateio TO erp_app;
        GRANT INSERT (despesa_id, versao, por) ON fin_despesa_fixa_aprovacao TO erp_app;
        GRANT INSERT (conta_id, despesa_id, mes, despesa_versao_id, automatica, despesa_aprovacao_id) ON fin_conta_pagar_despesa_fixa TO erp_worker;
        GRANT INSERT (conta_id, despesa_id, mes, despesa_versao_id, automatica, despesa_aprovacao_id, valor_enviado, vencimento_enviado) ON fin_conta_pagar_despesa_fixa TO erp_app;
        GRANT INSERT (conta_id, versao, por) ON fin_conta_pagar_aprovacao TO erp_worker;
        GRANT INSERT (despesa_id, mes, erro, aviso_id) ON fin_despesa_fixa_falha TO erp_worker;
      END IF;
      -- A prestação do motoboy vira conta a pagar (migração 0219, E30 PR 8): quem grava é o worker (a conta, a versão, a parcela e
      -- o cancelamento já são dele pela 0212), por coluna, sem o número nem a hora: a ligação, os acertos, as tentativas e os
      -- avisos. A gestão só lê.
      IF to_regclass('public.fin_conta_pagar_motoboy') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_motoboy_inicio, fin_conta_pagar_motoboy, fin_conta_pagar_motoboy_acerto, fin_automatico_tentativa, fin_automatico_aviso FROM erp_app, erp_worker;
        GRANT INSERT (conta_id, prestacao_id, geracao) ON fin_conta_pagar_motoboy TO erp_worker;
        GRANT INSERT (ajuste_id, conta_id, acao, aviso_id) ON fin_conta_pagar_motoboy_acerto TO erp_worker;
        GRANT INSERT (origem, alvo, erro) ON fin_automatico_tentativa TO erp_worker;
        GRANT INSERT (origem, alvo, tipo, aviso_id) ON fin_automatico_aviso TO erp_worker;
        -- Para saber o devido de cada prestação (o valor pela regra, as diárias e as diferenças), o worker passa a ler a
        -- prestação (só ler; gravar continua só da gestão).
        GRANT SELECT ON entrega_prestacao, entrega_prestacao_item, entrega_prestacao_diaria, entrega_prestacao_ajuste TO erp_worker;
      END IF;
      -- Os pagamentos sem caixa no financeiro (migração 0224, E30 PR 10, a T6a): o lançamento e as linhas por coluna, sem o
      -- número nem a hora, para os dois (a gestão lança o dia da sorveteria; o worker, o fechamento do caixa e o dia sem caixa:
      -- um gatilho recusa cada um fora do que é dele). Os fatos de cada dia sem caixa só o worker grava, por coluna; a gestão lê.
      IF to_regclass('public.fin_lancamento_sem_caixa') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_lancamento, fin_lancamento_linha, fin_lancamento_sem_caixa, fin_sem_caixa_inicio FROM erp_app, erp_worker;
        GRANT INSERT (unidade_id, origem_tipo, origem_id, versao, natureza, evento_id, motivo) ON fin_lancamento TO erp_app, erp_worker;
        GRANT INSERT (lancamento_id, competencia, tipo, forma, bandeira, canal, quantidade, valor_centavos) ON fin_lancamento_linha TO erp_app, erp_worker;
        GRANT INSERT (tipo, pagamento_id, lancamento_id, forma, canal, valor_centavos) ON fin_lancamento_sem_caixa TO erp_worker;
      END IF;
      -- As taxas do cartão e os valores a receber (migração 0229, E30 PR 11): as taxas só a gestão grava (o cadastro manual), por
      -- coluna, sem o número nem a hora; o worker só lê. O valor a receber de cada venda e o previsto só o worker grava, por coluna,
      -- sem o número nem a hora; a gestão só lê. O começo (fin_recebivel_inicio) ninguém grava.
      IF to_regclass('public.fin_recebivel') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON fin_taxa, fin_taxa_versao, fin_recebivel, fin_recebivel_previsto, fin_recebivel_inicio FROM erp_app, erp_worker;
        GRANT INSERT (unidade_id, maquininha, forma, bandeira, criado_por) ON fin_taxa TO erp_app;
        GRANT INSERT (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, motivo, chave, por) ON fin_taxa_versao TO erp_app;
        GRANT INSERT (unidade_id, fato, fato_id, lancamento_id, maquininha, forma, bandeira, dia_da_venda, dia_do_fato, bruto_centavos) ON fin_recebivel TO erp_worker;
        GRANT INSERT (recebivel_id, versao, taxa_id, taxa_versao, taxa_centavos, liquido_centavos, data_prevista, motivo) ON fin_recebivel_previsto TO erp_worker;
      END IF;
      -- O movimento dos sócios (migração 0220, E30 PR 9): só a gestão grava, por coluna (sem o número nem a hora); o worker não
      -- grava e só lê qual conta o sócio pagou (só os sócios veem o movimento, resposta R6).
      IF to_regclass('public.fin_socio_movimento') IS NOT NULL THEN
        REVOKE ALL ON fin_socio_movimento, fin_socio_movimento_estorno FROM erp_worker;
        -- O worker só precisa saber QUAL conta o sócio pagou e quem (o aviso de vencimento, D58, e o aviso das rotinas automáticas
        -- quando a conta paga pelo sócio recebe um acerto, revisão do PR 775, B1): por coluna, o movimento, a conta, o sócio e a hora
        -- em que o aporte foi lançado ("em", para o aviso resolvido) e o estorno; nunca o valor, o dia do movimento nem a descrição.
        GRANT SELECT (id, conta_pagar_id, socio_id, em) ON fin_socio_movimento TO erp_worker;
        GRANT SELECT (movimento_id) ON fin_socio_movimento_estorno TO erp_worker;
        REVOKE INSERT, UPDATE ON fin_socio_movimento, fin_socio_movimento_estorno FROM erp_app;
        GRANT INSERT (unidade_id, socio_id, tipo, valor_centavos, dia, conta_financeira_id, conta_pagar_id, descricao, chave, por) ON fin_socio_movimento TO erp_app;
        GRANT INSERT (movimento_id, motivo, por) ON fin_socio_movimento_estorno TO erp_app;
      END IF;
      -- Importar o extrato (migração 0232, E30 PR 13): só a gestão grava, por coluna (sem o número, a hora, o resumo do arquivo,
      -- a chave nem a geração: o banco põe). O worker não lê nem grava nada do extrato (L6 da revisão do PR 787; a conciliação do
      -- PR 14 decide se ele precisa).
      IF to_regclass('public.fin_extrato_importacao') IS NOT NULL THEN
        REVOKE ALL ON fin_extrato_modelo, fin_extrato_importacao, fin_extrato_estorno, fin_extrato_linha, fin_extrato_linha_valida FROM erp_worker;
        REVOKE INSERT, UPDATE ON fin_extrato_modelo, fin_extrato_importacao, fin_extrato_estorno, fin_extrato_linha, fin_extrato_linha_valida FROM erp_app;
        GRANT INSERT (importacao_id, motivo, por) ON fin_extrato_estorno TO erp_app;
        GRANT INSERT (unidade_id, nome, separador, codificacao, linhas_antes, formato_data, decimal, coluna_data, coluna_descricao, coluna_valor, coluna_entrada, coluna_saida, coluna_identificador, por) ON fin_extrato_modelo TO erp_app;
        GRANT INSERT (unidade_id, conta_id, formato, modelo_id, arquivo, nome, conta_no_banco, inicio, fim, saldo_centavos, saldo_dia, linhas_no_arquivo, linhas_novas, linhas_ja_importadas, linhas_ignoradas, linhas_divergentes, divergencias, por) ON fin_extrato_importacao TO erp_app;
        GRANT INSERT (importacao_id, conta_id, linha_no_arquivo, dia, valor_centavos, descricao, identificador, ordem, tipo_no_banco) ON fin_extrato_linha TO erp_app;
      END IF;
      -- A conciliação do extrato (migração 0239, E30 PR 14): só a gestão grava (a pessoa confirma cada par; nada roda no worker), por
      -- coluna (sem o número, a hora, a diferença, o valor de cada item, a versão do previsto nem a geração: o banco põe). O worker não
      -- lê nem grava nada da conciliação, como do extrato.
      IF to_regclass('public.fin_conciliacao') IS NOT NULL THEN
        REVOKE ALL ON fin_conciliacao, fin_conciliacao_linha, fin_conciliacao_item, fin_conciliacao_desfeita, fin_conciliacao_vigente FROM erp_worker;
        REVOKE INSERT, UPDATE ON fin_conciliacao, fin_conciliacao_linha, fin_conciliacao_item, fin_conciliacao_desfeita, fin_conciliacao_vigente FROM erp_app;
        GRANT INSERT (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, observacao, origem, por) ON fin_conciliacao TO erp_app;
        GRANT INSERT (conciliacao_id, linha_id, papel) ON fin_conciliacao_linha TO erp_app;
        GRANT INSERT (conciliacao_id, baixa_id, recebivel_id, socio_movimento_id) ON fin_conciliacao_item TO erp_app;
        GRANT INSERT (conciliacao_id, motivo, por) ON fin_conciliacao_desfeita TO erp_app;
      END IF;
      -- O "já pago" na entrada e a fatura do cartão (migração 0243, E30 PR 6b): o "já pago" é da gestão, junto da entrada, por
      -- coluna (sem a hora). A fatura, os itens e o fechamento ninguém grava direto: só os gatilhos e as funções da 0243
      -- (SECURITY DEFINER), com a trava do cartão. O worker fecha a fatura e grava o pagamento da entrada só pelas duas funções
      -- dele (FUNCOES_DO_WORKER), e não lê os itens da fatura (a retirada do sócio no cartão está neles; só o total sai da
      -- função). A gestão não chama nenhuma das três funções.
      IF to_regclass('public.fin_cartao_fatura') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON estoque_entrada_pago, fin_cartao_fatura, fin_cartao_fatura_item, fin_cartao_fatura_fechamento FROM erp_app, erp_worker;
        GRANT INSERT (movimento_id, forma, conta_financeira_id, socio_id, por) ON estoque_entrada_pago TO erp_app;
        REVOKE ALL ON fin_cartao_fatura_item FROM erp_worker;
        -- A entrada com "já pago" desfeita antes de a conta nascer (revisão do PR 813): só o worker grava a marca do aviso.
        REVOKE INSERT, UPDATE ON fin_compra_pago_desfeita_aviso FROM erp_app, erp_worker;
        GRANT INSERT (movimento_id, aviso_id) ON fin_compra_pago_desfeita_aviso TO erp_worker;
      END IF;
    END $fin0185$;
    -- Os erros da conferência dos pagamentos online (migração 0195; revisão do PR 719, L7): só o worker conta, zera e desiste,
    -- e só nas colunas que usa (como totem_pago_visto); a gestão não tem nada. Com a condição, como a da 0185: os testes das
    -- migrações de antes aplicam estas permissões sem a 0195.
    DO $lpe0195$ BEGIN
      IF to_regclass('public.loja_pagamento_erro') IS NOT NULL THEN
        REVOKE ALL ON loja_pagamento_erro FROM erp_app, erp_worker;
        GRANT SELECT (loja_pagamento_id, seguidos, total, ultima_em, desistiu_em), INSERT (loja_pagamento_id),
          UPDATE (seguidos, total, ultima_em, desistiu_em) ON loja_pagamento_erro TO erp_worker;
      END IF;
    END $lpe0195$;
    -- Funções (migração 0053): o aplicativo e o worker executam todas. Fica AQUI (e não só no papeis.ts) para os testes
    -- que aplicam estas permissões terem o mesmo que a implantação: num PostgreSQL novo (o CI), os papéis nascem depois
    -- das migrações, e as funções novas (como as da 0079, decisão 0061) ficavam sem EXECUTE para eles.
    GRANT EXECUTE ON ALL ROUTINES IN SCHEMA public TO erp_app, erp_worker;
    -- Menos as do Clube que são de um caminho só (migração 0097): entrar no Clube (e o presente de aniversário de uma conta)
    -- é da loja; liberar e recusar a entrada, da gestão; vencer as entradas sem conferência, do worker.
    REVOKE EXECUTE ON FUNCTION clube_entrada_conferir(integer, text, text, date, text, jsonb, boolean, text[], boolean, text, text, text), clube_presente_aniversario(integer) FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_entrada_liberar(bigint, integer, text), clube_entrada_recusar(bigint, integer, text) FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_entradas_vencer(integer) FROM erp_app;
    -- O convênio no delivery (migração 0077): o sal e a busca pelo resumo do CPF são só da loja (Segurança S9, B1 da revisão do PR
    -- 790): com o sal e a busca, o worker confirmaria CPFs por tentativa. Com a condição: os testes das migrações de antes da 0077
    -- aplicam estas permissões sem elas.
    DO $s9conv$ BEGIN
      IF to_regprocedure('loja_convenio_para_conferir(integer, text)') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION loja_convenio_para_conferir(integer, text), loja_convenio_pessoa_do_resumo(integer, text, text, text) FROM erp_worker;
      END IF;
    END $s9conv$;
    -- Os presentes do worker, uma conta por transação (migração 0210): só o worker. Com a condição: os testes de migrações de
    -- antes aplicam estas permissões sem a 0210.
    DO $clube0210$ BEGIN
      IF to_regprocedure('clube_presentes_candidatas(integer, integer, integer)') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION clube_presentes_candidatas(integer, integer, integer), clube_presente_sentimos_falta_dar(integer, text) FROM erp_app;
      END IF;
    END $clube0210$;
    -- Migração 0098: pedir a cortesia de aniversário é da loja (o worker não dá mais o presente de aniversário); refazer a
    -- comparação é só dos gatilhos; "Está certo" e "Tirar do Clube", só da gestão.
    REVOKE EXECUTE ON FUNCTION clube_cortesia_pedir(integer), clube_cortesia_disponivel(integer), clube_alteracao_reconferir(integer, text) FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_alteracao_certo(bigint, integer, text), clube_alteracao_tirar(bigint, integer, text) FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION producao_alertas_de_alergia(bigint[]) FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION pedido_item_para_quem_limpar(integer) FROM erp_app;
    -- A entrada no Clube que espera a conferência, para a cópia dos dados: só a loja (a da própria conta).
    REVOKE EXECUTE ON FUNCTION clube_entrada_da_sessao(text) FROM erp_app, erp_worker;
    -- O código do Clube para a comanda: pedir é só da loja (pela sessão); a limpeza dos vencidos, só do worker.
    REVOKE EXECUTE ON FUNCTION clube_codigo_comanda_novo(text), clube_codigo_comanda_livre(text[]) FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_codigos_comanda_limpar() FROM erp_app;
    -- Migração 0100: guardar o carrinho do membro é só da loja; apagar os carrinhos vencidos, só do worker.
    REVOKE EXECUTE ON FUNCTION clube_carrinho_guardar(integer, text, jsonb) FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_carrinhos_vencer() FROM erp_app;
    -- Migração 0108: enviar a campanha e ver a prévia são da gestão (o código confere clube.enviar_campanhas); criar os avisos
    -- de vencimento, do worker; o descadastro pela notificação, da loja.
    REVOKE EXECUTE ON FUNCTION clube_campanha_enviar(integer, integer, integer, text), clube_campanha_previa(integer), clube_campanha_resumo(integer), clube_pode_enviar_campanhas(integer), clube_ofertas_descadastrar(text) FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_avisos_de_vencimento(integer), clube_ofertas_descadastrar(text), clube_campanha_resumo(integer) FROM erp_app;
    -- A tentativa do código da entrega (migração 0104) é da gestão (o motoboy); o worker não executa.
    REVOKE EXECUTE ON FUNCTION entrega_codigo_tentar(integer, bytea, uuid, integer, timestamptz) FROM erp_worker;
    -- Migração 0106: o Clube na comanda é da gestão (o atendente e o caixa); o worker não executa.
    REVOKE EXECUTE ON FUNCTION clube_comanda_identificar(integer, text, integer), clube_comanda_tirar(integer, integer), clube_comanda_para_outra(integer, integer, integer),
      clube_comanda_alerta(integer), clube_comanda_cortesia(integer, integer), clube_comanda_trocar(integer, integer, integer),
      clube_comanda_cortesia_disponivel(integer) FROM erp_worker;
    -- Migração 0111 (ajuste 5c): o teto do dia (H109) é ajudante das funções do banco (o pedido pelo app na mesa vai usá-lo de
    -- dentro de uma função própria); nem a gestão nem o worker o chamam direto.
    REVOKE EXECUTE ON FUNCTION clube_comanda_ganha_pontos_hoje(integer, integer) FROM erp_app, erp_worker;
    -- Migração 0112: ligar o celular da mesa, trocar pontos pela mesa e ler o próprio celular são da loja (amarradas ao
    -- segredo do celular); os membros dos celulares da comanda (nome e alerta), da gestão; o worker não executa nenhuma.
    REVOKE EXECUTE ON FUNCTION clube_mesa_ligar(text, text), clube_mesa_trocar(text, text, integer, integer), clube_mesa_para_outra(text, text, integer), clube_mesa_da_sessao(text, text), clube_mesa_previa(text), clube_mesa_sessao(text),
      clube_mesa_presente(text, text, integer), clube_mesa_presente_da_sessao(text) FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION clube_mesa_membros(integer) FROM erp_worker;
    -- Migração 0118: parear, achar o totem pelo token e registrar a recusa de acesso são só do papel do totem
    -- (FUNCOES_DO_TOTEM).
    REVOKE EXECUTE ON FUNCTION totem_pareamento_tentar(text, text, text), totem_pareamento_usar(bigint, text), totem_do_token(text),
      totem_acesso_recusado(text, integer, text) FROM erp_app, erp_worker;
    -- Migração 0157: parear a TV, achar a TV pelo token, registrar a recusa e ler a fila da TV são só do papel do totem (o app da
    -- TV é o do totem; FUNCOES_DO_TOTEM).
    REVOKE EXECUTE ON FUNCTION painel_pareamento_tentar(text, text, text), painel_pareamento_usar(bigint, text), painel_do_token(text),
      painel_acesso_recusado(text, integer, text), painel_fila(text) FROM erp_app, erp_worker;
    -- Migração 0123: dar a senha do dia é só do gatilho (ninguém chama); ler a senha do próprio pedido é só do totem.
    REVOKE EXECUTE ON FUNCTION pedido_senha_dar(integer, timestamptz), totem_senha_do_pedido(text, integer) FROM erp_app, erp_worker;
    -- Migração 0207: o pago visto do cancelar é só do papel do totem (FUNCOES_DO_TOTEM). Com a condição: os testes das migrações de
    -- antes aplicam estas permissões sem a 0207.
    DO $tpv0207$ BEGIN
      IF to_regprocedure('totem_cobranca_pago_visto(text, integer)') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION totem_cobranca_pago_visto(text, integer) FROM erp_app, erp_worker;
      END IF;
    END $tpv0207$;
    -- Migração 0147 (H130 a H137): ler a senha do pedido pelo link (o "Acompanhe" do app) é só da loja (FUNCOES_DA_LOJA).
    REVOKE EXECUTE ON FUNCTION loja_senha_do_pedido(bytea) FROM erp_app, erp_worker;
    -- Migração 0158 (o "Acompanhe" público sem conta; decisão 0076): ler o pedido pelo link público é só da loja
    -- (FUNCOES_DA_LOJA); a regra com o instante, de ninguém (só a função sem instante e os testes). A gestão dá o link (a tabela,
    -- como as outras); o worker não precisa dela.
    REVOKE EXECUTE ON FUNCTION acompanhe_do_link(bytea), acompanhe_do_link_em(bytea, timestamptz) FROM erp_app, erp_worker;
    -- Migração 0175: a conta paga do resto zero do convênio pela loja é só da loja (FUNCOES_DA_LOJA). A gestão (caixa) e o worker
    -- (provedor) gravam a conta paga direto, pelos caminhos deles.
    REVOKE EXECUTE ON FUNCTION loja_conta_quitada_na_fatura(integer) FROM erp_app, erp_worker;
    REVOKE ALL ON pedido_acompanhe FROM erp_worker;
    -- Migração 0173 (o aviso "Senha 047 pronta" pelo Acompanhe; plano da senha, PR 10): a loja liga e para só pelas duas funções
    -- estreitas (FUNCOES_DA_LOJA), pelo resumo do segredo do link. A gestão não tem acesso nenhum. O worker lê, termina e esvazia
    -- a inscrição (não cria) e cria e anda os envios.
    REVOKE ALL ON acompanhe_aviso_inscricao, acompanhe_aviso_envio FROM erp_app;
    REVOKE INSERT ON acompanhe_aviso_inscricao FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION acompanhe_aviso_ligar(bytea, text, text, text, bytea), acompanhe_aviso_parar(bytea, bytea) FROM erp_app, erp_worker;
    -- Migração 0121: a batida é só do papel do totem (FUNCOES_DO_TOTEM); a vigia do sinal (sem parâmetro), só do worker; a
    -- regra com o instante (totem_sinal_vigiar_em), de nenhum papel (revisão do PR 440, B1: só a vigia e os testes, como dono).
    REVOKE EXECUTE ON FUNCTION totem_batimento(text), totem_sinal_vigiar_em(timestamptz) FROM erp_app, erp_worker;
    -- Migração 0161 (Totem T5-2a): o terminal do totem pelo token é só do papel do totem (FUNCOES_DO_TOTEM).
    REVOKE EXECUTE ON FUNCTION totem_cartao_terminal(text) FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION totem_sinal_vigiar() FROM erp_app;
    -- Migração 0124 (PR T3b, a conta do app no totem): ninguém lê nem grava os códigos do QR e as conexões direto. O totem
    -- pede o QR, a situação e desconecta (FUNCOES_DO_TOTEM); o celular, pela loja, vê a prévia, conecta, vê a própria conexão e
    -- desconecta (FUNCOES_DA_LOJA). A gestão e o worker não executam nenhuma (a revogação desconecta por um gatilho).
    REVOKE ALL ON totem_conta_codigo, totem_conta_conexao FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION totem_conta_sessao(text), totem_conta_arrumar(integer, timestamptz), totem_conta_codigo_novo(text, bytea),
      totem_conta_situacao(text, bigint), totem_conta_encerrar(text, text), totem_conta_previa(text, text), totem_conta_conectar(text, text, uuid),
      totem_conta_do_celular(text), totem_conta_sair_celular(text), totem_conta_confirmar(text) FROM erp_app, erp_worker;
    -- Migração 0141 (PR T3b parte 2a): as entradas da conta conectada ao totem são só do papel do totem (FUNCOES_DO_TOTEM); a regra
    -- "a conexão vale agora", só das funções do banco.
    REVOKE EXECUTE ON FUNCTION totem_conta_entradas(text, boolean), totem_conta_conexao_vale(totem_conta_conexao, timestamptz) FROM erp_app, erp_worker;
    -- Migração 0151 (PR T3b parte 2b): a autorização do desconto e da troca no celular. Ninguém lê nem grava a tabela direto; o
    -- totem pede a confirmação, vê a situação dela e lê os prêmios (FUNCOES_DO_TOTEM); o celular, pela loja, vê a confirmação e
    -- autoriza com os 2 dígitos (FUNCOES_DA_LOJA). Os ajudantes, só as funções do banco.
    REVOKE ALL ON totem_conta_autorizacao FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION totem_conta_conexao_do_totem(text), totem_conta_premios(text), totem_conta_saldo_para_trocar(integer),
      totem_conta_pedir_confirmacao(text, text, integer, integer, integer[]), totem_conta_autorizacao_situacao(text, bigint),
      totem_conta_confirmacao_do_celular(text), totem_conta_autorizar(text, uuid, text) FROM erp_app, erp_worker;
    -- Migração 0163 ("Chamar atendente" do totem, H25): chamar é só do papel do totem (FUNCOES_DO_TOTEM). A gestão lê os chamados
    -- e só marca o "atendido" (o fim e quem; a hora é do banco). O worker não lê nada.
    REVOKE ALL ON totem_chamado FROM erp_app, erp_worker;
    GRANT SELECT, UPDATE (fim, atendido_por) ON totem_chamado TO erp_app;
    REVOKE EXECUTE ON FUNCTION totem_chamado_abrir(text, text) FROM erp_app, erp_worker;
    -- Migração 0213 (Segurança S6, revisão do PR 769, L2): o alerta da ficha divergente do "Pagar" do totem é só do papel do totem.
    -- Com a condição: os testes das migrações de antes aplicam estas permissões sem a 0213.
    DO $tfd0213$ BEGIN
      IF to_regprocedure('totem_ficha_divergente_avisar(text, integer[])') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION totem_ficha_divergente_avisar(text, integer[]) FROM erp_app, erp_worker;
      END IF;
    END $tfd0213$;
    -- Migração 0160 (PR T3b parte 2c): o último pedido pago da conta conectada e confirmada é só do papel do totem
    -- (FUNCOES_DO_TOTEM). A gestão e o worker não executam.
    REVOKE EXECUTE ON FUNCTION totem_conta_ultimo_pedido(text), totem_repetir_itens(integer) FROM erp_app, erp_worker;
    -- Migração 0169 (A4, "Combina com" com dados reais): os mais pedidos juntos, só pares de ids, são só do totem (FUNCOES_DO_TOTEM).
    REVOKE EXECUTE ON FUNCTION totem_combina_com(text) FROM erp_app, erp_worker;
    -- Migração 0170 (o QR do Acompanhe na tela final do totem, decisão 0076): o sal do link da cobrança paga do próprio totem é só
    -- do papel do totem (FUNCOES_DO_TOTEM). A gestão dá o link pelo caminho dela (linkDoAcompanhe); o worker, nada.
    REVOKE EXECUTE ON FUNCTION totem_acompanhe_link(text, integer, bytea, bytea) FROM erp_app, erp_worker;
    -- Migração 0133 (Portão 3, M1): os dados pessoais da conta e do Clube pela sessão do aparelho são só da loja
    -- (FUNCOES_DA_LOJA). A gestão e o worker continuam lendo e gravando como antes, sem estas funções.
    REVOKE EXECUTE ON FUNCTION ${FUNCOES_DA_SESSAO_DA_LOJA.join(", ")} FROM erp_app, erp_worker;
    -- Migração 0137 (LGPD e aniversário, decisões do responsável de 26/12/2026): tirar o contato dos pedidos de uma conta apagada
    -- é da loja (na exclusão); a volta de hora em hora, do worker; os ajudantes (pode anonimizar? tem pedido pago?), de ninguém
    -- (só as funções do banco).
    REVOKE EXECUTE ON FUNCTION loja_pedido_anonimizavel(integer), loja_pedido_anonimizar(integer), loja_conta_anonimizar_pedidos(integer),
      clube_conta_tem_pedido_pago(integer) FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION loja_pedidos_anonimizar(integer) FROM erp_app;
    -- Migração 0143 (LGPD, o telefone de quem não recebeu o pagar na entrega; decisão do responsável de 26/12/2026): o resumo
    -- do telefone ninguém lê, nem a gestão nem o worker (só as funções do banco); a loja só grava (TABELAS_DA_LOJA). As
    -- funções novas também não são deles.
    REVOKE ALL ON loja_na_entrega_telefone, loja_na_entrega_telefone_vencido FROM erp_app, erp_worker;
    REVOKE EXECUTE ON FUNCTION loja_na_entrega_resolvido(integer), loja_na_entrega_suspensa(integer, bytea, text), loja_na_entrega_da_conta(integer, bytea),
      loja_na_entrega_telefone_conferir(integer), loja_na_entrega_telefone_prazo(), loja_na_entrega_telefone_venceu(integer) FROM erp_app, erp_worker;
    -- O prazo máximo do resumo (H32): a volta de hora em hora é do worker; a gestão não executa.
    REVOKE EXECUTE ON FUNCTION loja_na_entrega_telefones_vencer(integer) FROM erp_app;
    -- Migração 0177 (LGPD, a observação do item e o pedido parado; pendências B4 e B5 da 0053): os ajudantes novos (o prazo do
    -- pedido parado, a descrição do ticket sem a observação, "a mudança é só tirar a observação?") são só das funções do banco.
    REVOKE EXECUTE ON FUNCTION loja_pedido_parado_prazo(), producao_descricao_sem_observacao(text, text),
      pedido_item_tira_observacao(pedido_item, pedido_item) FROM erp_app, erp_worker;
    -- Migração 0204 (venda perdida, E33 PR 4, decisão 0081): o "sem venda" só o worker grava (a ronda de 5 em 5 minutos); a
    -- gestão (os Painéis) só lê. Com a condição, como a da 0185: os testes das migrações de antes aplicam estas permissões
    -- sem a 0204.
    DO $vp0204$ BEGIN
      IF to_regclass('public.produto_sem_venda') IS NOT NULL THEN
        REVOKE INSERT, UPDATE ON produto_sem_venda_ronda, produto_sem_venda, produto_sem_venda_fim FROM erp_app;
      END IF;
    END $vp0204$;
    -- As funções da fatura do cartão e do "já pago" na entrada (migração 0243, E30 PR 6b): pôr um valor na fatura é só dos
    -- gatilhos; fechar a fatura e gravar o pagamento da entrada, só do worker (a lista dele, abaixo). Depois do GRANT de todas as
    -- rotinas (acima), que as daria à gestão.
    DO $fin0243$ BEGIN
      IF to_regprocedure('fin_cartao_fatura_fechar(bigint)') IS NOT NULL THEN
        REVOKE EXECUTE ON FUNCTION fin_cartao_fatura_incluir(integer, date, bigint, text, bigint, integer, integer, bigint) FROM erp_app, erp_worker;
        REVOKE EXECUTE ON FUNCTION fin_cartao_fatura_fechar(bigint), fin_compra_pagar_na_entrada(integer) FROM erp_app;
      END IF;
    END $fin0243$;
    -- Segurança S11 (achado da revisão do PR 790): o worker não grava em identidade, sessão nem permissão (só o que as tarefas
    -- dele fazem, ESCRITAS_DE_IDENTIDADE_DO_WORKER) e só executa as funções SECURITY DEFINER da lista dele (FUNCOES_DO_WORKER).
    -- Fica no FIM, depois de todas as permissões de cima: tira o que elas deram. Com a condição (a tabela ou a função existe),
    -- para os testes das migrações de antes.
    DO $s11$
    DECLARE t text; f record;
    BEGIN
      FOREACH t IN ARRAY ARRAY[${listaSql(IDENTIDADE_SEM_ESCRITA_DO_WORKER)}] LOOP
        IF to_regclass('public.' || t) IS NOT NULL THEN EXECUTE format('REVOKE INSERT, UPDATE, DELETE ON %I FROM erp_worker', t); END IF;
      END LOOP;
      FOREACH t IN ARRAY ARRAY[${ESCRITAS_DE_IDENTIDADE_DO_WORKER.map((g) => `'${g.replace(/'/g, "''")}'`).join(", ")}] LOOP
        IF to_regclass('public.' || split_part(split_part(t, ' ON ', 2), ' ', 1)) IS NOT NULL THEN EXECUTE t; END IF;
      END LOOP;
      -- As funções e também as procedures (S11a-2, L2 da revisão do PR 796: uma procedure SECURITY DEFINER ficava com o worker).
      FOR f IN SELECT p.oid::regprocedure AS r FROM pg_proc p
               WHERE p.pronamespace = 'public'::regnamespace AND p.prokind IN ('f', 'p') AND p.prosecdef AND p.prorettype <> 'trigger'::regtype
                 AND p.oid <> ALL (ARRAY(SELECT to_regprocedure(x) FROM unnest(ARRAY[${listaSql(FUNCOES_DO_WORKER)}]::text[]) x WHERE to_regprocedure(x) IS NOT NULL)::oid[])
      LOOP
        EXECUTE format('REVOKE EXECUTE ON ROUTINE %s FROM erp_worker', f.r);
      END LOOP;
      FOREACH t IN ARRAY ARRAY[${listaSql(FUNCOES_DO_WORKER)}] LOOP
        IF to_regprocedure(t) IS NOT NULL THEN EXECUTE format('GRANT EXECUTE ON ROUTINE %s TO erp_worker', to_regprocedure(t)); END IF;
      END LOOP;
    END $s11$;
    -- Segurança S11b (L3): nas tabelas, o worker grava só onde a lista diz (ESCRITAS_DO_WORKER). Fica no FIM: de tudo o que as
    -- permissões de cima deram ao worker em INSERT, UPDATE e DELETE (também por coluna), sai o que a lista não tem; uma tabela
    -- nova, que não está na lista, fica sem escrita. O que fica é o que as de cima deram E a lista tem: num banco de antes (os
    -- testes das migrações de antes) vale a condição de cada permissão de cima.
    DO $s11b$
    DECLARE
      lista jsonb := '${JSON.stringify(Object.fromEntries(ESCRITAS_DO_WORKER.map((e) => [e.split(":")[0], e.split(":")[1]])))}'::jsonb;
      t record; op text; dada text; cols text[]; a record;
    BEGIN
      FOR t IN SELECT c.oid, c.relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') LOOP
        FOREACH op IN ARRAY ARRAY['INSERT', 'UPDATE', 'DELETE'] LOOP
          -- O que a lista dá: a operação inteira, só algumas colunas, ou nada.
          SELECT x INTO dada FROM unnest(regexp_split_to_array(coalesce(lista ->> t.relname, ''), ' ')) x WHERE x = op OR x LIKE op || '(%' LIMIT 1;
          IF dada = op THEN CONTINUE; END IF;
          IF dada IS NULL THEN
            EXECUTE format('REVOKE %s ON %I FROM erp_worker', op, t.relname);
            CONTINUE;
          END IF;
          cols := string_to_array(rtrim(split_part(dada, '(', 2), ')'), ',');
          IF has_table_privilege('erp_worker', t.oid, op) THEN
            EXECUTE format('REVOKE %s ON %I FROM erp_worker', op, t.relname);
            FOR a IN SELECT attname FROM pg_attribute WHERE attrelid = t.oid AND attnum > 0 AND NOT attisdropped AND attname = ANY(cols) LOOP
              EXECUTE format('GRANT %s (%I) ON %I TO erp_worker', op, a.attname, t.relname);
            END LOOP;
          ELSE
            FOR a IN SELECT attname FROM pg_attribute WHERE attrelid = t.oid AND attnum > 0 AND NOT attisdropped AND attname <> ALL(cols)
                       AND has_column_privilege('erp_worker', t.oid, attnum, op) LOOP
              EXECUTE format('REVOKE %s (%I) ON %I FROM erp_worker', op, a.attname, t.relname);
            END LOOP;
          END IF;
        END LOOP;
      END LOOP;
    END $s11b$;
`;

/**
 * Em que banco o papeis.ts pode mexer (dono, permissões e migrações). Desde a E24 (decisão 0050) ele usa o banco da
 * URL_ADMIN (erp na homologação, erp_treino no treino), e não mais o nome fixo "erp". Por isso recusa os bancos de
 * sistema do PostgreSQL: "postgres" (o de manutenção) e os modelos "template*", que nunca podem virar o banco do ERP.
 */
export function nomeDoBancoDosPapeis(url: string): string {
  if (!URL.canParse(url)) throw new Error("URL_ADMIN inválida.");
  const nome = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!nome) throw new Error("URL_ADMIN sem o nome do banco (ex.: .../erp).");
  if (nome === "postgres" || /^template/i.test(nome))
    throw new Error(`Recusado: "${nome}" é um banco de sistema do PostgreSQL; os papéis e as migrações vão no banco do ERP (ex.: erp, erp_treino).`);
  return nome;
}

/**
 * O papel da loja pública (E27 parte 3, decisão 0059; pendência da 0051): a loja online (cardápio, revisão, "Pagar", o
 * link do pedido, a conta do cliente, o simulador da homologação e a confirmação do cartão logo depois de cobrar) e a
 * comanda pela mesa (QR). No lugar de `erp_app`: só as tabelas que esses caminhos usam, cada uma com o mínimo (ler,
 * inserir, mudar ou apagar), nenhuma tabela do caixa, do financeiro, da auditoria (só registra), dos segredos, das
 * sessões da gestão ou das telas internas. Sem TRUNCATE. DELETE só nos contadores de limite e nos códigos de entrada.
 * Funções: só as que a loja chama; SECURITY DEFINER, só as estreitas.
 * Portão 3, M1 (migração 0133): os dados pessoais da conta (cliente_dados) e do Clube (clube_membro_dados, com o CPF
 * cifrado, e clube_membro_alergia, dado de saúde) a loja NÃO lê, NÃO muda e NÃO apaga direto: só pelas funções da sessão
 * (FUNCOES_DA_SESSAO_DA_LOJA), que mexem só na conta do segredo do cookie. A sessão e a conta nascem só pela função de
 * entrar; da sessão, a loja só grava o fim.
 * Tabela nova que a loja precise usar entra AQUI (e no teste `papel-da-loja.teste.ts`); o resto continua fechado.
 */
export const TABELAS_DA_LOJA = {
  /**
   * Só leitura: o cardápio (com combos, adicionais, tamanhos, alérgenos e embalagem), a disponibilidade, os horários, os
   * preços, a estimativa, as regras da loja e do convênio, as conversões e a contagem aberta (a mensagem da baixa), e a
   * marca do banco de treino (a loja do treino confere ao ligar).
   */
  ler: [
    "adicional", "alergenico", "categoria", "cliente_conta", "cliente_convenio_decisao", "clube_regras_versao", "clube_regras_versao_cancelada", "combo_opcao", "combo_parte",
    "cliente_funcionario", "clube_membro", "clube_ponto_movimento", "convenio_versao", "embalagem_modelo", "estimativa_config", "estoque_contagem", "estoque_contagem_fim",
    "estoque_contagem_item", "estoque_linha", "estoque_lote", "estoque_margem_online", "ficha", "ficha_config",
    "ficha_item", "ficha_pendencia", "ficha_versao", "fiscal_config", "funcionario_desconto_config",
    "grupo_adicional", "horario_unidade", "horario_unidade_data", "horario_venda", "horario_venda_data",
    "ingrediente", "ingrediente_alergenico", "ingrediente_conversao",
    // As fotos do cardápio online (migração 0096, ideia 27): a visão com a MESMA regra do site (vitrine_foto), só a versão,
    // o tamanho e o arquivo da foto ativa de produto à venda. Nem quem enviou, nem as fotos inativas.
    "loja_foto", "loja_online_bairro",
    "loja_online_bairro_versao", "loja_online_config", "loja_pedido_cancelamento", "mesa_numero", "mesa_qr",
    "pausa_venda", "pedido_conta_evento", "pedido_conta_pedida", "pedido_divisao", "pedido_divisao_regra", "pedido_item_cancelamento",
    "pedido_prioridade", "pedido_rodada_entregue", "pedido_rodada_liberacao", "pedido_rodada_receber",
    "pedido_servico_config", "pix_cobranca", "producao_item_evento", "produto", "produto_acabou",
    "produto_acabou_fim", "produto_grupo_adicional", "produto_tamanho", "produto_tempo_medido",
    "retirada", "retirada_evento", "rodada_estimativa", "site_unidade", "tipo_producao",
    "tipo_producao_capacidade_turno", "treino_ambiente", "turno", "unidade", "usuario_perfil",
  ],
  /**
   * Leitura e inserção (histórico: nada muda depois): o pedido online, a conta do cliente, a baixa, os tickets, a outbox. A
   * inserção é só pelas colunas de `inserirColunas` (sem o id e sem a hora; Segurança S3, migração 0203).
   * O vínculo de funcionário (`cliente_funcionario`) NÃO: desde a decisão 0061 ele só nasce pela função loja_codigo_usar,
   * com o código de uso único gerado na gestão (a loja só lê, desliga e apaga na exclusão a pedido).
   * Em `pedido_desconto` a loja só grava o desconto do convênio no próprio pedido online, com a regra da versão ATUAL do
   * convênio, uma linha só por pedido, antes do Pago, da cobrança e do envio, com o dia de hoje e o valor refeito pelos
   * itens: o gatilho pedido_desconto_confere_loja (migração 0080) recusa o resto quando quem grava é o `erp_loja`.
   */
  inserir: [
    "cartao_simulador_cobranca", "cliente_conta_fim", "cliente_convenio_fim", "clube_membro_fim",
    // Os itens de prêmio do Clube no "Pagar" (migração 0095, parte 4): o banco confere cada um (versão, pontos, preço) e,
    // desde a 0146, recusa no fim da transação a linha sem a saída dos pontos (do pedido online ou do item, pelas funções).
    "clube_resgate_item",
    "cliente_convenio_pedido", "cliente_funcionario_fim", "estoque_movimento",
    "estoque_movimento_item", "estoque_movimento_linha", "estoque_reserva_fim", "estoque_reserva_linha",
    "loja_pedido", "loja_pedido_contato", "loja_pedido_link", "mesa_sessao", "mesa_sessao_evento",
    // Pagar na entrega (migração 0110, E29 parte 5): a loja grava a forma e o troco no "Pagar" (o banco confere a chave dos
    // sócios, a conta, o valor, o máximo, o histórico e o pedido em aberto) e lê na página do pedido. Nunca o recebimento do
    // motoboy nem o Pago do caixa.
    "loja_pedido_na_entrega",
    // A conta paga (pedido_conta_evento) NÃO (migração 0175): a loja só lê; a do resto zero do convênio só pela função
    // loja_conta_quitada_na_fatura. Com a inserção, a loja marcava "quitada" (pago) em qualquer pedido.
    "pedido_desconto", "pedido_fim", "pedido_item_consumo", "pedido_pagamento",
    // O registro dos avisos de pagamento (pix_aviso) NÃO (Portão 3, M2): a loja não trata aviso nem confirma pagamento (quem
    // confirma é o worker ou a rota do aviso na gestão). Com a inserção, a loja gravaria um "já tratado" falso para o
    // identificador de um pagamento de verdade, e o aviso verdadeiro viraria "repetido".
    "pedido_pagamento_estorno", "pix_simulador_pagamento", "producao_ticket", "producao_ticket_item",
    // Para quem é cada item quando a conta tem alergia (migração 0102, H32 e H34): gravado no "Pagar" (só de inserção) e lido
    // só na cópia dos dados da própria conta (H24).
    "pedido_item_para_quem",
    // Os aceites da conta (0053): a loja grava e, desde a 0102, lê os da própria conta para a cópia dos dados (H24).
    "cliente_aceite",
  ],
  /**
   * Leitura, inserção (pelas colunas de `inserirColunas`) e mudança. Algumas só para travar a linha (o PostgreSQL pede a permissão de mudar para o "FOR
   * UPDATE"): `pedido`, `estoque_reserva` e `pix_simulador_cobranca` têm gatilho que recusa qualquer mudança.
   */
  mudar: [
    "cliente_codigo", "estoque_item", "estoque_reposicao_estado",
    "estoque_reserva", "estoque_saldo", "limite_publico", "limite_tentativa", "loja_pagamento", "pedido",
    "pedido_item", "pedido_rodada", "pix_simulador_cobranca",
  ],
  /**
   * Leitura e mudança, SEM inserção. Vazia desde a 0133 (Portão 3, M1): o cadastro do membro do Clube (corrigir o endereço e
   * as ofertas) só pelas funções da sessão. Ele nasce só pela função clube_entrada_conferir (ou pela liberação do gerente).
   * O membro (`clube_membro`) a loja só lê.
   */
  soMudar: [] as string[],
  /**
   * Só inserir (pelas colunas de `inserirColunas`), sem ler o que já existe (o RETURNING lê só o id): a auditoria (a tentativa de ligar o funcionário pela
   * loja fica registrada, decisão 0053), os avisos e alertas internos, a outbox e os históricos que a loja só acrescenta.
   */
  soInserir: [
    // A outbox e os avisos (migração 0198, sondagem do papel da loja, B1 a B6): o banco só aceita da loja os 4 eventos do envio
    // do próprio pedido online (o ticket, a rodada, o pagar na entrega e a fatura inteira, com o fato existente e os dados
    // dele, só do pedido que a loja manda à cozinha: pagar na entrega ou fatura inteira) e os avisos da mesa, do "Pagar", do
    // código de entrada e da reposição do estoque (gatilhos outbox_evento_a_loja_confere e aviso_a_loja_confere). O pedido de
    // nota do Pago nasce pelo gatilho da 0065, como o dono.
    "auditoria", "cliente_evento", "estoque_reposicao_evento",
    "pedido_rodada_evento",
    // Avisos no celular (migração 0087, decisão 0071): a loja liga o aparelho ao pedido e encerra (o cliente parou, saiu da
    // conta). Nunca lê o endereço nem as chaves do aparelho, nem os avisos enviados; nunca muda nem apaga (quem limpa é o
    // worker).
    "loja_aviso_inscricao", "loja_aviso_inscricao_fim",
    // O resumo do telefone de quem paga na entrega (migração 0143, decisão do responsável de 26/12/2026): a loja grava no
    // "Pagar" e nunca lê, muda nem apaga (só as funções do banco leem; sai quando o problema é resolvido).
    "loja_na_entrega_telefone",
    // Os aparelhos que recebem as ofertas do Clube (migração 0108, parte 6b): a loja liga e para (o banco confere o membro, a
    // sessão e o teto de 5). Nunca lê o endereço nem as chaves; nunca muda nem apaga.
    "clube_ofertas_inscricao", "clube_ofertas_inscricao_fim",
  ],
  /**
   * Apagar: os contadores de limite e os códigos de entrada. Os dados pessoais na exclusão a pedido (LGPD, decisão 0053) e ao
   * sair do Clube, só pelas funções da sessão (0133, Portão 3, M1). Os vínculos (funcionário e convênio) só pela função
   * loja_conta_apagar_vinculos, com a conta já apagada (revisão da decisão 0061).
   */
  apagar: ["cliente_codigo", "limite_publico", "limite_tentativa"],
  /**
   * Colunas que a loja lê e só MUDA (0133, Portão 3, M1): a sessão da conta, só o fim ("Sair", "Sair de todos", a exclusão).
   * Nascer, trocar de conta ou de resumo, nunca (a sessão nasce só pela função de entrar; um gatilho recusa o resto).
   */
  mudarColunas: { cliente_sessao: ["encerrada_em"] } as Record<string, string[]>,
  /**
   * O que a loja INSERE, SEMPRE POR COLUNA (revisão do PR 715, B1, na outbox e nos avisos; Segurança S3, migração 0203, em todas):
   * só as colunas que o código grava, NUNCA o `id` (identidade) nem a hora que o banco preenche (`criado_em`, `em`, `lancado_em`...).
   * Com o INSERT na tabela inteira a loja escolhia o número (OVERRIDING SYSTEM VALUE) dos próximos registros, e a sequência não
   * andava: o próximo INSERT verdadeiro (a baixa do balcão, a auditoria, o pedido, o ticket) caía na chave primária (23505); e
   * gravava a hora que quisesse no histórico (RC-17). O id e a hora vêm sempre do banco; o RETURNING id lê pela coluna de leitura.
   * TODA tabela de `inserir`, `mudar` e `soInserir` precisa estar aqui (permissoesDaLoja recusa a que faltar); a lista vazia quer
   * dizer que a loja não insere (só lê, muda ou trava). Coluna nova que o código da loja grave entra aqui E numa migração nova.
   */
  inserirColunas: {
    auditoria: ["usuario_id", "acao", "resultado", "alvo_tipo", "alvo_id", "detalhes", "ip"],
    aviso: ["unidade_id", "para_cargos", "tipo", "texto", "prioridade", "natureza", "para_usuario_id", "expira_em", "dados"],
    cartao_simulador_cobranca: ["referencia", "valor_centavos", "resultado", "id_pagamento", "pago_em"],
    cliente_aceite: ["conta_id", "tipo", "versao"],
    cliente_codigo: ["email_resumo", "codigo_resumo", "aparelho_resumo", "expira_em"],
    cliente_conta_fim: ["conta_id"],
    cliente_convenio_fim: ["pedido_id", "motivo"],
    cliente_convenio_pedido: ["conta_id", "convenio_id", "pessoa_id", "codigo"],
    cliente_evento: ["conta_id", "tipo"],
    cliente_funcionario_fim: ["vinculo_id", "motivo"],
    clube_membro_fim: ["membro_id", "motivo"],
    clube_ofertas_inscricao: ["conta_id", "sessao_id", "endpoint", "p256dh", "auth", "endpoint_resumo"],
    clube_ofertas_inscricao_fim: ["inscricao_id", "motivo"],
    clube_resgate_item: ["pedido_item_id", "pedido_id", "premio_id", "premio_versao_id", "pontos", "valor_centavos"],
    estoque_item: ["ingrediente_id", "preparo_id", "area_preparo"],
    estoque_movimento: ["tipo", "motivo", "observacao", "autor_id", "recebido_por", "estorno_de", "corrige_custo_de", "chave", "assinatura", "origem_tipo", "origem_id", "fornecedor_id", "nota_numero", "nota_data", "ficha_versao_id", "previsto", "contagem_id"],
    estoque_movimento_item: ["movimento_id", "item_id", "quantidade", "valor_centavos", "quantidade_depois", "valor_depois", "faltou", "custo_estimado", "valor_informado"],
    estoque_movimento_linha: ["movimento_id", "item_id", "lote_id", "area", "local", "bloqueado", "quantidade", "automatica"],
    // A hora da última avaliação é do banco (o padrão clock_timestamp(); na mudança, o ON CONFLICT põe clock_timestamp()).
    estoque_reposicao_estado: ["item_id", "area", "situacao", "usando_guardado", "abastecer", "quantidade", "em_uso", "guardado", "dia", "movimento_id"],
    estoque_reposicao_evento: ["item_id", "area", "tipo", "de", "para", "quantidade", "em_uso", "movimento_id", "aviso_id"],
    estoque_reserva: ["rodada_id", "expira_em", "por"],
    estoque_reserva_fim: ["reserva_id", "situacao", "por", "movimento_id"],
    estoque_reserva_linha: ["reserva_id", "item_id", "area", "quantidade"],
    estoque_saldo: ["lote_id", "area", "local", "bloqueado", "item_id", "quantidade"],
    limite_publico: ["chave", "janela", "contagem"],
    limite_tentativa: ["chave", "janela", "contagem"],
    loja_aviso_inscricao: ["loja_pedido_id", "sessao_id", "endpoint", "p256dh", "auth", "endpoint_resumo", "etapa_inicial"],
    loja_aviso_inscricao_fim: ["inscricao_id", "motivo"],
    loja_na_entrega_telefone: ["loja_pedido_id", "resumo"],
    loja_pagamento: ["loja_pedido_id", "forma", "provedor", "valor_centavos", "txid", "expira_em"],
    loja_pedido: ["pedido_id", "chave", "ip_resumo", "conta_id", "receber", "bairro_id", "subtotal_centavos", "taxa_entrega_centavos", "desconto_centavos", "desconto_tipo", "total_centavos", "convenio_id", "convenio_pessoa_id", "fatura_centavos", "clube_versao_id", "clube_pontos", "clube_pontos_versao_id", "resgate_pontos", "resgate_centavos", "clube_presente_id", "corpo_resumo"],
    loja_pedido_contato: ["loja_pedido_id", "nome", "telefone", "endereco"],
    loja_pedido_link: ["resumo", "loja_pedido_id"],
    loja_pedido_na_entrega: ["loja_pedido_id", "forma", "valor_centavos", "troco_para_centavos", "config_id"],
    mesa_sessao: ["pedido_id", "mesa_qr_id", "resumo", "numero", "nome"],
    mesa_sessao_evento: ["sessao_id", "tipo", "motivo", "por"],
    outbox_evento: ["tipo", "agregado", "agregado_id", "dados"],
    pedido: ["unidade_id", "tipo", "canal", "aberto_por", "nome", "nome_na_tv"],
    pedido_desconto: ["pedido_id", "tipo", "porcento", "valor_centavos", "itens", "motivo", "autorizado_por", "chave", "por", "convenio_versao_id", "convenio_pessoa_id", "convenio_valor_centavos", "convenio_dia"],
    pedido_fim: ["pedido_id", "situacao", "por"],
    pedido_item: ["rodada_id", "produto_id", "quantidade", "escolha", "observacao", "origem", "cliente", "lancado_por", "chave", "unitario_centavos", "total_centavos", "preco", "sessao_id"],
    pedido_item_consumo: ["pedido_item_id", "produto_id", "adicional_id", "ficha_id", "ficha_versao_id", "ingrediente_id", "preparo_id", "area", "quantidade", "exata", "sem_baixa", "motivo"],
    pedido_item_para_quem: ["pedido_item_id", "para"],
    pedido_pagamento: ["pedido_id", "sessao_id", "forma", "valor_centavos", "chave", "por", "convenio_id", "convenio_pessoa_id", "loja_pedido_id"],
    pedido_pagamento_estorno: ["pagamento_id", "sessao_id", "motivo", "autorizado_por", "por"],
    pedido_rodada: ["pedido_id", "numero", "criada_por"],
    pedido_rodada_evento: ["rodada_id", "de", "para", "por"],
    pix_simulador_cobranca: ["txid", "valor_centavos", "expira_em"],
    pix_simulador_pagamento: ["id_pagamento", "txid", "valor_centavos"],
    producao_ticket: ["rodada_id", "tipo_producao_id"],
    producao_ticket_item: ["ticket_id", "pedido_item_id", "produto_id", "quantidade", "descricao"],
  } as Record<string, string[]>,
  /**
   * Colunas que a loja lê de tabelas que ela não lê inteiras: do usuário, nunca a senha, o segundo fator nem os bloqueios; do aviso
   * e da outbox, o id (que a inserção devolve) e, no aviso, o que o "chamar o garçom" da mesa confere (um a cada 5 min); e
   * as que os gatilhos leem (abaixo).
   */
  colunas: {
    // Da equipe, só o nome e se está ativa (nem o login: o autor técnico vem da função loja_autor_tecnico; nem o resumo
    // da senha: desde a decisão 0061 a loja não recebe nenhum dado de senha, o funcionário liga com o código de uso único;
    // nem a matrícula nem o CPF, decisão 0063: a tabela usuario_cpf não entra em lista nenhuma da loja).
    usuario: ["id", "nome", "ativo"],
    // Do convênio, só quem é de qual unidade (o sal, só pela função loja_convenio_para_conferir); da fatura, só se o mês
    // está fechado (o lançamento confere). A lista de pessoas não: só pelas funções do convênio.
    convenio: ["id", "unidade_id"],
    convenio_fatura: ["convenio_id", "mes"],
    aviso: ["id", "unidade_id", "tipo", "dados", "criado_em"],
    outbox_evento: ["id"],
    // Lidas por gatilhos das tabelas que a loja grava (o PostgreSQL confere a permissão de toda tabela da consulta do
    // gatilho, mesmo quando a condição já é falsa): a devolução do pagamento (loja_pagamento_so_avanca) e a nota do pedido
    // (fiscal_pedir_nota_no_pago). Só as colunas que eles leem.
    // E28 (decisão 0068): a hora da devolução, para o link do pedido valer até 24 h depois que o dinheiro voltou. Só a hora:
    // nem o valor, nem o identificador do pagamento ou da devolução no provedor.
    loja_estorno: ["loja_pagamento_id", "estado", "estornado_em"],
    // Desde a 0198 o gatilho da nota roda como o dono (SECURITY DEFINER) e não precisa mais desta coluna; ela fica até a
    // limpeza das permissões da loja (só diz se o pedido tem nota, sem dado dela).
    fiscal_documento: ["pedido_id"],
    // Avisos no celular (decisão 0071): só o que a inscrição precisa para achar a do mesmo aparelho (pelo resumo do
    // endereço) e saber se terminou. Nem o endereço, nem as chaves.
    loja_aviso_inscricao: ["id", "ref", "loja_pedido_id", "sessao_id", "endpoint_resumo"],
    loja_aviso_inscricao_fim: ["inscricao_id"],
    // Prêmios do Clube (migração 0095, parte 4): a versão que vale de cada prêmio (sem quem gravou) e os presentes ligados
    // (para as regras na conta). Nem o valor de referência do ponto (só da gestão), nem a mensagem do presente.
    clube_premio_versao: ["id", "premio_id", "nome", "descricao", "pontos", "produto_id", "ativo"],
    clube_presente: ["tipo", "ligado", "beneficio", "valor", "validade_dias", "dias_sem_pedir"],
    // Os presentes de desconto em produto (migração 0107, parte 6a): o que a conta e o carrinho mostram (nem quem criou), e
    // se foi encerrado (nem quem, nem o motivo).
    clube_presente_desconto: ["id", "nome", "alvo", "produto_id", "categoria_id", "percentual_pb", "vale_ate", "criado_em"],
    clube_presente_desconto_fim: ["presente_id"],
    // Dos usos (migração 0107): só qual presente, de que conta e se foi desfeito (a conta sabe o que já usou). Nem o pedido,
    // nem o item, nem o valor (revisão do PR 411, B3).
    clube_presente_uso: ["presente_id", "conta_id", "desfeito_em"],
    // Os aparelhos das ofertas (migração 0108): só o que acha o deste aparelho pelo resumo do endereço e se terminou.
    clube_ofertas_inscricao: ["id", "ref", "conta_id", "sessao_id", "endpoint_resumo"],
    clube_ofertas_inscricao_fim: ["inscricao_id"],
    // Da foto do produto (migração 0096, ideia 27), só o que o cardápio da unidade confere (qual é a foto ativa): nem o
    // arquivo, nem quem enviou, nem quando. O arquivo que a loja mostra vem só da visão loja_foto (a regra do site).
    produto_foto: ["id", "produto_id", "ativa"],
    // Entregas do motoboy (migração 0099, decisão 0073, E29 parte 1): a página do pedido mostra "Saiu para entrega" no Saí
    // e "Entregue" no Entregue do motoboy. Só o pedido, a tentativa, o passo e a hora: nem a saída (quem é o motoboy, quem
    // montou), nem o motivo e o texto do "não entregue".
    // E29 parte 4 (migração 0109, ideia nº 23): a previsão da parada do cliente soma as paradas antes da dele na mesma saída;
    // por isso a loja lê o número da saída e a ordem da parada (nunca a saída em si: quem é o motoboy, quem montou).
    entrega: ["id", "pedido_id", "tentativa", "saida_id", "ordem"],
    entrega_evento: ["entrega_id", "tipo", "em"],
    // O código da entrega (migração 0104, E29 parte 2): a página do pedido mostra os 4 números com o pedido na rua. Só o sal
    // (o código sai do sal e da chave das entregas, que a loja tem): nem o resumo, nem as tentativas do motoboy, nem as
    // liberações do caixa.
    entrega_codigo: ["entrega_id", "sal"],
  } as Record<string, string[]>,
};

/**
 * As funções que a loja chama direto (as dos gatilhos não precisam de EXECUTE). SECURITY DEFINER, só as estreitas
 * (nunca a que confirma a devolução nem as do site). Nenhuma devolve dado de senha da equipe (decisão 0061).
 */
export const FUNCOES_DA_LOJA: string[] = [
  // Os chamados do garçom ainda em aberto do próprio celular da mesa (migração 0196, G4 item 20; SECURITY DEFINER, estreita:
  // só o motivo e quando nasceu; a loja não lê quem recebeu nem quem resolveu o aviso).
  "mesa_chamados_em_aberto(integer)",
  // O estado do último chamado do próprio celular (migração 0199, regra 7: a hora do envio e dois sim ou não; SECURITY DEFINER).
  "mesa_chamado_situacao(integer)",
  // A conta pedida sem ter entrado ainda em aberto na mesa (migração 0199, revisão do PR 735, B2: só sim ou não).
  "mesa_sem_entrar_em_aberto(integer, text)",
  // A capacidade da cozinha por quem entrou nos tablets (decisão 0065, migração 0082): a previsão do carrinho. Só números.
  "capacidade_por_quem_entrou(integer)",
  // Clube E-MOTION (migração 0090, decisão 0072): a versão das regras que vale agora e o membro ativo da conta (só leem o
  // que a loja já lê; não são SECURITY DEFINER).
  "clube_membro_ativo(integer)",
  // Os pontos do Clube (migração 0094, parte 3): os lotes da conta (só leem o extrato, que a loja já lê) e o vencimento da
  // conta ao abrir "Sua conta" (SECURITY DEFINER, estreita: só grava o vencimento devido daquela conta, conferido pelo
  // banco; a loja não insere no extrato).
  // A entrada no Clube com a conferência do cadastro repetido (migração 0097, H44; SECURITY DEFINER, estreita: compara com
  // as outras contas do Clube sem devolver nada delas, e grava só a entrada para conferir desta conta).
  "clube_entrada_conferir(integer, text, text, date, text, jsonb, boolean, text[], boolean, text, text, text)",
  // A entrada que espera a conferência da própria conta, para a cópia dos dados (migração 0102, H97; desde a 0106, pelo segredo
  // da sessão do aparelho, com o resumo calculado dentro do banco: SECURITY DEFINER, estreita, com o CPF cifrado que a loja decifra
  // só para o titular).
  "clube_entrada_da_sessao(text)",
  // O código do Clube para a comanda (migração 0106, parte 5b; revisão do PR 408, BAIXOS 5 e 7; SECURITY DEFINER, estreita):
  // recebe o segredo da sessão, acha a conta no banco, sorteia o código e grava só o resumo. A loja não lê nem grava a tabela.
  "clube_codigo_comanda_novo(text)",
  // O Clube no QR da mesa (migração 0112, parte 5e; SECURITY DEFINER, estreitas): ligar o celular da mesa à conta logada e
  // trocar pontos por prêmio pela mesa (recebem o segredo do celular e o da conta e acham tudo pelo resumo no banco), o Clube
  // do próprio celular (a conta e se ganha pontos) e o desconto de cada item da comanda (sem dizer de quem é). A loja não lê
  // nem grava as tabelas do Clube da mesa.
  "clube_mesa_ligar(text, text)",
  "clube_mesa_trocar(text, text, integer, integer)",
  "clube_mesa_para_outra(text, text, integer)",
  "clube_mesa_da_sessao(text, text)",
  "clube_mesa_previa(text)",
  // Migração 0115 (H198): escolher o presente e ler o do próprio celular.
  "clube_mesa_presente(text, text, integer)",
  "clube_mesa_presente_da_sessao(text)",
  "clube_mesa_descontos(integer)",
  // Se a própria conta tem uma entrada esperando a conferência (SECURITY DEFINER, estreita: só um sim ou não; a loja não lê a
  // tabela das entradas; revisão do PR 396, item 7).
  "clube_conta_em_conferencia(integer)",
  // Se a conta tem lote de pontos vencido (migração 0095, item 5b; da loja desde a 0178): só lê o extrato, que a loja já lê,
  // e devolve só sim ou não (não é SECURITY DEFINER). O saldo para trocar (saldoParaTrocar) usa esta, sem cópia do SQL.
  "clube_pontos_algum_vencido(integer)",
  "clube_pontos_lotes(integer)",
  "clube_pontos_vencer(integer)",
  // A cortesia de aniversário (migração 0098, H73): se ela está à disposição da própria conta agora (só a data) e pedir
  // (SECURITY DEFINER, estreitas: só o presente desta conta, na semana, uma vez por ano, conferido pelo banco; os pontos só se
  // trocam na retirada). O presente de aniversário de uma conta (clube_presente_aniversario) deixou de ser da loja: só a cortesia
  // pedida o chama.
  "clube_cortesia_disponivel(integer)",
  "clube_cortesia_pedir(integer)",
  "clube_versao_vigente()",
  // O carrinho do membro do Clube (migração 0100, parte 7): guardar a cada revisão que deu certo (SECURITY DEFINER,
  // estreita: só o carrinho desta conta, só de membro ativo, só o produto e a quantidade; não devolve nada).
  "clube_carrinho_guardar(integer, text, jsonb)",
  // As ofertas do Clube (migração 0108, parte 6b): se a conta recebe ofertas (SECURITY DEFINER, estreita: só sim ou não da
  // própria conta) e o "Não quero mais ofertas" da notificação (SECURITY DEFINER, estreita: pelo código do aviso, só desliga
  // as ofertas daquela conta; responde só se mudou).
  "clube_recebe_ofertas(integer)",
  "clube_ofertas_descadastrar(text)",
  "fim_do_aviso(integer, timestamp with time zone)",
  "hoje_na_loja()",
  // As funções estreitas (SECURITY DEFINER, revisão da 0059): devolvem só o necessário do cadastro da equipe e da lista do
  // convênio, sem a loja ler essas tabelas.
  "loja_autor_tecnico()",
  // O código de uso único do funcionário (decisão 0061): tentar (registra e confere, sem dizer o resultado) e usar (em
  // outra transação: sim ou não e o vínculo).
  "loja_codigo_tentar(integer, text)",
  "loja_codigo_usar(bigint, integer)",
  // A exclusão a pedido (LGPD): o cadastro do Clube e as alergias da conta já apagada (decisão 0072; revisão do PR 365).
  "loja_conta_apagar_clube(integer)",
  // A exclusão a pedido (LGPD, migração 0137): os pedidos já concluídos da conta já apagada ficam sem o contato (SECURITY
  // DEFINER, estreita: só com a conta apagada; só o nome "Cliente", sem telefone nem endereço).
  "loja_conta_anonimizar_pedidos(integer)",
  // A exclusão a pedido (LGPD): os vínculos da conta já apagada (revisão da 0061).
  "loja_conta_apagar_vinculos(integer)",
  // A conta paga do resto zero do convênio (migração 0175; SECURITY DEFINER, estreita): só o pedido online pago inteiro na
  // fatura da empresa, já enviado, uma vez, com o total do pedido e o sistema da loja. A loja não insere a conta paga direto.
  "loja_conta_quitada_na_fatura(integer)",
  "loja_convenio_para_conferir(integer, text)",
  "loja_convenio_pessoa_ativa(integer, integer)",
  "loja_convenio_pessoa_do_resumo(integer, text, text, text)",
  "loja_fatura_online_confere(integer, integer, integer, integer, integer)",
  // O desconto de funcionário da conta (decisão 0062): o vínculo ativo e se vale agora (a chave do cadastro), sem a loja
  // ler a chave nem a tabela dela.
  "loja_funcionario_da_conta(integer)",
  // Pagar na entrega (migração 0110, revisão do PR 414, M2): a suspensão, desde a 0143, só pela função da revisão do carrinho
  // (loja_na_entrega_da_conta, acima, só sim ou não) e pelo gatilho do "Pagar". A loja não executa a função da suspensão direto
  // (ela recebia o telefone em claro). A loja tem a chave das entregas: invadida, ainda calcula o resumo de qualquer número e
  // pergunta pela função da revisão (o banco não tem a chave para conferir; decisão 0053).
  // A senha do dia do pedido do app para retirar (migração 0147, H130 a H137): o "Acompanhe" do celular. Pelo resumo do link
  // que a página já achou; só o número, só o pedido online (SECURITY DEFINER, estreita). A loja continua sem ler pedido_senha.
  "loja_senha_do_pedido(bytea)",
  // O "Acompanhe" público sem conta (migração 0158, decisão 0076): pelo resumo do segredo do link, só o pedido, a unidade, a
  // senha e o fim, e só com o link valendo (SECURITY DEFINER, estreita). A loja não lê pedido_acompanhe nem pedido_senha.
  "acompanhe_do_link(bytea)",
  // O aviso "Senha 047 pronta" (migração 0173, plano da senha, PR 10): ligar e parar o aviso deste aparelho, pelo resumo do
  // segredo do link (SECURITY DEFINER, estreitas). A loja não lê nem grava as tabelas dos avisos da senha.
  "acompanhe_aviso_ligar(bytea, text, text, text, bytea)",
  "acompanhe_aviso_parar(bytea, bytea)",
  // As fotos do cardápio online (migração 0096): a visão loja_foto lê a site_produto_publico (os produtos que o site mostra),
  // que monta o endereço de cada produto com esta função, mesmo sem a loja usar o endereço (a foto liga pelo id). O PostgreSQL confere a permissão das FUNÇÕES de uma visão em quem consulta (as tabelas, no dono da visão).
  // Só troca letras de um texto (sem tabela, sem SECURITY DEFINER): a única função do site que a loja executa.
  "site_slug(text)",
  "situacao_de_venda(integer, text, integer, timestamp with time zone)",
  // A conta do app no totem (migração 0124, PR T3b; SECURITY DEFINER, estreitas): a prévia "Conectar ao Totem X?" (o totem
  // pela referência opaca, nunca pelo número), conectar (código de uso único, 2 minutos, só daquele totem), a conexão aberta da própria conta e "Desconectar". Recebem o segredo
  // da sessão da conta e acham tudo pelo resumo no banco; a loja não lê nem grava as tabelas.
  "totem_conta_previa(text, text)",
  "totem_conta_conectar(text, text, uuid)",
  "totem_conta_do_celular(text)",
  "totem_conta_sair_celular(text)",
  // O desconto e a troca no totem (migração 0151, PR T3b parte 2b; SECURITY DEFINER, estreitas): a confirmação que o totem pediu
  // para a própria conta (sem os 2 dígitos) e "Usar" com os 2 dígitos que o totem mostra. Pelo segredo da sessão da conta.
  "totem_conta_confirmacao_do_celular(text)",
  "totem_conta_autorizar(text, uuid, text)",
  // Revisão do PR 567, L2 (migração 0151; SECURITY DEFINER, estreita): o gatilho do pedido pergunta se o autor é o técnico do
  // totem (só sim ou não): só o papel do totem abre pedido com ele.
  "pedido_autor_e_do_totem(integer)",
  "turno_em(integer, timestamp with time zone)",
  // Portão 3, M1 (migração 0133; SECURITY DEFINER, estreitas): os dados pessoais da conta e do Clube só pela sessão do
  // aparelho (FUNCOES_DA_SESSAO_DA_LOJA, acima).
  ...FUNCOES_DA_SESSAO_DA_LOJA,
];

/** O SQL das permissões do papel da loja (o papeis.ts aplica a cada implantação; os testes e o desenvolvimento também). */
/**
 * Quantas conexões o papel da loja (erp_loja) pode ter abertas ao mesmo tempo (CONNECTION LIMIT, aplicado pelo papeis.ts).
 * A loja confere ao ligar (conexoesDaLoja, apps/loja) que as suas filas somadas (a geral, a das fotos e a do envio; plano
 * G3, PR 2) cabem aqui: passar disso daria "too many connections for role" no meio do pico.
 */
export const LIMITE_DE_CONEXOES_DA_LOJA = 20;

/**
 * As funções da loja das migrações novas, dadas só quando já existem (`to_regprocedure`): os testes de uma migração mais antiga
 * aplicam as permissões de hoje num banco que vai só até ela (bancoDaMigracao, PR 794). Na implantação todas existem.
 */
export const FUNCOES_DA_LOJA_COM_CONDICAO: string[] = [
  // A exclusão a pedido (LGPD, migração 0240): a conferência, só de leitura, de que a conta está apagada de verdade (sim ou não).
  "loja_conta_esta_apagada(integer)",
];

export function permissoesDaLoja(): string {
  const t = TABELAS_DA_LOJA;
  const lista = (x: string[]) => x.map((n) => `"${n}"`).join(", ");
  const partes = [
    // Sem tabela temporária (2ª rodada da 0083): uma temporária com o nome de uma tabela do sistema enganava os gatilhos que
    // procuram pelo nome. O PostgreSQL dá TEMP a todos (PUBLIC) em todo banco novo; tirar só da loja não basta, porque
    // ela continuaria tendo pelo PUBLIC. Na homologação o papeis.ts já tira tudo do PUBLIC (fica só o CONNECT de cada
    // papel); aqui vale também nos testes e no desenvolvimento, e para qualquer implantação que chame só esta função.
    "DO $$ BEGIN EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC, erp_loja', current_database()); END $$;",
    "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM erp_loja;",
    // Nenhuma sequência (Segurança S3, migração 0203): a identidade (GENERATED ALWAYS) não pede permissão na sequência a quem
    // insere sem o id. Com o USAGE a loja gastava números com nextval() até o fim de uma sequência integer (2.147.483.647) e
    // nenhum pedido, rodada ou ticket nascia mais. Nem a matrícula da equipe (decisão 0063).
    "REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM erp_loja;",
    "REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM erp_loja;",
    "GRANT USAGE ON SCHEMA public TO erp_loja;",
  ];
  const todas = [...new Set([...t.ler, ...t.inserir, ...t.mudar, ...t.soMudar, ...t.apagar, ...Object.keys(t.mudarColunas)])];
  if (todas.length) partes.push(`GRANT SELECT ON ${lista(todas)} TO erp_loja;`);
  // Nunca INSERT na tabela inteira (Segurança S3): toda tabela em que a loja insere tem as colunas em inserirColunas.
  const faltam = [...new Set([...t.inserir, ...t.mudar, ...t.soInserir])].filter((n) => !Object.hasOwn(t.inserirColunas, n));
  if (faltam.length) throw new Error(`TABELAS_DA_LOJA: sem as colunas de inserção (inserirColunas) de ${faltam.join(", ")}.`);
  const mudar = [...new Set([...t.mudar, ...t.soMudar])];
  if (mudar.length) partes.push(`GRANT UPDATE ON ${lista(mudar)} TO erp_loja;`);
  if (t.apagar.length) partes.push(`GRANT DELETE ON ${lista(t.apagar)} TO erp_loja;`);
  for (const [tabela, cols] of Object.entries(t.colunas)) partes.push(`GRANT SELECT (${lista(cols)}) ON "${tabela}" TO erp_loja;`);
  for (const [tabela, cols] of Object.entries(t.mudarColunas)) partes.push(`GRANT UPDATE (${lista(cols)}) ON "${tabela}" TO erp_loja;`);
  for (const [tabela, cols] of Object.entries(t.inserirColunas)) if (cols.length) partes.push(`GRANT INSERT (${lista(cols)}) ON "${tabela}" TO erp_loja;`);
  for (const f of FUNCOES_DA_LOJA) partes.push(`GRANT EXECUTE ON FUNCTION ${f} TO erp_loja;`);
  for (const f of FUNCOES_DA_LOJA_COM_CONDICAO)
    partes.push(`DO $$ BEGIN IF to_regprocedure('${f}') IS NOT NULL THEN GRANT EXECUTE ON FUNCTION ${f} TO erp_loja; END IF; END $$;`);
  return partes.join("\n");
}

/**
 * O papel do totem de autoatendimento (`erp_totem`, decisão 0066): o app do totem (apps/totem). Como o `erp_loja`, no lugar de
 * `erp_app`, só com o mínimo.
 *   - O aparelho (migração 0118, PR T1a): parear pelo código de uso único (o limite por IP fica dentro da função), achar o
 *     totem pelo token e registrar a recusa de acesso, sempre com o autor técnico `sistema.totem`. Quatro funções estreitas,
 *     SECURITY DEFINER; o cadastro dos totens, os códigos e as tentativas o papel NÃO lê (nem o resumo do token).
 *   - O pedido (migração 0120, PR T2a): o cardápio da loja, a revisão, o "Pagar" (pedido, itens, reserva, pedido do totem e a
 *     cobrança em "criando"), a situação do pagamento e o cancelar. Só as tabelas que esses caminhos usam, cada uma com o
 *     mínimo. NUNCA: o Pago, a baixa de estoque, os tickets e a outbox (a confirmação é da gestão, pelo aviso do provedor, e do
 *     worker), o caixa, o financeiro, a auditoria (só pela função), as sessões, a conta do cliente, o Clube, o convênio e os
 *     segredos. Os gatilhos da 0120 recusam o que o papel do totem não pode, mesmo nas tabelas que ele grava.
 *   - A conta do app no totem (migração 0124, PR T3b): o QR da conta, a situação da conexão e desconectar, por funções estreitas.
 *     Parte 2a (migração 0141): as entradas da conta conectada e confirmada (totem_conta_entradas) e, no loja_pedido, só o
 *     número da conexão e os pontos (a conta, o banco preenche pela conexão; o totem continua sem ler a conta).
 *     Parte 2b (migração 0151): os prêmios da conta conectada, pedir a confirmação no celular e a situação dela; no loja_pedido,
 *     o desconto, a troca e o número da autorização (o banco confere contra a autorização, que o totem não lê); e o item do
 *     prêmio (clube_resgate_item, só inserção).
 *   - A batida (migração 0121, PR T1b): `totem_batimento`, pelo resumo do token; grava só a última conexão do próprio totem,
 *     no máximo uma vez a cada 20 s.
 *   - O cartão presencial (migração 0161, Totem T5-2a): o próprio terminal pelo token, a referência na cobrança do cartão, a
 *     ordem para a maquininha e o simulador por três funções estreitas (iniciar, consultar e cancelar; nunca aprovar).
 *   - "Chamar atendente" (migração 0163, H25): `totem_chamado_abrir`, pelo resumo do token; abre o chamado do próprio totem e
 *     manda o aviso aos cargos de atendimento da unidade. A tabela dos chamados e os avisos o papel não lê nem grava.
 *   - O QR do "Acompanhe" (migração 0170, decisão 0076): `totem_acompanhe_link`, pelo resumo do token e pela cobrança PAGA do
 *     próprio totem; grava o sal e o resumo do link na primeira vez e devolve os dois. O papel não lê pedido_acompanhe.
 * Nada de tabela temporária. Tabela nova que o totem precise usar entra AQUI (e no teste `totem-pedido.teste.ts`).
 */
export const TABELAS_DO_TOTEM = {
  /**
   * Só leitura, inteiras: o cardápio (combos, adicionais, tamanhos e alérgenos), a disponibilidade (fichas e estoque, sem dado
   * de pessoa), os horários, a estimativa da fila e as regras. E as tabelas do simulador do Pix (só homologação e testes).
   */
  ler: [
    "adicional", "alergenico", "categoria", "combo_opcao", "combo_parte", "estimativa_config",
    "estoque_lote", "estoque_margem_online", "ficha", "ficha_config", "ficha_item", "ficha_pendencia",
    "ficha_versao", "grupo_adicional", "horario_unidade", "horario_unidade_data", "horario_venda", "horario_venda_data", "ingrediente",
    "ingrediente_alergenico", "ingrediente_conversao", "loja_online_config",
    // As fotos do cardápio e do descanso (PR A3, H215): a MESMA visão estreita da loja online (migração 0096), a foto ativa de um
    // produto que o site mostra, só com a versão, o tamanho e o arquivo. Nunca a tabela produto_foto inteira (quem enviou,
    // quando, as fotos inativas); dela o totem continua só com o id, o produto e se está ativa.
    "loja_foto",
    // O simulador do Pix (só homologação e testes; nunca na produção, conferir-sem-simulador.sh): o "Cancelar" pergunta ao banco
    // simulado se já foi pago (H42). São só os Pix de mentira.
    "pix_simulador_pagamento", "producao_ticket",
    "produto", "produto_acabou", "produto_acabou_fim", "produto_grupo_adicional", "produto_tamanho", "produto_tempo_medido",
    "rodada_estimativa", "tipo_producao", "tipo_producao_capacidade_turno", "treino_ambiente", "turno", "unidade",
  ],
  /**
   * Por coluna (revisão do PR T2a, A1): o que o totem lê de tabelas com dado de outras pessoas, sem esse dado. Nunca a chave do
   * carrinho, o IP, a conta, o contato, o nome do pedido, as observações, a descrição dos tickets nem o Pix (txid, "copia e cola",
   * pagamento) dos outros: o do próprio pedido vem pelas funções do banco (totem_cobranca, totem_chave_usada).
   */
  lerColunas: {
    // Sem os textos livres da equipe (revisão do PR T2a, BAIXO 8): o motivo da contagem e da pausa, a observação da linha do
    // estoque e a observação e os valores do fim da contagem. Só o que a disponibilidade lê.
    estoque_contagem: ["id", "tipo", "area", "dia", "aberta_por", "aberta_em"],
    estoque_contagem_fim: ["contagem_id", "situacao", "movimento_id", "por", "em"],
    estoque_contagem_item: ["id", "contagem_id", "item_id", "local", "motivo"],
    estoque_linha: ["item_id", "area", "saudavel", "emergencia", "abastecimento", "aviso_guardado", "alterado_por", "alterado_em"],
    pausa_venda: ["id", "unidade_id", "canal", "categoria_id", "inicio", "ate", "criada_por", "encerrada_em", "encerrada_por"],
    // Da equipe, só o nome e se está ativa (a disponibilidade lê a ficha com o nome de quem a gravou, como a loja; H46).
    usuario: ["id", "nome", "ativo"],
    produto_foto: ["id", "produto_id", "ativa"],
    pedido: ["id", "unidade_id", "tipo", "mesa", "canal", "aberto_por", "aberto_em", "servico_porcento"],
    // Sem a chave do lançamento (3ª revisão do PR T2a, BAIXO 8): o totem não lança com chave (é a do carrinho de cada pedido).
    pedido_item: ["id", "rodada_id", "produto_id", "quantidade", "escolha", "origem", "lancado_por", "lancado_em", "removido_por",
      "removido_em", "unitario_centavos", "total_centavos", "preco", "veio_de", "sessao_id", "removido_sessao"],
    pedido_fim: ["pedido_id", "situacao"],
    pedido_conta_evento: ["id", "pedido_id", "tipo"],
    pedido_item_cancelamento: ["pedido_item_id", "quantidade"],
    pedido_prioridade: ["id", "pedido_id", "ligada", "em"],
    producao_ticket_item: ["id", "ticket_id", "pedido_item_id", "produto_id", "quantidade"],
    producao_item_evento: ["id", "ticket_item_id", "situacao", "prazo_s", "desfaz", "estacao_id", "em"],
    loja_pedido: ["id", "pedido_id", "ponto_de_venda", "totem_id", "criado_em"],
    loja_pagamento: ["id", "loja_pedido_id", "forma", "provedor", "valor_centavos", "estado", "criado_em", "expira_em"],
    // Lidas por gatilhos das tabelas que o totem grava (loja_pagamento_so_avanca ao encerrar): só as colunas que eles leem.
    loja_estorno: ["loja_pagamento_id", "estado", "estornado_em"],
    loja_pedido_cancelamento: ["loja_pedido_id"],
  } as Record<string, string[]>,
  /**
   * O que o totem grava. Os gatilhos da 0120 (totem_so_o_proprio e os do pedido do totem) recusam o que não for do próprio
   * pedido do totem; o saldo e o item do estoque o totem só trava (o "FOR UPDATE" pede a permissão de mudar), nunca muda.
   */
  gravar: {
    // O nome na TV (migração 0156, decisão D7 de 26/12/2026): o totem marca o sim só no pedido que cria (inserção); mudar, nunca.
    pedido: { inserir: ["unidade_id", "tipo", "canal", "nome", "nome_na_tv", "aberto_por"], mudar: ["aberto_em"] },
    // A rodada e o item por coluna, SEM as colunas de horário (criada_em, enviada_em, lancado_em, removido_em): o horário é
    // sempre o do banco (4ª revisão do PR T2a, BAIXO 1). O estado da rodada entra na lista só para o gatilho dar a recusa
    // certa (nasce "aberta" e nunca muda); mudar no item, só o preço gravado no "Pagar".
    pedido_rodada: { inserir: ["pedido_id", "numero", "estado", "criada_por"], mudar: ["estado"], ler: true },
    pedido_item: {
      inserir: ["rodada_id", "produto_id", "quantidade", "escolha", "observacao", "origem", "cliente", "lancado_por", "sessao_id", "chave",
        "unitario_centavos", "total_centavos", "preco"],
      mudar: ["unitario_centavos", "total_centavos", "preco"],
    },
    // O horário do histórico, da reserva e do fim da reserva é sempre o do banco (RC-17; 3ª revisão do PR T2a, MÉDIO 2): o
    // totem não grava a coluna `em`. O autor, os gatilhos da 0120 conferem (o autor técnico do totem).
    pedido_rodada_evento: { inserir: ["rodada_id", "de", "para", "por"] },
    pedido_fim: { inserir: ["pedido_id", "situacao", "por"] },
    // O item do estoque que falta nasce vazio, só com o que diz qual é (revisão do PR T2a, MÉDIO 3; o gatilho confere também).
    estoque_item: { inserir: ["ingrediente_id", "preparo_id", "area_preparo"], mudar: ["atualizado_em"], ler: true },
    estoque_saldo: { mudar: ["quantidade"], ler: true },
    // A reserva: o "FOR UPDATE" pede a permissão de mudar o prazo; o gatilho recusa a mudança de verdade.
    estoque_reserva: { inserir: ["rodada_id", "expira_em", "por"], mudar: ["expira_em"], ler: true },
    // Por coluna, como as outras (Segurança S3, migração 0203): nada de INSERT na tabela inteira.
    estoque_reserva_linha: { inserir: ["reserva_id", "item_id", "area", "quantidade"], ler: true },
    estoque_reserva_fim: { inserir: ["reserva_id", "situacao", "por"], ler: true },
    // A conta do app (migração 0141, PR T3b parte 2a): o totem grava só o número da conexão confirmada e os pontos; a conta, o
    // banco preenche pela conexão (o totem não escreve nem lê o número da conta).
    // O desconto e a troca (migração 0151, PR T3b parte 2b): o tipo e o valor do desconto, a versão do Clube, os pontos e o valor
    // da troca e o número da autorização do celular; o banco confere tudo contra a autorização, que o totem não lê.
    loja_pedido: {
      inserir: ["pedido_id", "chave", "receber", "subtotal_centavos", "taxa_entrega_centavos", "desconto_centavos", "total_centavos", "ponto_de_venda", "totem_id",
        "totem_conexao_id", "clube_pontos", "clube_pontos_versao_id", "desconto_tipo", "clube_versao_id", "resgate_pontos", "resgate_centavos", "totem_autorizacao_id"],
    },
    // O item do prêmio trocado por pontos (migração 0151): a linha da troca, que o gatilho confere (só inserção; sem ler).
    clube_resgate_item: { inserir: ["pedido_item_id", "pedido_id", "premio_id", "premio_versao_id", "pontos", "valor_centavos"] },
    // A referência (txid) só na cobrança do cartão presencial (migração 0161: no Pix, o gatilho recusa; o prazo do cartão é do banco).
    loja_pagamento: { inserir: ["loja_pedido_id", "forma", "provedor", "valor_centavos", "txid"], mudar: ["estado", "txid", "copia_e_cola", "expira_em", "motivo", "encerrado_em"] },
    // A ordem para a maquininha do próprio totem (migração 0161, Totem T5-2a): o gatilho confere o terminal, o totem e a vaga.
    totem_cartao_cobranca: { inserir: ["loja_pagamento_id", "terminal_id"] },
    pix_simulador_cobranca: { inserir: ["txid", "valor_centavos", "expira_em"], ler: true },
  } as Record<string, { inserir?: string[] | null; mudar?: string[] | null; ler?: boolean }>,
};

export const FUNCOES_DO_TOTEM: string[] = [
  // O aparelho (migração 0118).
  "totem_pareamento_tentar(text, text, text)",
  "totem_pareamento_usar(bigint, text)",
  "totem_do_token(text)",
  "totem_acesso_recusado(text, integer, text)",
  // A TV de retirada (migração 0157, decisão 0077): parear em duas etapas, achar a TV pelo token, registrar a recusa e a fila
  // (só a senha, a situação, a hora do pronto, o modo e a origem; nunca nome, itens, valores ou números internos).
  "painel_pareamento_tentar(text, text, text)",
  "painel_pareamento_usar(bigint, text)",
  "painel_do_token(text)",
  "painel_acesso_recusado(text, integer, text)",
  "painel_fila(text)",
  // A senha do dia do próprio pedido (migração 0123), pelo token do aparelho e pela cobrança: nem a tabela, nem o volume do dia.
  "totem_senha_do_pedido(text, integer)",
  // O link do "Acompanhe" da tela final (migração 0170, decisão 0076): só da cobrança PAGA do próprio totem e enquanto vale; o
  // pedido, o sal e o resumo (o segredo o servidor do totem tira com a chave do cofre). Sem o sal, a chave sozinha não abre nada.
  "totem_acompanhe_link(text, integer, bytea, bytea)",
  "totem_batimento(text)",
  // "Chamar atendente" (migração 0163, H25): um chamado aberto por totem, um novo por minuto; o aviso vai aos cargos de
  // atendimento da unidade do totem. O papel não lê os chamados nem os avisos.
  "totem_chamado_abrir(text, text)",
  // O alerta da ficha divergente (migração 0213, Segurança S6): o "Pagar" recusado duas vezes pela conferência da ficha avisa a
  // gerência; só os números dos produtos, um aviso por hora por unidade. O papel não lê nem grava os avisos.
  "totem_ficha_divergente_avisar(text, integer[])",
  // A conta do app no totem (migração 0124, PR T3b): o QR de uso único, a situação (só o primeiro nome e os pontos, H15) e
  // desconectar (H16). Pelo resumo do token do aparelho, como as de cima.
  "totem_conta_codigo_novo(text, bytea)",
  "totem_conta_situacao(text, bigint)",
  "totem_conta_encerrar(text, text)",
  // H78 (revisão do PR 442, M1): "Sou eu" na pergunta da conexão que chegou.
  "totem_conta_confirmar(text)",
  // As entradas da conta conectada e confirmada (migração 0141, PR T3b parte 2a): membro, em serviço, funcionário, as regras do
  // Clube e o momento da unidade; nunca o número da conta, o nome, o contato ou o saldo. Com as travas do "Pagar".
  "totem_conta_entradas(text, boolean)",
  // O desconto e a troca (migração 0151, PR T3b parte 2b): os prêmios que a conta conectada pode trocar, pedir a confirmação no
  // celular (o banco sorteia os 2 dígitos) e a situação dela. A autorização é do celular; o totem nunca autoriza.
  "totem_conta_premios(text)",
  // O "Combina com" (migração 0169, A4): os mais pedidos juntos na unidade do aparelho, pelo resumo do token. Só pares de ids e a
  // posição (até 10 por produto): nada de contagem, pedido, pessoa ou valor. O totem continua sem ler os pedidos para isso.
  "totem_combina_com(text)",
  "totem_conta_pedir_confirmacao(text, text, integer, integer, integer[])",
  "totem_conta_autorizacao_situacao(text, bigint)",
  // "Repetir o último pedido" (migração 0160, PR T3b parte 2c): os itens do último pedido pago da conta conectada e confirmada,
  // só produto, nome, quantidade e escolha (sem preço, observação, prêmio, conta, pedido ou data).
  "totem_conta_ultimo_pedido(text)",
  // O pedido (migração 0120): o autor técnico do totem (sem ler o cadastro da equipe) e a conferência do pedido do totem,
  // que o gatilho do loja_pedido chama (SECURITY DEFINER: lê o cadastro dos totens, que o papel não lê).
  "totem_autor_tecnico()",
  "totem_pedido_confere(integer, integer, integer)",
  // O próprio pedido (revisão do PR T2a, A1): se a linha é do pedido do totem (os gatilhos chamam), a cobrança do totem, a chave
  // do carrinho já usada e os pedidos do totem na última hora (H40).
  "totem_alvo_proprio(text, bigint)",
  "totem_cobranca(text, integer)",
  // O "Cancelar pedido" (migração 0207; revisão do PR 744, L1): se o banco já disse que o Pix da PRÓPRIA cobrança foi pago (só sim
  // ou não). O totem continua sem ler totem_pago_visto.
  "totem_cobranca_pago_visto(text, integer)",
  "totem_chave_usada(text)",
  "totem_pedidos_na_hora(integer)",
  // O cartão presencial (migração 0161, Totem T5-2a): o próprio terminal pelo token, e iniciar, consultar e cancelar no
  // simulador (só homologação e testes; nota B4 da revisão do PR 458). Nunca aprovar nem recusar.
  "totem_cartao_terminal(text)",
  "cartao_presencial_simulador_iniciar(text, text, integer, integer)",
  "cartao_presencial_simulador_consultar(text)",
  "cartao_presencial_simulador_cancelar(text)",
  // A Mercado Pago Point (migração 0165, H250 a H259): o pedido gravado antes de mandar, o envio e a recusa certa, o número da
  // ordem e a linha da cobrança, pela referência. Nunca as tabelas, nunca a devolução.
  "cartao_presencial_mp_linha(text)",
  "cartao_presencial_mp_pedir(text, text, integer, integer, text)",
  "cartao_presencial_mp_enviar(text, text)",
  "cartao_presencial_mp_gravar_ordem(text, text)",
  // A reserva e o envio conferem o autor técnico da loja (o gatilho do fim do pedido e o recusarPedidoOnline): só o id e o nome.
  "loja_autor_tecnico()",
  // A previsão (a capacidade da cozinha pelos tablets, só números), o dia da loja (validade dos lotes) e a venda agora.
  "capacidade_por_quem_entrou(integer)",
  "hoje_na_loja()",
  "situacao_de_venda(integer, text, integer, timestamp with time zone)",
  "turno_em(integer, timestamp with time zone)",
  // A visão loja_foto (PR A3, H215) lê a site_produto_publico, que monta o endereço de cada produto com esta função; o PostgreSQL
  // confere a permissão das FUNÇÕES de uma visão em quem consulta. Só troca letras de um texto (sem tabela, sem SECURITY DEFINER),
  // como na loja.
  "site_slug(text)",
];

/**
 * As funções do totem de migrações recentes, cujo GRANT vai com a condição (a função existe): os testes das migrações de antes (ex.:
 * o da 0203) aplicam estas permissões num banco sem elas, como a condição das tabelas da 0185 e da 0195. A implantação aplica
 * depois de todas as migrações, e o ensaio confere a lista exata.
 */
const FUNCOES_DO_TOTEM_COM_CONDICAO = ["totem_cobranca_pago_visto(text, integer)", "totem_ficha_divergente_avisar(text, integer[])"];

/** O SQL das permissões do papel do totem (o papeis.ts aplica a cada implantação; os testes também). */
export function permissoesDoTotem(): string {
  const t = TABELAS_DO_TOTEM;
  const lista = (x: string[]) => x.map((n) => `"${n}"`).join(", ");
  const partes = [
    // Sem tabela temporária (como a loja, 2ª rodada da 0083).
    "DO $$ BEGIN EXECUTE format('REVOKE TEMPORARY ON DATABASE %I FROM PUBLIC, erp_totem', current_database()); END $$;",
    "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM erp_totem;",
    "REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM erp_totem;",
    "REVOKE ALL ON ALL ROUTINES IN SCHEMA public FROM erp_totem;",
    "GRANT USAGE ON SCHEMA public TO erp_totem;",
    `GRANT SELECT ON ${lista(t.ler)} TO erp_totem;`,
  ];
  for (const [tabela, cols] of Object.entries(t.lerColunas)) partes.push(`GRANT SELECT (${lista(cols)}) ON "${tabela}" TO erp_totem;`);
  for (const [tabela, g] of Object.entries(t.gravar)) {
    if (g.ler) partes.push(`GRANT SELECT ON "${tabela}" TO erp_totem;`);
    // Só por coluna (Segurança S3, migração 0203): nunca a tabela inteira, que deixaria o totem escolher o id e a hora.
    if (g.inserir === null) throw new Error(`TABELAS_DO_TOTEM: a inserção em ${tabela} precisa das colunas.`);
    if (g.inserir !== undefined) partes.push(`GRANT INSERT (${lista(g.inserir)}) ON "${tabela}" TO erp_totem;`);
    if (g.mudar !== undefined) partes.push(g.mudar === null ? `GRANT UPDATE ON "${tabela}" TO erp_totem;` : `GRANT UPDATE (${lista(g.mudar)}) ON "${tabela}" TO erp_totem;`);
  }
  // Nenhuma sequência (Segurança S3, migração 0203): a identidade não pede USAGE a quem insere sem o id, e com o USAGE o totem
  // gastava números com nextval() até o fim da sequência (nenhum pedido nascia mais). O REVOKE ALL lá em cima já tira tudo.
  for (const f of FUNCOES_DO_TOTEM)
    partes.push(
      FUNCOES_DO_TOTEM_COM_CONDICAO.includes(f)
        ? `DO $grant$ BEGIN IF to_regprocedure('${f}') IS NOT NULL THEN GRANT EXECUTE ON FUNCTION ${f} TO erp_totem; END IF; END $grant$;`
        : `GRANT EXECUTE ON FUNCTION ${f} TO erp_totem;`,
    );
  return partes.join("\n");
}
