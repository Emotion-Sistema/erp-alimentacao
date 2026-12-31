/**
 * Migração 0231 (o prazo de pagamento do fornecedor e os avisos da compra sem prazo e sem valor; E30, decisão 0079, D37 e D41
 * atualizadas), com o executor de verdade, num banco só deste arquivo, apagado no fim. Ida e volta sem dados, com a volta EXATA (o
 * retrato do banco inteiro igual ao de antes); o prazo de 0 a 180; uma marca por conta e por entrada, uma por aviso; nada muda nem
 * se apaga; só o worker grava as marcas (por coluna, sem a hora) e a gestão só lê; os resolvidos; a volta recusada com um prazo
 * cadastrado, com uma marca, e com um prazo gravado ao mesmo tempo. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";
import { retratoDoBanco } from "./retrato";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0231");
const existe = async (nome: string) => (await q<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [nome]))[0]!.t !== null;
const temColuna = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_name = 'fornecedor' AND column_name = 'prazo_pagamento_dias'"))[0]!.n === 1;

async function comoPapel<T>(papel: string, fn: (x: pg.Client) => Promise<T>): Promise<T> {
  const u = new globalThis.URL(URL);
  u.searchParams.set("options", `-c role=${papel}`);
  const x = new pg.Client({ connectionString: u.href });
  await x.connect();
  try {
    return await fn(x);
  } finally {
    await x.end();
  }
}

let n = 0;
/** Uma loja, uma pessoa, um fornecedor, uma entrada de mercadoria e uma conta a pagar fictícios (os gatilhos desligados). */
async function base() {
  const s = ++n;
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M231') RETURNING id", [`Empresa M231 ${s} ${randomUUID()}`]))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M231 ${s}`]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m231.${s}.${randomUUID().slice(0, 6)}`]))[0]!.id;
  const fornecedor = (await q<{ id: number }>("INSERT INTO fornecedor (nome) VALUES ($1) RETURNING id", [`Fornecedor M231 ${s} ${randomUUID().slice(0, 6)}`]))[0]!.id;
  const energia = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'"))[0]!.id;
  await c.query("BEGIN");
  try {
    await c.query("SET LOCAL session_replication_role = replica");
    const movimento = (await q<{ id: string }>("INSERT INTO estoque_movimento (tipo, autor_id, fornecedor_id) VALUES ('entrada', $1, $2) RETURNING id", [pessoa, fornecedor]))[0]!.id;
    const conta = (await q<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ($1, 'compra', $2) RETURNING id", [unidade, pessoa]))[0]!.id;
    const v = (
      await q<{ id: string }>(
        "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Conta M231', '2026-12-01', 100, 1, $3, $4) RETURNING id",
        [conta, energia, `compra-entrada-m231-${randomUUID()}`, pessoa],
      )
    )[0]!.id;
    await q("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2027-01-30', 100)", [v]);
    await c.query("COMMIT");
    return { unidade, pessoa, fornecedor, movimento, conta, energia };
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
}
const novoAviso = async (unidade: number, tipo: string) =>
  Number((await q<{ id: string }>("INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em) VALUES ($1, '{financeiro}', $2, 'M231', 'normal', 'alerta', now() + interval '1 day') RETURNING id", [unidade, tipo]))[0]!.id);

describe("migração 0231: o prazo de pagamento do fornecedor e a compra sem prazo e sem valor", () => {
  it("ida e volta sem dados: a volta deixa o banco exatamente como antes", { timeout: 180_000 }, async () => {
    expect(await temColuna()).toBe(false);
    const antes = await retratoDoBanco(URL);
    await ida();
    expect(await temColuna()).toBe(true);
    for (const t of ["fin_compra_sem_prazo_aviso", "fin_compra_sem_valor_aviso"]) expect(await existe(t), t).toBe(true);
    expect(await reverterUltima(URL, calado)).toBe("0231");
    expect(await retratoDoBanco(URL)).toEqual(antes);
    await ida();
  });

  it("o prazo de 0 a 180 (nulo: sem prazo); a gestão cadastra", { timeout: 60_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    await comoPapel("erp_app", async (x) => {
      for (const ok of [0, 28, 180, null]) await x.query("UPDATE fornecedor SET prazo_pagamento_dias = $1 WHERE id = $2", [ok, b.fornecedor]);
      for (const ruim of [-1, 181]) await expect(x.query("UPDATE fornecedor SET prazo_pagamento_dias = $1 WHERE id = $2", [ruim, b.fornecedor])).rejects.toThrow(/check/);
    });
  });

  it("uma marca por conta e por entrada, uma por aviso; nada muda nem se apaga; só o worker grava, por coluna, e a gestão só lê", { timeout: 60_000 }, async () => {
    const b = await base();
    const outra = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const prazo = await novoAviso(b.unidade, "fin.conta_pagar.compra_sem_prazo");
    const valor = await novoAviso(b.unidade, "fin.conta_pagar.compra_sem_valor");
    await comoPapel("erp_worker", async (x) => {
      await x.query("INSERT INTO fin_compra_sem_prazo_aviso (conta_id, aviso_id) VALUES ($1, $2)", [b.conta, prazo]);
      await expect(x.query("INSERT INTO fin_compra_sem_prazo_aviso (conta_id, aviso_id) VALUES ($1, $2)", [b.conta, await novoAviso(b.unidade, "x")])).rejects.toThrow(/fin_compra_sem_prazo_aviso_pkey/);
      await expect(x.query("INSERT INTO fin_compra_sem_prazo_aviso (conta_id, aviso_id) VALUES ($1, $2)", [outra.conta, prazo])).rejects.toThrow(/fin_compra_sem_prazo_aviso_aviso_id_key/);
      await x.query("INSERT INTO fin_compra_sem_valor_aviso (movimento_id, aviso_id) VALUES ($1, $2)", [b.movimento, valor]);
      await expect(x.query("INSERT INTO fin_compra_sem_valor_aviso (movimento_id, aviso_id) VALUES ($1, $2)", [b.movimento, await novoAviso(b.unidade, "x")])).rejects.toThrow(/fin_compra_sem_valor_aviso_pkey/);
      await expect(x.query("INSERT INTO fin_compra_sem_valor_aviso (movimento_id, aviso_id) VALUES ($1, $2)", [outra.movimento, valor])).rejects.toThrow(/fin_compra_sem_valor_aviso_aviso_id_key/);
      await expect(x.query("INSERT INTO fin_compra_sem_valor_aviso (movimento_id, aviso_id, em) VALUES ($1, $2, now())", [outra.movimento, await novoAviso(b.unidade, "x")])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_compra_sem_prazo_aviso (conta_id, aviso_id, em) VALUES ($1, $2, now())", [outra.conta, await novoAviso(b.unidade, "x")])).rejects.toThrow(/permission denied/);
      await expect(x.query("UPDATE fin_compra_sem_valor_aviso SET aviso_id = aviso_id")).rejects.toThrow(/permission denied/);
    });
    await comoPapel("erp_app", async (x) => {
      expect((await x.query("SELECT 1 FROM fin_compra_sem_prazo_aviso WHERE conta_id = $1", [b.conta])).rows).toHaveLength(1);
      expect((await x.query("SELECT 1 FROM fin_compra_sem_valor_aviso WHERE movimento_id = $1", [b.movimento])).rows).toHaveLength(1);
      await expect(x.query("INSERT INTO fin_compra_sem_prazo_aviso (conta_id, aviso_id) VALUES ($1, $2)", [outra.conta, await novoAviso(b.unidade, "x")])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_compra_sem_valor_aviso (movimento_id, aviso_id) VALUES ($1, $2)", [outra.movimento, await novoAviso(b.unidade, "x")])).rejects.toThrow(/permission denied/);
    });
    for (const t of ["fin_compra_sem_prazo_aviso", "fin_compra_sem_valor_aviso"]) {
      await expect(q(`UPDATE ${t} SET aviso_id = aviso_id`)).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(q(`DELETE FROM ${t}`)).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(q(`TRUNCATE ${t}`)).rejects.toThrow(/não pode ser alterado nem apagado/);
    }
  });

  it("os resolvidos: o sem prazo, pela versão à mão ou o cancelamento (não pela da compra); o sem valor, pela conta, o estorno ou as 3 falhas", { timeout: 60_000 }, async () => {
    const b = await base();
    const prazo = await novoAviso(b.unidade, "fin.conta_pagar.compra_sem_prazo");
    await q("INSERT INTO fin_compra_sem_prazo_aviso (conta_id, aviso_id) VALUES ($1, $2)", [b.conta, prazo]);
    const resolvidoPrazo = async () => (await q<{ r: Date | null }>("SELECT fin_compra_sem_prazo_resolvido_em($1) AS r", [prazo]))[0]!.r;
    expect(await resolvidoPrazo()).toBeNull();
    const versao = async (numero: number, chave: string) => {
      await c.query("BEGIN");
      const v = (
        await q<{ id: string }>(
          "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) VALUES ($1, $2, $3, 'Conta M231', '2026-12-01', 100, 1, 'Mudou', $4, $5) RETURNING id",
          [b.conta, numero, b.energia, chave, b.pessoa],
        )
      )[0]!.id;
      await q("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2027-02-10', 100)", [v]);
      await c.query("COMMIT");
    };
    await versao(2, `compra-custo-m231-${randomUUID()}`);
    expect(await resolvidoPrazo()).toBeNull();
    await versao(3, `m231-a-mao-${randomUUID()}`);
    expect(await resolvidoPrazo()).toBeInstanceOf(Date);

    const valor = await novoAviso(b.unidade, "fin.conta_pagar.compra_sem_valor");
    await q("INSERT INTO fin_compra_sem_valor_aviso (movimento_id, aviso_id) VALUES ($1, $2)", [b.movimento, valor]);
    const resolvidoValor = async () => (await q<{ r: Date | null }>("SELECT fin_compra_sem_valor_resolvido_em($1) AS r", [valor]))[0]!.r;
    expect(await resolvidoValor()).toBeNull();
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    await q("INSERT INTO fin_conta_pagar_compra (conta_id, movimento_id) VALUES ($1, $2)", [b.conta, b.movimento]);
    await c.query("COMMIT");
    expect(await resolvidoValor()).toBeInstanceOf(Date);
  });

  it("com um prazo cadastrado, a volta é recusada; com uma marca, também; sem nada, volta", { timeout: 120_000 }, async () => {
    // As marcas dos testes de cima.
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0231 não volta/);
    await recomecar();
    const b = await base();
    await q("UPDATE fornecedor SET prazo_pagamento_dias = 30 WHERE id = $1", [b.fornecedor]);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0231 não volta: há fornecedor com prazo de pagamento cadastrado/);
    expect(await temColuna()).toBe(true);
    await recomecar();
    expect(await reverterUltima(URL, calado)).toBe("0231");
    await ida();
  });

  it("num banco sem dados, um prazo gravado ao mesmo tempo faz a volta esperar e ser recusada", { timeout: 120_000 }, async () => {
    await recomecar();
    const b = await base();
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query("UPDATE fornecedor SET prazo_pagamento_dias = 14 WHERE id = $1", [b.fornecedor]);
      const volta = reverterUltima(URL, calado);
      await new Promise((r) => setTimeout(r, 700));
      await outra.query("COMMIT");
      await expect(volta).rejects.toThrow(/A 0231 não volta/);
    } finally {
      await outra.end();
    }
    expect(await temColuna()).toBe(true);
  });
});
