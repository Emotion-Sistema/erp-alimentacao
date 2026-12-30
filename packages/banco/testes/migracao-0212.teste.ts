/**
 * Migração 0212 (a compra recebida vira conta a pagar; E30 PR 6, decisão 0079), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim. Ida e volta sem dados (a lista de origens vai e volta); as regras por SQL direto: o vencimento só
 * junto da entrada; a conta da compra nasce com a entrada (e a entrada só com a conta dela); uma conta por entrada; o acerto
 * só de um movimento que desfaz ou corrige aquela entrada, um por movimento; nada muda nem se apaga; quem grava o quê (o worker
 * grava a conta da compra, por coluna; a gestão só o vencimento da entrada); a volta recusada com dados. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0212");
const existe = async (nome: string) => (await q<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [nome]))[0]!.t !== null;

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

type Base = { unidade: number; pessoa: number; energia: number; entrada: (x: pg.Client) => Promise<string> };
async function base(): Promise<Base> {
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M212', 'M212') RETURNING id"))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M212') RETURNING id", [empresa]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m212.gerente', 'm212.gerente', 'x') RETURNING id"))[0]!.id;
  await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'gerente', $2)", [pessoa, unidade]);
  const energia = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'custo.comida'"))[0]!.id;
  let n = 0;
  const entrada = async (x: pg.Client) =>
    (await x.query<{ id: string }>("INSERT INTO estoque_movimento (tipo, autor_id, observacao) VALUES ('entrada', $1, $2) RETURNING id::text AS id", [pessoa, `Entrada M212 ${++n}`])).rows[0]!.id;
  return { unidade, pessoa, energia, entrada };
}
/** A conta da compra, como o worker grava: conta, versão, parcela e a ligação, numa transação. */
async function contaDaCompra(x: pg.Client, b: Base, entradaId: string, ligar = true): Promise<number> {
  await x.query("BEGIN");
  try {
    const conta = (await x.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ($1, 'compra', $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
    const v = (
      await x.query<{ id: string }>(
        "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Compra M212', '2026-12-01', 100, 1, $3, $4) RETURNING id",
        [conta, b.energia, `compra-entrada-${entradaId.padStart(14, "0")}`, b.pessoa],
      )
    ).rows[0]!.id;
    await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', 100)", [v]);
    if (ligar) await x.query("INSERT INTO fin_conta_pagar_compra (conta_id, movimento_id) VALUES ($1, $2)", [conta, entradaId]);
    await x.query("COMMIT");
    return conta;
  } catch (e) {
    await x.query("ROLLBACK");
    throw e;
  }
}

describe("migração 0212: a compra recebida vira conta a pagar", () => {
  it("ida e volta sem dados; a origem 'compra' vai e volta", { timeout: 120_000 }, async () => {
    expect(await existe("fin_conta_pagar_compra")).toBe(false);
    await ida();
    for (const t of ["fin_conta_pagar_compra", "fin_conta_pagar_compra_acerto", "estoque_entrada_vencimento", "fin_compra_inicio"]) expect(await existe(t), t).toBe(true);
    expect(await q("SELECT count(*)::int AS n FROM fin_compra_inicio")).toEqual([{ n: 1 }]);
    expect(await reverterUltima(URL, calado)).toBe("0212");
    expect(await existe("fin_conta_pagar_compra")).toBe(false);
    await expect(q("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (1, 'compra', 1)")).rejects.toThrow(/fin_conta_pagar_origem_check/);
    await ida();
  });

  it("regras por SQL direto e quem grava o quê", { timeout: 90_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    // O vencimento só junto da entrada, pela gestão.
    await comoPapel("erp_app", async (x) => {
      const fora = await b.entrada(x);
      await expect(x.query("INSERT INTO estoque_entrada_vencimento (movimento_id, vence_em, por) VALUES ($1, '2027-01-10', $2)", [fora, b.pessoa])).rejects.toThrow(/O vencimento e o custo informado entram junto da entrada/);
      await x.query("BEGIN");
      const junto = (await x.query<{ id: string }>("INSERT INTO estoque_movimento (tipo, autor_id) VALUES ('entrada', $1) RETURNING id::text AS id", [b.pessoa])).rows[0]!.id;
      await x.query("INSERT INTO estoque_entrada_vencimento (movimento_id, vence_em, por) VALUES ($1, '2027-01-10', $2)", [junto, b.pessoa]);
      await x.query("COMMIT");
      // A gestão não grava a conta da compra nem a ligação.
      await expect(contaDaCompra(x, b, junto)).rejects.toThrow(/permission denied/);
    });
    await comoPapel("erp_worker", async (x) => {
      const e1 = (await q<{ id: string }>("INSERT INTO estoque_movimento (tipo, autor_id) VALUES ('entrada', $1) RETURNING id::text AS id", [b.pessoa]))[0]!.id;
      const conta = await contaDaCompra(x, b, e1);
      // Uma conta por entrada.
      await expect(contaDaCompra(x, b, e1)).rejects.toThrow(/fin_conta_pagar_compra_movimento_id_key|chave/);
      // A conta da compra sem a entrada não nasce (gatilho adiado).
      const e2 = (await q<{ id: string }>("INSERT INTO estoque_movimento (tipo, autor_id) VALUES ('entrada', $1) RETURNING id::text AS id", [b.pessoa]))[0]!.id;
      await expect(contaDaCompra(x, b, e2, false)).rejects.toThrow(/A conta da compra nasce com a entrada dela/);
      // A ligação só junto da conta (outra transação: recusada).
      await expect(x.query("INSERT INTO fin_conta_pagar_compra (conta_id, movimento_id) VALUES ($1, $2)", [conta, e2])).rejects.toThrow(/A compra entra junto da conta/);
      // O acerto só de um movimento que desfaz ou corrige aquela entrada.
      const outro = (await q<{ id: string }>("INSERT INTO estoque_movimento (tipo, autor_id) VALUES ('perda', $1) RETURNING id::text AS id", [b.pessoa]))[0]!.id;
      await expect(x.query("INSERT INTO fin_conta_pagar_compra_acerto (conta_id, movimento_id, acao) VALUES ($1, $2, 'nada')", [conta, outro])).rejects.toThrow(/O acerto é de um movimento/);
      const estorno = (await q<{ id: string }>("INSERT INTO estoque_movimento (tipo, autor_id, estorno_de) VALUES ('estorno', $1, $2) RETURNING id::text AS id", [b.pessoa, e1]))[0]!.id;
      await x.query("INSERT INTO fin_conta_pagar_compra_acerto (conta_id, movimento_id, acao) VALUES ($1, $2, 'nada')", [conta, estorno]);
      await expect(x.query("INSERT INTO fin_conta_pagar_compra_acerto (conta_id, movimento_id, acao) VALUES ($1, $2, 'nada')", [conta, estorno])).rejects.toThrow(/fin_conta_pagar_compra_acerto_movimento_id_key/);
      // Avisada sem o aviso (e o contrário): recusado.
      await expect(x.query("INSERT INTO fin_conta_pagar_compra_acerto (conta_id, movimento_id, acao) VALUES ($1, $2, 'avisada')", [conta, estorno])).rejects.toThrow();
      // O worker não escolhe a hora nem o número.
      await expect(x.query("INSERT INTO fin_conta_pagar_compra (conta_id, movimento_id, em) VALUES ($1, $2, now())", [conta, e2])).rejects.toThrow(/permission denied/);
      // O worker só mexe na conta da compra (revisão do PR 768, L2): nem conta de outra origem, nem versão, parcela ou
      // cancelamento de uma conta lançada à mão.
      await expect(x.query("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ($1, 'manual', $2)", [b.unidade, b.pessoa])).rejects.toThrow(/O worker só grava a conta da compra/);
      const manual = await q<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, b.pessoa]).catch(() => null);
      expect(manual).toBeNull(); // a conta à mão nasce com a versão (gatilho adiado): monta numa transação, como a gestão
      await c.query("BEGIN");
      const contaManual = (await c.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
      const vm = (await c.query<{ id: string }>("INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Manual M212', '2026-12-01', 100, 1, 'm212-manual-chave-1', $3) RETURNING id", [contaManual, b.energia, b.pessoa])).rows[0]!.id;
      await c.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', 100)", [vm]);
      await c.query("COMMIT");
      await expect(x.query("INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) VALUES ($1, 2, $2, 'Mudada pelo worker', '2026-12-01', 100, 1, 'Teste', 'm212-manual-chave-2', $3)", [contaManual, b.energia, b.pessoa])).rejects.toThrow(/O worker só grava a conta da compra/);
      await expect(x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Pelo worker', $2)", [contaManual, b.pessoa])).rejects.toThrow(/O worker só grava a conta da compra/);
      // O worker não grava o vencimento da entrada nem o custo informado.
      await expect(x.query("INSERT INTO estoque_entrada_item_informado (movimento_id, item_id, valor_centavos, linhas, linhas_sem_custo) VALUES ($1, 1, 0, 1, 1)", [e2])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO estoque_entrada_vencimento (movimento_id, vence_em, por) VALUES ($1, '2027-01-10', $2)", [e2, b.pessoa])).rejects.toThrow(/permission denied/);
    });
    await expect(q("UPDATE fin_conta_pagar_compra SET em = em")).rejects.toThrow(/não pode ser alterado nem apagado/);
    await expect(q("DELETE FROM fin_conta_pagar_compra_acerto")).rejects.toThrow(/não pode ser alterado nem apagado/);
    await expect(q("DELETE FROM fin_compra_inicio")).rejects.toThrow(/não pode ser alterado nem apagado/);
    // O custo informado só junto da entrada (gravado pela gestão).
    const item = (await q<{ id: number }>("SELECT id FROM estoque_item ORDER BY id LIMIT 1"))[0];
    if (item) {
      const fora = (await q<{ id: string }>("INSERT INTO estoque_movimento (tipo, autor_id) VALUES ('entrada', $1) RETURNING id::text AS id", [b.pessoa]))[0]!.id;
      await expect(q("INSERT INTO estoque_entrada_item_informado (movimento_id, item_id, valor_centavos, linhas, linhas_sem_custo) VALUES ($1, $2, 0, 1, 1)", [fora, item.id])).rejects.toThrow(/entram junto da entrada/);
    }
  });

  it("com conta de compra, a volta é recusada; sem, volta", { timeout: 120_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0212 não volta/);
    expect(await existe("fin_conta_pagar_compra")).toBe(true);
    await recomecar();
    expect(await reverterUltima(URL, calado)).toBe("0212");
    await ida();
  });
});
