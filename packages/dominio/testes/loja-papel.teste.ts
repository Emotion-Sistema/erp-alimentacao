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
    // O que ela lê: o nome e o login, para montar o autor técnico e ligar o funcionário pela senha (decisão 0053).
    await expect(sql`SELECT id, nome, login FROM usuario WHERE login = 'sistema.loja_online'`.execute(loja)).resolves.toBeDefined();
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
    expect(executa.filter((f) => f.definidor)).toEqual([]);
    expect(executa.map((f) => f.nome).sort()).toEqual(["fim_do_aviso(integer,timestamp with time zone)", "hoje_na_loja()", "situacao_de_venda(integer,text,integer,timestamp with time zone)", "turno_em(integer,timestamp with time zone)"]);
  });
});
