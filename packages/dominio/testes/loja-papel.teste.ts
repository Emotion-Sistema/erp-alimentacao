/**
 * O papel restrito da loja pública (`erp_loja`, E27 parte 3, decisão 0059; pendência da 0051), com as MESMAS permissões
 * que a implantação aplica (permissoesDaLoja). O que a loja faz de verdade está nos testes da loja (apps/loja/testes e
 * loja-convenio.teste.ts, que já rodam neste papel); aqui, o que ela NÃO pode: ler nem mexer no que não é dela, apagar ou
 * truncar histórico, mudar preço ou regra, executar as funções do sistema (SECURITY DEFINER) e ler o segundo fator.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { FUNCOES_DA_LOJA, FUNCOES_DA_LOJA_COM_CONDICAO, permissoesDaLoja, TABELAS_DA_LOJA } from "../../banco/src/papeis-regras";
import {
  abrirCaixa,
  abrirPedido,
  criarTerminal,
  cpfFicticio, criarUsuario,
  enviarRodada,
  lancarItem,
  receberPagamento,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let loja: Banco;
let gerente: Ator;
let atendente: Ator;
let produtoId: number;
const s = randomUUID().slice(0, 6);
let n = 0;

/** Um pedido de balcão, feito por este arquivo (não depende de outro arquivo de teste), já na cozinha. */
async function pedidoDoBalcao(): Promise<number> {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return pedidoId;
}
const negado = /permission denied|permissão negada/;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, gerente, { nome: `Papel loja ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa papel loja ${s}`, area: "cozinha" })).id;
  produtoId = (await salvarProduto(db, gerente, { nome: `Prato papel loja ${s}`, categoriaId: cat, precoCentavos: 2000, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
});
afterAll(async () => {
  await loja.destroy();
  await db.destroy();
});

describe("o papel da loja pública (erp_loja)", () => {
  it("as listas só têm tabelas e funções que existem (uma tabela renomeada não abre nem fecha nada em silêncio)", async () => {
    const t = TABELAS_DA_LOJA;
    const nomes = [...new Set([...t.ler, ...t.inserir, ...t.mudar, ...t.soMudar, ...t.soInserir, ...t.apagar, ...Object.keys(t.colunas), ...Object.keys(t.inserirColunas)])];
    const existem = (await sql<{ nome: string }>`SELECT c.relname AS nome FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v') AND c.relname = ANY(${nomes}::text[])`.execute(db)).rows.map((x) => x.nome);
    expect(nomes.filter((x) => !existem.includes(x))).toEqual([]);
    // As com condição também existem (com todas as migrações, como na implantação).
    for (const f of [...FUNCOES_DA_LOJA, ...FUNCOES_DA_LOJA_COM_CONDICAO]) expect((await sql<{ ok: boolean }>`SELECT to_regprocedure(${f}) IS NOT NULL AS ok`.execute(db)).rows[0]!.ok, f).toBe(true);
    // Apagar só nos contadores. Os vínculos não (revisão da 0061): só pela função
    // loja_conta_apagar_vinculos, com a conta já apagada. Os dados pessoais da conta, o cadastro do Clube e as alergias
    // (Portão 3, M1, migração 0133): só pelas funções da sessão, ao sair do Clube e na exclusão a pedido.
    // O código de entrada (cliente_codigo), desde a 0233 (Segurança S10a), só pelas funções do código.
    expect([...t.apagar].sort()).toEqual(["limite_publico", "limite_tentativa"].sort());
    // Os dados pessoais (Portão 3, M1): em nenhuma lista da loja; a sessão, só o fim.
    const todasAsListas = [...t.ler, ...t.inserir, ...t.mudar, ...t.soMudar, ...t.soInserir, ...t.apagar, ...Object.keys(t.colunas)];
    for (const tabela of ["cliente_dados", "clube_membro_dados", "clube_membro_alergia", "usuario_cpf"]) expect(todasAsListas, tabela).not.toContain(tabela);
    expect(t.mudarColunas).toEqual({ cliente_sessao: ["encerrada_em"] });
  });

  it("não lê o que não é da loja: auditoria, sessões da gestão, financeiro, caixa (e a credencial do Pix nele), a fatura... e o segundo fator", async () => {
    for (const tabela of ["auditoria", "sessao", "fin_lancamento", "caixa_sessao", "caixa_config", "convenio_fatura_quitacao", "fiscal_documento", "fornecedor", "estoque_recebimento", "treino_registro", "empresa_orcamento"])
      await expect(sql`SELECT * FROM ${sql.table(tabela)} LIMIT 1`.execute(loja), tabela).rejects.toThrow(negado);
    await expect(sql`SELECT totp_segredo FROM usuario LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT codigo_hash FROM usuario LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM aviso LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT texto FROM aviso LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT dados FROM outbox_evento LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    // Nem o login da equipe (segunda revisão): o autor técnico vem da função; da equipe, só o nome e se está ativa.
    await expect(sql`SELECT login FROM usuario LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT id, nome, ativo FROM usuario LIMIT 1`.execute(loja)).resolves.toBeDefined();
    const tecnico = (await sql<{ nome: string }>`SELECT nome FROM loja_autor_tecnico()`.execute(loja)).rows;
    expect(tecnico).toEqual([{ nome: "Loja online (sistema)" }]);
  });

  it("revisão: não lê o resumo da senha da equipe, o sal do convênio, a lista de pessoas (nomes e resumos de CPF) nem o valor das faturas", async () => {
    await expect(sql`SELECT senha_hash FROM usuario LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT sal FROM convenio LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM convenio_pessoa LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT nome, cpf_resumo FROM convenio_pessoa_versao LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT total_centavos FROM convenio_fatura LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    // Da fatura, só se o mês está fechado (o lançamento confere); do convênio, a unidade.
    await expect(sql`SELECT convenio_id, mes FROM convenio_fatura LIMIT 1`.execute(loja)).resolves.toBeDefined();
    await expect(sql`SELECT id, unidade_id FROM convenio LIMIT 1`.execute(loja)).resolves.toBeDefined();
    // Decisão 0061: nenhuma função da loja devolve dado de senha (a que devolvia o resumo de um login saiu na 0079).
    expect((await sql<{ x: string | null }>`SELECT to_regprocedure('loja_funcionario_para_ligar(text)')::text AS x`.execute(db)).rows[0]!.x).toBeNull();
    const resultados = (
      await sql<{ r: string }>`SELECT pg_get_function_result(p.oid) AS r FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND has_function_privilege('erp_loja', p.oid, 'EXECUTE')`.execute(db)
    ).rows.map((x) => x.r);
    for (const r of resultados) expect(r).not.toMatch(/senha|hash/i);
    expect((await sql<{ x: boolean }>`SELECT loja_convenio_pessoa_ativa(-1, -1) AS x`.execute(loja)).rows[0]!.x).toBe(false);
    expect((await sql<{ x: number | null }>`SELECT loja_convenio_pessoa_do_resumo(-1, 'cpf', 'scrypt:N=32768,r=8,p=1', 'x') AS x`.execute(loja)).rows[0]!.x).toBeNull();
  });

  it("revisão: a loja não encerra pedido que não é dela (salão, balcão, mesa)", async () => {
    // O próprio teste cria o pedido do balcão (antes dependia de outro arquivo e falhava sozinho).
    const pedido = { id: await pedidoDoBalcao() };
    const sistema = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    const gerenteId = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'gerente'`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedido.id}, 'cancelado', ${sistema})`.execute(loja)).rejects.toThrow(/só encerra pedido da loja online/);
    // Nem com outra pessoa como autor: o papel da loja é que não pode.
    await expect(sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedido.id}, 'cancelado', ${gerenteId})`.execute(loja)).rejects.toThrow(/só encerra pedido da loja online/);
    // O autor técnico da loja também não, por qualquer caminho (o aplicativo).
    await expect(sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedido.id}, 'cancelado', ${sistema})`.execute(db)).rejects.toThrow(/só encerra pedido da loja online/);
    expect((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${pedido.id}`.execute(db)).rows).toEqual([]);
  });

  it("não apaga nem trunca histórico, não muda preço, regra da loja, usuário nem pagamento", async () => {
    await expect(sql`DELETE FROM pedido WHERE id = -1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM loja_pedido WHERE id = -1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`TRUNCATE limite_publico`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE produto SET preco_centavos = 1 WHERE id = -1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE loja_online_config SET pagamento_online = true WHERE id = -1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO loja_online_config (unidade_id, aceita_entrega, aceita_retirada, pedido_minimo_centavos, faixa_minutos, prazo_extra_min, por) VALUES (1, true, true, 0, 30, 0, 1)`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE usuario SET ativo = true WHERE id = -1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE pedido_pagamento SET valor_centavos = 1 WHERE id = -1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE loja_estorno SET estado = 'estornado' WHERE id = -1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, por) VALUES (1, 'devolvido', 'aviso', 1, 1)`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE convenio_versao SET ativo = true WHERE id = -1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`CREATE TABLE intrusa (x int)`.execute(loja)).rejects.toThrow(negado);
  });

  it("segunda revisão: a loja não grava Pago nem estorno de caixa (só o caixa marca Pago), mesmo em nome do operador", async () => {
    const login = `papel.cx.${s}.${++n}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa papel ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const caixa = await atorDoCargo(db, "caixa", login);
    const terminal = (await criarTerminal(db, gerente, { nome: `Papel loja ${s} ${n}` })).id;
    const sessaoId = (await abrirCaixa(db, caixa, { terminalId: terminal, fundo: { "5000": 1 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: `papel-${s}-${++n}` })).sessao!.id;
    try {
      const pago = await pedidoDoBalcao();
      await receberPagamento(db, caixa, { pedidoId: pago, forma: "dinheiro", valorCentavos: 2000, recebidoCentavos: 2000, chave: `papel-${s}-${++n}` });
      const pagamentoId = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${pago}`.execute(db)).rows[0]!.id;
      const alvo = await pedidoDoBalcao();
      // A prova do revisor (prova_caixa.sql), no papel da loja e no plano genérico: as duas recusadas.
      await expect(
        sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, recebido_centavos, chave, por)
          VALUES (${alvo}, ${sessaoId}, 'dinheiro', 1, 1, ${`invasor-caixa-${alvo}`}, ${caixa.usuarioId})`.execute(loja),
      ).rejects.toThrow(/não grava Pago nem estorno de caixa|permission denied/);
      await expect(
        sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por) VALUES (${pagamentoId}, ${sessaoId}, 'invasor', ${caixa.usuarioId}, ${caixa.usuarioId})`.execute(loja),
      ).rejects.toThrow(/não grava Pago nem estorno de caixa|permission denied/);
      expect((await sql`SELECT 1 FROM pedido_pagamento WHERE pedido_id = ${alvo}`.execute(db)).rows).toEqual([]);
      expect((await sql`SELECT 1 FROM pedido_pagamento_estorno WHERE pagamento_id = ${pagamentoId}`.execute(db)).rows).toEqual([]);
      // A trava do caixa é com as permissões de quem grava (SECURITY INVOKER), como era antes da 0077.
      expect((await sql<{ d: boolean }>`SELECT prosecdef AS d FROM pg_proc WHERE proname = 'caixa_recebimento_na_sessao'`.execute(db)).rows[0]!.d).toBe(false);
    } finally {
      await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
        VALUES (${sessaoId}, 0, '{}', 0, '{}', ${`papel-fim-${sessaoId}`}, ${caixa.usuarioId})`.execute(db);
      await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE id = ${sessaoId} AND fechada_em IS NULL`.execute(db);
    }
  });

  it("não executa as funções do sistema (SECURITY DEFINER) nem as do site (só a site_slug, das fotos); só as da lista", async () => {
    await expect(sql`SELECT loja_estorno_confirmar(1, 'X1', 1, 1, 'worker', 1)`.execute(loja)).rejects.toThrow(negado);
    const executa = (
      await sql<{ nome: string; definidor: boolean }>`
        SELECT p.oid::regprocedure::text AS nome, p.prosecdef AS definidor FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND has_function_privilege('erp_loja', p.oid, 'EXECUTE') ORDER BY 1`.execute(db)
    ).rows;
    // SECURITY DEFINER: só as estreitas (revisão da 0059), com o search_path fixo terminando em pg_temp.
    expect(executa.filter((f) => f.definidor).map((f) => f.nome).sort()).toEqual([
      // Migração 0158 (decisão 0076): o "Acompanhe" público, pelo resumo do segredo do link; só o pedido, a unidade, a senha e
      // o fim, e só com o link valendo.
      // Migração 0173 (plano da senha, PR 10): ligar e parar o aviso "Senha 047 pronta" deste aparelho, pelo mesmo resumo.
      "acompanhe_aviso_ligar(bytea,text,text,text,bytea)",
      "acompanhe_aviso_parar(bytea,bytea)",
      "acompanhe_do_link(bytea)",
      // Decisão 0065 (migração 0082): só números (quantas pessoas em cada tipo), para a previsão do carrinho.
      "capacidade_por_quem_entrou(integer)",
      // Migração 0100 (parte 7 da 0072): guardar o carrinho do membro (só o desta conta, só de membro ativo; não devolve nada).
      "clube_carrinho_guardar(integer,text,jsonb)",
      // Migração 0106 (revisão do PR 408, BAIXOS 5 e 7): o código do Clube para a comanda, sorteado pelo banco e amarrado à sessão.
      "clube_codigo_comanda_novo(text)",
      // Migração 0097 (H44 da 0072): se a própria conta tem entrada esperando (só sim ou não) e a entrada no Clube, a única
      // porta (compara sem devolver nada das outras contas; grava a entrada para conferir ou o membro desta conta).
      "clube_conta_em_conferencia(integer)",
      // Migração 0098 (H73): a cortesia de aniversário da própria conta: se está à disposição (só a data) e pedir (só na
      // semana, uma vez por ano, conferida pelo banco). O presente de aniversário de uma conta saiu da loja.
      "clube_cortesia_disponivel(integer)",
      "clube_cortesia_pedir(integer)",
      "clube_entrada_conferir(integer,text,text,date,text,jsonb,boolean,text[],boolean,text,text,text)",
      // Migração 0102 (revisão do PR 404, item 3): a entrada que espera a conferência da própria conta, para a cópia dos dados.
      "clube_entrada_da_sessao(text)",
      // Portão 3, M1 (migração 0133): o membro ativo da conta (só o número do membro), SECURITY DEFINER para a loja não ler as
      // tabelas dos dados pessoais.
      "clube_membro_ativo(integer)",
      // Migração 0112 (parte 5e da 0072): o Clube no QR da mesa, amarrado ao segredo do celular (e ao da conta): o próprio
      // celular, o desconto de cada item (sem a conta), ligar, trocar pontos e "é para outra pessoa" pela mesa (revisão do PR
      // 419, B5: a troca e o "para outra pessoa" conferem também a sessão da conta no banco).
      "clube_mesa_da_sessao(text,text)",
      "clube_mesa_descontos(integer)",
      "clube_mesa_ligar(text,text)",
      "clube_mesa_para_outra(text,text,integer)",
      "clube_mesa_presente(text,text,integer)",
      "clube_mesa_presente_da_sessao(text)",
      "clube_mesa_previa(text)",
      "clube_mesa_trocar(text,text,integer,integer)",
      // Migração 0108 (parte 6b da 0072): o "Não quero mais ofertas" da notificação (só desliga as ofertas da conta do código).
      "clube_ofertas_descadastrar(text)",
      // Decisão 0072, parte 3 (migração 0094): o vencimento dos pontos da conta, estreito (só o devido, conferido pelo banco).
      "clube_pontos_vencer(integer)",
      // Migração 0108: se a conta recebe ofertas (só sim ou não), para ligar o aparelho.
      "clube_recebe_ofertas(integer)",
      "loja_autor_tecnico()",
      // Portão 3, M1 (migração 0133): os dados pessoais da conta e do Clube só pela sessão do aparelho (o segredo do cookie,
      // com o resumo calculado no banco): cada uma mexe só na conta daquela sessão. E pagar na entrega pela conta (só dois sim
      // ou não, sem o telefone).
      "loja_clube_apagar_cadastro(text)",
      "loja_clube_cadastro(text)",
      "loja_clube_guardar_alergias(text,text[],boolean)",
      "loja_clube_mudar_endereco(text,text,jsonb)",
      "loja_clube_mudar_ofertas(text,boolean)",
      "loja_clube_tem_alergia(text)",
      "loja_clube_tirar_alergias(text)",
      // Migração 0233 (Segurança S10a): o código de entrada só pelas funções (o banco calcula o resumo e confere).
      "loja_codigo_do_aparelho(text,text)",
      "loja_codigo_gravar(text,text,text,integer)",
      "loja_codigo_nao_saiu(bigint)",
      "loja_codigo_tentar(integer,text)",
      "loja_codigo_usar(bigint,integer)",
      "loja_codigos_da_conta_apagada(text)",
      "loja_conta_anonimizar_pedidos(integer)",
      "loja_conta_apagar_clube(integer)",
      "loja_conta_apagar_dados(text)",
      "loja_conta_apagar_vinculos(integer)",
      "loja_conta_dados(text)",
      "loja_conta_entrar(bigint,text,text,integer,text,text,text)",
      "loja_conta_esta_apagada(integer)",
      "loja_conta_guardar_carrinho(text,jsonb)",
      "loja_conta_guardar_endereco(text,jsonb)",
      "loja_conta_mudar_dados(text,text,text)",
      // Migração 0175: a conta paga do resto zero do convênio (só o pedido online pago inteiro na fatura da empresa, já
      // enviado, uma vez; a loja não insere a conta paga direto).
      "loja_conta_quitada_na_fatura(integer)",
      "loja_conta_tentar(text,text,text)",
      "loja_convenio_para_conferir(integer,text)",
      "loja_convenio_pessoa_ativa(integer,integer)",
      "loja_convenio_pessoa_do_resumo(integer,text,text,text)",
      "loja_fatura_online_confere(integer,integer,integer,integer,integer)",
      "loja_funcionario_da_conta(integer)",
      // Migração 0110 (revisão do PR 414, M2): se a conta está suspensa para pagar na entrega (só sim ou não). Desde a 0143, com o
      // resumo do telefone, e a loja não executa mais a função da suspensão direto.
      "loja_na_entrega_da_conta(integer,bytea)",
      // Migração 0147 (H130 a H137): a senha do dia do pedido do app, pelo resumo do link (o "Acompanhe"); só o número.
      "loja_senha_do_pedido(bytea)",
      "loja_sessao_da_conta(text)",
      // Migração 0196 (G4, revisão do PR 710): os chamados do garçom em aberto do próprio celular da mesa (só o motivo e a hora).
      "mesa_chamado_situacao(integer)",
      "mesa_chamados_em_aberto(integer)",
      "mesa_sem_entrar_em_aberto(integer,text)",
      // Revisão do PR 567, L2 (migração 0151): o gatilho do pedido pergunta se o autor é o técnico do totem (só sim ou não).
      "pedido_autor_e_do_totem(integer)",
      // Migração 0124 (PR T3b): a conta do app no totem, pelo segredo da sessão da conta: a prévia, conectar (uso único, só
      // daquele totem), a conexão aberta da própria conta e "Desconectar".
      // Migração 0151 (PR T3b parte 2b): a confirmação que o totem pediu (sem os 2 números) e "Usar" com os 2 números.
      "totem_conta_autorizar(text,uuid,text)",
      "totem_conta_conectar(text,text,uuid)",
      "totem_conta_confirmacao_do_celular(text)",
      "totem_conta_do_celular(text)",
      "totem_conta_previa(text,text)",
      "totem_conta_sair_celular(text)",
    ]);
    expect(executa.map((f) => f.nome).sort()).toEqual([
      // Migração 0158: o "Acompanhe" público (acima). Migração 0173: o aviso da senha (acima).
      "acompanhe_aviso_ligar(bytea,text,text,text,bytea)",
      "acompanhe_aviso_parar(bytea,bytea)",
      "acompanhe_do_link(bytea)",
      "capacidade_por_quem_entrou(integer)",
      // Migração 0100: o carrinho do membro (acima).
      "clube_carrinho_guardar(integer,text,jsonb)",
      "clube_codigo_comanda_novo(text)",
      // Migração 0097: a entrada no Clube (acima).
      "clube_conta_em_conferencia(integer)",
      // Migração 0098: a cortesia de aniversário (acima).
      "clube_cortesia_disponivel(integer)",
      "clube_cortesia_pedir(integer)",
      "clube_entrada_conferir(integer,text,text,date,text,jsonb,boolean,text[],boolean,text,text,text)",
      "clube_entrada_da_sessao(text)",
      // Clube E-MOTION (decisão 0072): o membro ativo da conta (SECURITY DEFINER desde a 0133, acima).
      "clube_membro_ativo(integer)",
      // Migração 0112: o Clube no QR da mesa (acima).
      "clube_mesa_da_sessao(text,text)",
      "clube_mesa_descontos(integer)",
      "clube_mesa_ligar(text,text)",
      "clube_mesa_para_outra(text,text,integer)",
      "clube_mesa_presente(text,text,integer)",
      "clube_mesa_presente_da_sessao(text)",
      "clube_mesa_previa(text)",
      "clube_mesa_trocar(text,text,integer,integer)",
      // Migração 0108: as ofertas (acima).
      "clube_ofertas_descadastrar(text)",
      // Migração 0178 (pendência do PR 393): se a conta tem lote de pontos vencido (só lê o extrato e devolve sim ou não; não
      // é SECURITY DEFINER), no lugar da cópia do SQL que o domínio tinha.
      "clube_pontos_algum_vencido(integer)",
      // Parte 3 (migração 0094): os lotes de pontos da conta (só lê o extrato) e o vencimento (acima).
      "clube_pontos_lotes(integer)",
      "clube_pontos_vencer(integer)",
      "clube_recebe_ofertas(integer)",
      "clube_versao_vigente()",
      "fim_do_aviso(integer,timestamp with time zone)",
      "hoje_na_loja()",
      "loja_autor_tecnico()",
      // Portão 3, M1 (migração 0133): os dados pessoais da conta e do Clube só pela sessão do aparelho (o segredo do cookie,
      // com o resumo calculado no banco): cada uma mexe só na conta daquela sessão. E pagar na entrega pela conta (só dois sim
      // ou não, sem o telefone).
      "loja_clube_apagar_cadastro(text)",
      "loja_clube_cadastro(text)",
      "loja_clube_guardar_alergias(text,text[],boolean)",
      "loja_clube_mudar_endereco(text,text,jsonb)",
      "loja_clube_mudar_ofertas(text,boolean)",
      "loja_clube_tem_alergia(text)",
      "loja_clube_tirar_alergias(text)",
      // Migração 0233 (Segurança S10a): o código de entrada só pelas funções (o banco calcula o resumo e confere).
      "loja_codigo_do_aparelho(text,text)",
      "loja_codigo_gravar(text,text,text,integer)",
      "loja_codigo_nao_saiu(bigint)",
      "loja_codigo_tentar(integer,text)",
      "loja_codigo_usar(bigint,integer)",
      "loja_codigos_da_conta_apagada(text)",
      "loja_conta_anonimizar_pedidos(integer)",
      "loja_conta_apagar_clube(integer)",
      "loja_conta_apagar_dados(text)",
      "loja_conta_apagar_vinculos(integer)",
      "loja_conta_dados(text)",
      "loja_conta_entrar(bigint,text,text,integer,text,text,text)",
      "loja_conta_esta_apagada(integer)",
      "loja_conta_guardar_carrinho(text,jsonb)",
      "loja_conta_guardar_endereco(text,jsonb)",
      "loja_conta_mudar_dados(text,text,text)",
      "loja_conta_quitada_na_fatura(integer)",
      "loja_conta_tentar(text,text,text)",
      "loja_convenio_para_conferir(integer,text)",
      "loja_convenio_pessoa_ativa(integer,integer)",
      "loja_convenio_pessoa_do_resumo(integer,text,text,text)",
      "loja_fatura_online_confere(integer,integer,integer,integer,integer)",
      "loja_funcionario_da_conta(integer)",
      "loja_na_entrega_da_conta(integer,bytea)",
      // Migração 0147 (H130 a H137): a senha do dia do pedido do app, pelo resumo do link (o "Acompanhe"); só o número.
      "loja_senha_do_pedido(bytea)",
      "loja_sessao_da_conta(text)",
      "mesa_chamado_situacao(integer)",
      "mesa_chamados_em_aberto(integer)",
      "mesa_sem_entrar_em_aberto(integer,text)",
      "pedido_autor_e_do_totem(integer)",
      // As fotos do cardápio online (migração 0096): a visão loja_foto lê a do site, que usa esta função (só troca letras).
      "site_slug(text)",
      "situacao_de_venda(integer,text,integer,timestamp with time zone)",
      // Migração 0124: a conta do app no totem (acima); 0151: a confirmação no celular (acima).
      "totem_conta_autorizar(text,uuid,text)",
      "totem_conta_conectar(text,text,uuid)",
      "totem_conta_confirmacao_do_celular(text)",
      "totem_conta_do_celular(text)",
      "totem_conta_previa(text,text)",
      "totem_conta_sair_celular(text)",
      "turno_em(integer,timestamp with time zone)",
    ]);
    // Toda SECURITY DEFINER nova da 0077 e da 0079 com o search_path fixo terminando em pg_temp.
    const definidoras = (
      await sql<{ nome: string; config: string[] | null }>`
        SELECT p.proname AS nome, p.proconfig AS config FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prosecdef AND (p.proname LIKE 'loja\_%' OR p.proname IN ('caixa_recebimento_na_sessao', 'capacidade_por_quem_entrou'))`.execute(db)
    ).rows;
    expect(definidoras.length).toBeGreaterThanOrEqual(8);
    for (const f of definidoras) expect(f.config, f.nome).toContain("search_path=pg_catalog, public, pg_temp");
  });

  it("2ª rodada da 0083: não cria tabela temporária (nem pelo PUBLIC, que o PostgreSQL dá em todo banco novo)", async () => {
    // O banco de teste guarda as permissões do próprio banco de uma rodada para a outra (só o esquema é recriado): o TEMP
    // volta ao PUBLIC como num banco novo, e as permissões da loja são aplicadas de novo, como a implantação faz.
    const banco = (await sql<{ d: string }>`SELECT current_database() AS d`.execute(db)).rows[0]!.d;
    await sql.raw(`GRANT TEMPORARY ON DATABASE "${banco}" TO PUBLIC`).execute(db);
    await sql.raw(permissoesDaLoja()).execute(db);
    const pode = async (papel: string) =>
      (await sql<{ v: boolean }>`SELECT has_database_privilege(${papel}, current_database(), 'TEMP') AS v`.execute(db)).rows[0]!.v;
    expect(await pode("erp_loja")).toBe(false);
    expect(await pode("public")).toBe(false);
    await expect(sql`CREATE TEMP TABLE pedido_rodada (pedido_id int, estado text) ON COMMIT DROP`.execute(loja)).rejects.toThrow(/permission denied to create temporary tables/);
    await expect(sql`CREATE TEMPORARY TABLE intrusa (x int) ON COMMIT DROP`.execute(loja)).rejects.toThrow(/permission denied to create temporary tables/);
  });

  it("2ª rodada da 0083: toda função que a loja alcança tem o caminho de busca fixo (as temporárias por último)", async () => {
    // Os gatilhos das tabelas que a loja grava, os gatilhos adiados (rodam no fim da transação, fora da função que gravou) e
    // as funções que a loja executa. Uma função nova sem o caminho fixo aparece aqui.
    const alcancadas = (
      await sql<{ nome: string; config: string[] | null }>`
        WITH grava AS (
          SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
            -- Por coluna também (a outbox e os avisos desde a 0198; todas as de inserção desde a 0203, Segurança S3).
            AND (has_any_column_privilege('erp_loja', c.oid, 'INSERT') OR has_any_column_privilege('erp_loja', c.oid, 'UPDATE')
                 OR has_table_privilege('erp_loja', c.oid, 'DELETE'))
        ), funcoes AS (
          SELECT t.tgfoid AS oid FROM pg_trigger t WHERE NOT t.tgisinternal AND (t.tgrelid IN (SELECT oid FROM grava) OR t.tgdeferrable)
          UNION
          SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'public' AND has_function_privilege('erp_loja', p.oid, 'EXECUTE')
        )
        SELECT p.oid::regprocedure::text AS nome, p.proconfig AS config FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang
        WHERE p.oid IN (SELECT oid FROM funcoes) AND l.lanname IN ('sql', 'plpgsql') ORDER BY 1`.execute(db)
    ).rows;
    // As da 0083 e a prova do revisor (A4) estão na lista.
    for (const f of ["caixa_recebimento_na_sessao()", "pedido_fim_cancelado_pela_loja()", "pedido_fim_da_loja()", "hoje_na_loja()"])
      expect(alcancadas.map((x) => x.nome)).toContain(f);
    expect(alcancadas.filter((f) => !(f.config ?? []).includes("search_path=pg_catalog, public, pg_temp")).map((f) => f.nome)).toEqual([]);
  });
});
