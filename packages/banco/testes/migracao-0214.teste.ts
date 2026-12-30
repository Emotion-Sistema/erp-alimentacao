/**
 * Migração 0214 (despesas fixas e rateio; E30 PR 7, decisão 0079), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim. Ida e volta sem dados (a lista de origens vai e volta); a lista de quem lança é a do aplicativo; as regras por
 * SQL direto: quem grava o modelo, o rateio que soma 100% (e só junto da versão), o "repetir" que começa no mês de hoje ou
 * depois, a aprovação (nunca de quem lançou), a conta do mês ligada ao modelo (igual ao modelo; a do "repetir" igual também no
 * valor e no vencimento), uma por mês; o worker só grava a aprovação herdada; nada muda nem se apaga; a volta recusada com
 * dados. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { CARGOS, pode } from "../../dominio/src/permissoes";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida } = bancoDaMigracao("0214");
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

let n = 0;
type Base = { unidade: number; pessoas: Record<string, number>; categoria: number; mes: string };
async function base(): Promise<Base> {
  const s = ++n;
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M214') RETURNING id", [`Empresa M214 ${s}`]))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M214 ${s}`]))[0]!.id;
  const pessoas: Record<string, number> = {};
  for (const cargo of CARGOS) {
    const id = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m214.${s}.${cargo}`]))[0]!.id;
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [id, cargo, unidade]);
    pessoas[cargo] = id;
  }
  const categoria = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE tipo = 'despesa' AND pai_id IS NOT NULL AND ativa ORDER BY id LIMIT 1"))[0]!.id;
  const mes = (await q<{ m: string }>("SELECT to_char(fin_mes_da_loja($1), 'YYYY-MM-DD') AS m", [unidade]))[0]!.m;
  return { unidade, pessoas, categoria, mes };
}

/** O modelo com a primeira versão e o rateio, numa transação. Devolve o modelo e a versão. */
async function modelo(
  x: pg.Client,
  b: Base,
  o: { por?: number; rateio?: [string, number][]; repetir?: boolean; desde?: string | null; valor?: number; descricao?: string } = {},
): Promise<{ id: number; versao: string }> {
  const por = o.por ?? b.pessoas.administrador!;
  await x.query("BEGIN");
  try {
    const id = (await x.query<{ id: number }>("INSERT INTO fin_despesa_fixa (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, por])).rows[0]!.id;
    const versao = (
      await x.query<{ id: string }>(
        `INSERT INTO fin_despesa_fixa_versao (despesa_id, versao, categoria_id, descricao, valor_centavos, dia_vencimento, repetir, desde, chave, por)
         VALUES ($1, 1, $2, $3, $4, 31, $5, $6, $7, $8) RETURNING id::text AS id`,
        [id, b.categoria, o.descricao ?? "Aluguel M214", o.valor ?? 300_000, o.repetir ?? true, o.repetir === false ? null : o.desde !== undefined ? o.desde : b.mes, `m214-modelo-${id}-${++n}-chave`, por],
      )
    ).rows[0]!.id;
    for (const [frente, centesimos] of o.rateio ?? []) await x.query("INSERT INTO fin_despesa_fixa_rateio (versao_id, frente, centesimos) VALUES ($1, $2, $3)", [versao, frente, centesimos]);
    await x.query("COMMIT");
    return { id, versao };
  } catch (e) {
    await x.query("ROLLBACK");
    throw e;
  }
}

/** A conta do mês, como a gestão (à mão) ou o worker (o "repetir") grava. */
async function contaDoMes(
  x: pg.Client,
  b: Base,
  m: { id: number; versao: string },
  o: { automatica: boolean; valor?: number; vencimento?: string; descricao?: string; ligar?: boolean; aprovacao?: string | null; por?: number; mes?: string },
): Promise<number> {
  const por = o.por ?? b.pessoas.administrador!;
  await x.query("BEGIN");
  try {
    const conta = (await x.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ($1, 'despesa_fixa', $2) RETURNING id", [b.unidade, por])).rows[0]!.id;
    const valor = o.valor ?? 300_000;
    const mes = o.mes ?? b.mes;
    const v = (
      await x.query<{ id: string }>(
        "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, $3, $4, $5, 1, $6, $7) RETURNING id",
        [conta, b.categoria, o.descricao ?? "Aluguel M214", mes, valor, `m214-conta-${conta}-${++n}-chave`, por],
      )
    ).rows[0]!.id;
    const venc = o.vencimento ?? (await x.query<{ d: string }>("SELECT to_char(fin_vencimento_no_mes($1::date, 31::smallint), 'YYYY-MM-DD') AS d", [mes])).rows[0]!.d;
    await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, $2, $3)", [v, venc, valor]);
    if (o.ligar !== false)
      await x.query("INSERT INTO fin_conta_pagar_despesa_fixa (conta_id, despesa_id, mes, despesa_versao_id, automatica, despesa_aprovacao_id) VALUES ($1, $2, $3, $4, $5, $6)", [
        conta,
        m.id,
        mes,
        m.versao,
        o.automatica,
        o.aprovacao ?? null,
      ]);
    await x.query("COMMIT");
    return conta;
  } catch (e) {
    await x.query("ROLLBACK");
    throw e;
  }
}

describe("migração 0214: despesas fixas e rateio", () => {
  it("ida e volta sem dados; a origem 'despesa_fixa' vai e volta", { timeout: 120_000 }, async () => {
    expect(await existe("fin_despesa_fixa")).toBe(false);
    await ida();
    for (const t of ["fin_despesa_fixa", "fin_despesa_fixa_versao", "fin_despesa_fixa_rateio", "fin_despesa_fixa_aprovacao", "fin_conta_pagar_despesa_fixa", "fin_despesa_fixa_falha"])
      expect(await existe(t), t).toBe(true);
    expect(await reverterUltima(URL, calado)).toBe("0214");
    expect(await existe("fin_despesa_fixa")).toBe(false);
    await expect(q("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (1, 'despesa_fixa', 1)")).rejects.toThrow(/fin_conta_pagar_origem_check/);
    await ida();
  });

  it("a lista de quem lança no banco é a do aplicativo (financeiro.despesas_fixas); o vencimento no mês curto é o último dia", { timeout: 60_000 }, async () => {
    const b = await base();
    const noBanco = [];
    for (const cargo of CARGOS) if ((await q<{ ok: boolean }>("SELECT fin_pode_lancar_despesa_fixa($1, $2) AS ok", [b.pessoas[cargo], b.unidade]))[0]!.ok) noBanco.push(cargo);
    expect(noBanco).toEqual(CARGOS.filter((cargo) => pode(cargo, "financeiro.despesas_fixas")));
    expect(new Set(noBanco)).toEqual(new Set(["dono", "administrador", "gerente_geral", "programador"]));
    expect(await q("SELECT fin_vencimento_no_mes('2027-02-01', 31::smallint)::text AS d, fin_vencimento_no_mes('2028-02-01', 30::smallint)::text AS b, fin_vencimento_no_mes('2027-04-01', 5::smallint)::text AS c")).toEqual([
      { d: "2027-02-28", b: "2028-02-29", c: "2027-04-05" },
    ]);
  });

  it("regras do modelo por SQL direto: quem grava, o rateio de 100%, o começo do repetir, a aprovação; nada muda nem se apaga", { timeout: 90_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    await comoPapel("erp_app", async (x) => {
      await expect(modelo(x, b, { por: b.pessoas.financeiro })).rejects.toThrow(/Só os sócios e o administrador/);
      await expect(modelo(x, b, { por: b.pessoas.gerente })).rejects.toThrow(/Só os sócios e o administrador/);
      await expect(modelo(x, b, { rateio: [["cozinha", 6000], ["delivery", 3000]] })).rejects.toThrow(/soma 100%/);
      await expect(modelo(x, b, { rateio: [["cozinha", 10001]] })).rejects.toThrow(/fin_despesa_fixa_rateio_centesimos_check/);
      await expect(modelo(x, b, { desde: "2020-01-01" })).rejects.toThrow(/começa neste mês ou depois/);
      await expect(modelo(x, b, { repetir: true, desde: null })).rejects.toThrow(/fin_despesa_fixa_versao_desde/);
      // Sem versão, o modelo não fica.
      await x.query("BEGIN");
      await x.query("INSERT INTO fin_despesa_fixa (unidade_id, criado_por) VALUES ($1, $2)", [b.unidade, b.pessoas.administrador]);
      await expect(x.query("COMMIT")).rejects.toThrow(/nasce com a primeira versão/);
      const m = await modelo(x, b, { rateio: [["cozinha", 3334], ["cafeteria", 3333], ["delivery", 3333]] });
      // O rateio só junto da versão.
      await expect(x.query("INSERT INTO fin_despesa_fixa_rateio (versao_id, frente, centesimos) VALUES ($1, 'cozinha', 1)", [m.versao])).rejects.toThrow(/O rateio entra junto da versão/);
      // Aprovar: quem lançou não; o financeiro não; o sócio sim (uma vez por versão).
      await expect(x.query("INSERT INTO fin_despesa_fixa_aprovacao (despesa_id, versao, por) VALUES ($1, 1, $2)", [m.id, b.pessoas.administrador])).rejects.toThrow(/Só os sócios aprovam/);
      await expect(x.query("INSERT INTO fin_despesa_fixa_aprovacao (despesa_id, versao, por) VALUES ($1, 1, $2)", [m.id, b.pessoas.financeiro])).rejects.toThrow(/Só os sócios aprovam/);
      const doDono = await modelo(x, b, { por: b.pessoas.dono });
      await expect(x.query("INSERT INTO fin_despesa_fixa_aprovacao (despesa_id, versao, por) VALUES ($1, 1, $2)", [doDono.id, b.pessoas.dono])).rejects.toThrow(/Quem lançou ou mudou a despesa fixa não a aprova/);
      await x.query("INSERT INTO fin_despesa_fixa_aprovacao (despesa_id, versao, por) VALUES ($1, 1, $2)", [m.id, b.pessoas.gerente_geral]);
      await expect(x.query("INSERT INTO fin_despesa_fixa_aprovacao (despesa_id, versao, por) VALUES ($1, 2, $2)", [m.id, b.pessoas.dono])).rejects.toThrow(/aprove a versão que vale agora/);
      // Nada muda nem se apaga.
      for (const [t, w] of [["fin_despesa_fixa", `id = ${m.id}`], ["fin_despesa_fixa_versao", `id = ${m.versao}`], ["fin_despesa_fixa_rateio", `versao_id = ${m.versao}`], ["fin_despesa_fixa_aprovacao", `despesa_id = ${m.id}`]] as const) {
        await expect(x.query(`DELETE FROM ${t} WHERE ${w}`), t).rejects.toThrow();
      }
      await expect(x.query("UPDATE fin_despesa_fixa_versao SET valor_centavos = 1 WHERE id = $1", [m.versao])).rejects.toThrow();
    });
  });

  it("a conta do mês: ligada ao modelo e igual a ele; a do repetir igual também no valor e no vencimento; uma por mês; o worker só grava a aprovação herdada", { timeout: 90_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const m = await comoPapel("erp_app", async (x) => {
      const m = await modelo(x, b, { rateio: [["cozinha", 10000]] });
      // Sem a ligação, a conta "despesa_fixa" não fica; com outra descrição, também não.
      await expect(contaDoMes(x, b, m, { automatica: false, ligar: false })).rejects.toThrow(/nasce ligada ao modelo e ao mês/);
      await expect(contaDoMes(x, b, m, { automatica: false, descricao: "Outra coisa" })).rejects.toThrow(/a categoria, o fornecedor e a descrição da despesa fixa/);
      // À mão: com o valor do mês (outro valor vale).
      const manual = await contaDoMes(x, b, m, { automatica: false, valor: 280_000 });
      expect(manual).toBeGreaterThan(0);
      // Uma por mês.
      await expect(contaDoMes(x, b, m, { automatica: false })).rejects.toThrow(/fin_conta_pagar_despesa_fixa_mes/);
      // A ligação nada muda nem se apaga.
      await expect(x.query("DELETE FROM fin_conta_pagar_despesa_fixa WHERE conta_id = $1", [manual])).rejects.toThrow();
      return m;
    });
    const outro = await comoPapel("erp_app", (x) => modelo(x, b, { descricao: "Internet M214", valor: 15_000 }));
    const aprovacao = (await q<{ id: string }>("INSERT INTO fin_despesa_fixa_aprovacao (despesa_id, versao, por) VALUES ($1, 1, $2) RETURNING id::text AS id", [outro.id, b.pessoas.dono]))[0]!.id;
    await comoPapel("erp_worker", async (x) => {
      // O worker não grava o modelo.
      await expect(x.query("INSERT INTO fin_despesa_fixa (unidade_id, criado_por) VALUES ($1, $2)", [b.unidade, b.pessoas.administrador])).rejects.toThrow(/permission denied/);
      // A do repetir com outro valor ou outro vencimento: recusada.
      await expect(contaDoMes(x, b, outro, { automatica: true, valor: 16_000, descricao: "Internet M214" })).rejects.toThrow(/igual à despesa fixa daquele mês/);
      await expect(contaDoMes(x, b, outro, { automatica: true, valor: 15_000, descricao: "Internet M214", vencimento: `${b.mes.slice(0, 8)}02` })).rejects.toThrow(/igual à despesa fixa daquele mês/);
      // A aprovação herdada só a da versão que vale.
      await expect(contaDoMes(x, b, outro, { automatica: true, valor: 15_000, descricao: "Internet M214", aprovacao: "999999" })).rejects.toThrow();
      const gerada = await contaDoMes(x, b, outro, { automatica: true, valor: 15_000, descricao: "Internet M214", aprovacao });
      // O worker grava a aprovação herdada (pela pessoa que aprovou o modelo); outra, não.
      await expect(x.query("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES ($1, 1, $2)", [gerada, b.pessoas.gerente_geral])).rejects.toThrow(/só grava a aprovação herdada/);
      await x.query("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES ($1, 1, $2)", [gerada, b.pessoas.dono]);
      const manual = (await x.query<{ conta_id: number }>("SELECT conta_id FROM fin_conta_pagar_despesa_fixa WHERE despesa_id = $1", [m.id])).rows[0]!.conta_id;
      await expect(x.query("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES ($1, 1, $2)", [manual, b.pessoas.dono])).rejects.toThrow(/só grava a aprovação herdada/);
      // A conta manual (origem 'manual') continua fora do worker.
      await expect(x.query("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ($1, 'manual', $2)", [b.unidade, b.pessoas.administrador])).rejects.toThrow(/O worker só grava a conta da compra recebida e a da despesa fixa/);
    });
  });

  it("o worker (PR 771, L1 e L2): a conta do repetir só do mês anterior ao seguinte; nunca a lançada à mão, nem versão ou cancelamento nela", { timeout: 90_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const doisMeses = (await q<{ m: string }>("SELECT to_char($1::date + interval '2 months', 'YYYY-MM-DD') AS m", [b.mes]))[0]!.m;
    const seguinte = (await q<{ m: string }>("SELECT to_char($1::date + interval '1 month', 'YYYY-MM-DD') AS m", [b.mes]))[0]!.m;
    const { m, manual } = await comoPapel("erp_app", async (x) => {
      const m = await modelo(x, b);
      const manual = await contaDoMes(x, b, m, { automatica: false });
      return { m, manual };
    });
    await comoPapel("erp_worker", async (x) => {
      await expect(contaDoMes(x, b, m, { automatica: true, mes: doisMeses })).rejects.toThrow(/só do mês anterior até o mês seguinte/);
      await expect(contaDoMes(x, b, m, { automatica: false, mes: seguinte })).rejects.toThrow(/só grava a conta da despesa fixa gerada pelo "repetir"/);
      const gerada = await contaDoMes(x, b, m, { automatica: true, mes: seguinte });
      // Na lançada à mão: nem cancelamento, nem versão, nem parcela.
      await expect(x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Teste M214', $2)", [manual, b.pessoas.administrador])).rejects.toThrow(/não mexe na conta da despesa fixa lançada à mão/);
      await x.query("BEGIN");
      await expect(
        x.query("INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) VALUES ($1, 2, $2, 'Aluguel M214', $3, 1, 1, 'Teste M214', $4, $5)", [
          manual,
          b.categoria,
          b.mes,
          `m214-v2-${manual}-${++n}-chave`,
          b.pessoas.administrador,
        ]),
      ).rejects.toThrow(/não mexe na conta da despesa fixa lançada à mão/);
      await x.query("ROLLBACK");
      // Na gerada pelo repetir, o cancelamento passa.
      await x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Teste M214', $2)", [gerada, b.pessoas.administrador]);
    });
  });

  it("a volta é recusada com despesa fixa lançada", { timeout: 60_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0214 não volta/);
    expect(await existe("fin_despesa_fixa")).toBe(true);
  });
});
