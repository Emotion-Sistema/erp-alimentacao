/**
 * O papel restrito da loja pública (`erp_loja`, E27 parte 3, decisão 0059; pendência da 0051), com as MESMAS permissões
 * que a implantação aplica (permissoesDaLoja). O que a loja faz de verdade está nos testes da loja (apps/loja/testes e
 * loja-convenio.teste.ts, que já rodam neste papel); aqui, o que ela NÃO pode: ler nem mexer no que não é dela, apagar ou
 * truncar histórico, mudar preço ou regra, executar as funções do sistema (SECURITY DEFINER) e ler o segundo fator.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { FUNCOES_DA_LOJA, TABELAS_DA_LOJA } from "../../banco/src/papeis-regras";
import {
  abrirCaixa,
  abrirPedido,
  CARGOS,
  CARGOS_COM_DESCONTO_PELA_LOJA,
  criarTerminal,
  criarUsuario,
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
    const nomes = [...new Set([...t.ler, ...t.inserir, ...t.mudar, ...t.soInserir, ...t.apagar, ...Object.keys(t.colunas)])];
    const existem = (await sql<{ nome: string }>`SELECT c.relname AS nome FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'v') AND c.relname = ANY(${nomes}::text[])`.execute(db)).rows.map((x) => x.nome);
    expect(nomes.filter((x) => !existem.includes(x))).toEqual([]);
    for (const f of FUNCOES_DA_LOJA) expect((await sql<{ ok: boolean }>`SELECT to_regprocedure(${f}) IS NOT NULL AS ok`.execute(db)).rows[0]!.ok, f).toBe(true);
    // Apagar só nas tabelas da exclusão a pedido e nos contadores (como o erp_app, decisão 0053).
    expect([...t.apagar].sort()).toEqual(
      ["cliente_codigo", "cliente_convenio_decisao", "cliente_convenio_fim", "cliente_convenio_pedido", "cliente_dados", "cliente_funcionario", "cliente_funcionario_fim", "limite_publico", "limite_tentativa"].sort(),
    );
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
    // As funções estreitas devolvem só o necessário: um login que não existe não devolve nada; sócio (segundo fator)
    // nunca devolve o resumo da senha.
    expect((await sql`SELECT * FROM loja_funcionario_para_ligar('nao.existe.ninguem')`.execute(loja)).rows).toEqual([]);
    const socio = (await sql<{ senha_hash: string | null; elegivel: boolean }>`SELECT senha_hash, elegivel FROM loja_funcionario_para_ligar('gerente.geral')`.execute(loja)).rows[0]!;
    expect(socio).toEqual({ senha_hash: null, elegivel: false });
    const atendente = (await sql<{ senha_hash: string | null; elegivel: boolean }>`SELECT senha_hash, elegivel FROM loja_funcionario_para_ligar('atendente')`.execute(loja)).rows[0]!;
    expect(atendente.elegivel).toBe(true);
    expect(atendente.senha_hash).toMatch(/^\$argon2id\$/);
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
    await criarUsuario(db, gerente, { nome: `Caixa papel ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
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

  it("segunda revisão: o resumo da senha só de quem pode ligar o desconto pela loja; o banco e o código dizem o mesmo, cargo por cargo", async () => {
    // Fora os sócios, o administrador, o gerente e quem vê o financeiro (H15).
    expect([...CARGOS_COM_DESCONTO_PELA_LOJA].sort()).toEqual(["atendente", "auxiliar_cozinha", "caixa", "cozinheira", "motoboy", "supervisor"]);
    for (const cargo of CARGOS) {
      const login = `papel.${cargo.replace("_", ".")}.${s}`;
      const id = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = ${login}`.execute(db)).rows[0]?.id;
      if (!id) {
        const hash = (await sql<{ h: string }>`SELECT senha_hash AS h FROM usuario WHERE login = 'atendente'`.execute(db)).rows[0]!.h;
        const u = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash, ativo) VALUES (${`Papel ${cargo} ${s}`}, ${login}, ${hash}, true) RETURNING id`.execute(db)).rows[0]!.id;
        await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${u}, ${cargo}, (SELECT id FROM unidade ORDER BY id LIMIT 1))`.execute(db);
      }
      const r = (await sql<{ elegivel: boolean; senha_hash: string | null }>`SELECT elegivel, senha_hash FROM loja_funcionario_para_ligar(${login})`.execute(loja)).rows[0]!;
      const pode = CARGOS_COM_DESCONTO_PELA_LOJA.includes(cargo);
      expect(r.elegivel, cargo).toBe(pode);
      expect(r.senha_hash !== null, cargo).toBe(pode);
    }
  });

  it("não executa as funções do sistema (SECURITY DEFINER) nem as do site; só as da lista", async () => {
    await expect(sql`SELECT loja_estorno_confirmar(1, 'X1', 1, 1, 'worker', 1)`.execute(loja)).rejects.toThrow(negado);
    const executa = (
      await sql<{ nome: string; definidor: boolean }>`
        SELECT p.oid::regprocedure::text AS nome, p.prosecdef AS definidor FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND has_function_privilege('erp_loja', p.oid, 'EXECUTE') ORDER BY 1`.execute(db)
    ).rows;
    // SECURITY DEFINER: só as estreitas (revisão da 0059), com o search_path fixo terminando em pg_temp.
    expect(executa.filter((f) => f.definidor).map((f) => f.nome).sort()).toEqual([
      "loja_autor_tecnico()",
      "loja_convenio_para_conferir(integer,text)",
      "loja_convenio_pessoa_ativa(integer,integer)",
      "loja_convenio_pessoa_do_resumo(integer,text,text,text)",
      "loja_fatura_online_confere(integer,integer,integer,integer,integer)",
      "loja_funcionario_para_ligar(text)",
    ]);
    expect(executa.map((f) => f.nome).sort()).toEqual([
      "fim_do_aviso(integer,timestamp with time zone)",
      "hoje_na_loja()",
      "loja_autor_tecnico()",
      "loja_convenio_para_conferir(integer,text)",
      "loja_convenio_pessoa_ativa(integer,integer)",
      "loja_convenio_pessoa_do_resumo(integer,text,text,text)",
      "loja_fatura_online_confere(integer,integer,integer,integer,integer)",
      "loja_funcionario_para_ligar(text)",
      "situacao_de_venda(integer,text,integer,timestamp with time zone)",
      "turno_em(integer,timestamp with time zone)",
    ]);
    // Toda SECURITY DEFINER nova da 0077 com o search_path fixo terminando em pg_temp.
    const definidoras = (
      await sql<{ nome: string; config: string[] | null }>`
        SELECT p.proname AS nome, p.proconfig AS config FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.prosecdef AND (p.proname LIKE 'loja\_%' OR p.proname IN ('caixa_recebimento_na_sessao'))`.execute(db)
    ).rows;
    expect(definidoras.length).toBeGreaterThanOrEqual(8);
    for (const f of definidoras) expect(f.config, f.nome).toContain("search_path=pg_catalog, public, pg_temp");
  });
});
