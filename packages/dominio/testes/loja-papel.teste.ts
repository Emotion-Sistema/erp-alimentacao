/**
 * O papel restrito da loja pública (`erp_loja`, E27 parte 3, decisão 0059; pendência da 0051), com as MESMAS permissões
 * que a implantação aplica (permissoesDaLoja). O que a loja faz de verdade está nos testes da loja (apps/loja/testes e
 * loja-convenio.teste.ts, que já rodam neste papel); aqui, o que ela NÃO pode: ler nem mexer no que não é dela, apagar ou
 * truncar histórico, mudar preço ou regra, executar as funções do sistema (SECURITY DEFINER) e ler o segundo fator.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { FUNCOES_DA_LOJA, TABELAS_DA_LOJA } from "../../banco/src/papeis-regras";
import { bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let loja: Banco;
const negado = /permission denied|permissão negada/;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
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
    // O que ela lê: o nome e o login, para montar o autor técnico (decisão 0057).
    await expect(sql`SELECT id, nome, login FROM usuario WHERE login = 'sistema.loja_online'`.execute(loja)).resolves.toBeDefined();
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
    const pedido = (await sql<{ id: number }>`
      SELECT p.id FROM pedido p WHERE NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id)
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) ORDER BY p.id LIMIT 1`.execute(db)).rows[0];
    expect(pedido).toBeDefined();
    const sistema = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    const gerente = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'gerente'`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedido!.id}, 'cancelado', ${sistema})`.execute(loja)).rejects.toThrow(/só encerra pedido da loja online/);
    // Nem com outra pessoa como autor: o papel da loja é que não pode.
    await expect(sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedido!.id}, 'cancelado', ${gerente})`.execute(loja)).rejects.toThrow(/só encerra pedido da loja online/);
    // O autor técnico da loja também não, por qualquer caminho (o aplicativo).
    await expect(sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedido!.id}, 'cancelado', ${sistema})`.execute(db)).rejects.toThrow(/só encerra pedido da loja online/);
    expect((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${pedido!.id}`.execute(db)).rows).toEqual([]);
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

  it("não executa as funções do sistema (SECURITY DEFINER) nem as do site; só as da lista", async () => {
    await expect(sql`SELECT loja_estorno_confirmar(1, 'X1', 1, 1, 'worker', 1)`.execute(loja)).rejects.toThrow(negado);
    const executa = (
      await sql<{ nome: string; definidor: boolean }>`
        SELECT p.oid::regprocedure::text AS nome, p.prosecdef AS definidor FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND has_function_privilege('erp_loja', p.oid, 'EXECUTE') ORDER BY 1`.execute(db)
    ).rows;
    // SECURITY DEFINER: só as quatro estreitas (revisão da 0059), com o search_path fixo terminando em pg_temp.
    expect(executa.filter((f) => f.definidor).map((f) => f.nome).sort()).toEqual([
      "loja_convenio_para_conferir(integer,text)",
      "loja_convenio_pessoa_ativa(integer,integer)",
      "loja_convenio_pessoa_do_resumo(integer,text,text,text)",
      "loja_funcionario_para_ligar(text)",
    ]);
    expect(executa.map((f) => f.nome).sort()).toEqual([
      "fim_do_aviso(integer,timestamp with time zone)",
      "hoje_na_loja()",
      "loja_convenio_para_conferir(integer,text)",
      "loja_convenio_pessoa_ativa(integer,integer)",
      "loja_convenio_pessoa_do_resumo(integer,text,text,text)",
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
