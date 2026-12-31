/**
 * Migração 0243 (o "já pago" na entrada, o pagamento pelo sócio na própria conta e a fatura do cartão; E30 PR 6b, decisão 0079),
 * com o executor de verdade, num banco só deste arquivo, apagado no fim. Ida e volta sem dados, com a volta EXATA (o retrato do
 * banco inteiro igual ao de antes); o aporte que já tinha pago uma conta ganha o pagamento pelo sócio na ida; as regras por SQL
 * direto como a gestão (o "já pago" só junto da entrada e como o banco confere; o pagamento sem aprovação só como a entrada
 * informou ou pelo sócio, junto do aporte; o cartão só com os dias da fatura; a fatura não se paga com cartão; o aporte não entra
 * no cartão); o dia de fechamento e o de vencimento nas viradas do mês e do ano; quem grava e quem executa o quê (a fatura só pelos
 * gatilhos e pelas funções; o worker não lê os itens); nada muda nem se apaga; a volta recusada com dados. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { CARGOS } from "../../dominio/src/permissoes";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";
import { retratoDoBanco } from "./retrato";

const { URL, c, q, idaSoDela: ida, volta } = bancoDaMigracao("0243");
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
/** A loja (a primeira unidade do banco, a do estoque), as pessoas de cada cargo, um fornecedor e as contas do financeiro. */
async function base() {
  const s = ++n;
  let unidade = (await q<{ id: number }>("SELECT id FROM unidade ORDER BY id LIMIT 1"))[0]?.id;
  if (!unidade) {
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M243') RETURNING id", [`Empresa M243 ${s}`]))[0]!.id;
    unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M243 ${s}`]))[0]!.id;
  }
  const pessoas = {} as Record<(typeof CARGOS)[number], number>;
  for (const cargo of CARGOS) {
    const id = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m243.${s}.${cargo}`]))[0]!.id;
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [id, cargo, unidade]);
    pessoas[cargo] = id;
  }
  const fornecedor = (await q<{ id: number }>("INSERT INTO fornecedor (nome) VALUES ($1) RETURNING id", [`Fornecedor M243 ${s}`]))[0]!.id;
  const conta = async (tipo: string, nome: string, dias: [number, number] | null = null) =>
    (
      await q<{ id: number }>(
        "INSERT INTO fin_conta (unidade_id, tipo, nome, dia_fechamento, dia_vencimento, criado_por, atualizado_por) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id",
        [unidade, tipo, `${nome} M243 ${s}`, dias?.[0] ?? null, dias?.[1] ?? null, pessoas.dono],
      )
    )[0]!.id;
  const banco = await conta("banco", "Banco");
  const cartao = await conta("cartao_credito", "Cartão", [10, 17]);
  const semDias = await conta("cartao_credito", "Cartão sem dias");
  const categoria = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'custo.comida'"))[0]!.id;
  return { unidade, pessoas, fornecedor, banco, cartao, semDias, categoria };
}
type Base = Awaited<ReturnType<typeof base>>;

/** Uma conta a pagar à mão (lançada pelo financeiro, aprovada por um sócio se `aprovada`), com uma parcela. */
async function contaAPagar(b: Base, valor: number, aprovada = true, categoria = b.categoria): Promise<number> {
  await c.query("BEGIN");
  try {
    const id = (await q<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ($1, 'manual', $2) RETURNING id", [b.unidade, b.pessoas.financeiro]))[0]!.id;
    const v = (
      await q<{ id: string }>(
        "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Conta M243', date_trunc('month', current_date), $3, 1, $4, $5) RETURNING id",
        [id, categoria, valor, `m243-conta-${++n}-${id}-chave`, b.pessoas.financeiro],
      )
    )[0]!.id;
    await q("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, current_date + 10, $2)", [v, valor]);
    await c.query("COMMIT");
    if (aprovada) await q("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES ($1, 1, $2)", [id, b.pessoas.dono]);
    return id;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  }
}
const pagar = (x: pg.Client, conta: number, de: number, por: number, extra: { valor?: number; dia?: string } = {}) =>
  x.query(
    "INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, dia, principal_centavos, chave, por) VALUES ($1, 1, 1, $2, coalesce($3::date, current_date), $4, $5, $6) RETURNING id",
    [conta, de, extra.dia ?? null, extra.valor ?? 1_000, `m243-baixa-${++n}-chave-do-envio`, por],
  );
const aporte = (x: pg.Client, b: Base, o: Record<string, unknown>) => {
  const v = { socio: b.pessoas.dono, tipo: "aporte", valor: 1_000, conta: null, pagar: null, por: b.pessoas.gerente_geral, ...o };
  return x.query(
    "INSERT INTO fin_socio_movimento (unidade_id, socio_id, tipo, valor_centavos, dia, conta_financeira_id, conta_pagar_id, descricao, chave, por) VALUES ($1, $2, $3, $4, current_date, $5, $6, 'Movimento M243', $7, $8) RETURNING id",
    [b.unidade, v.socio, v.tipo, v.valor, v.conta, v.pagar, `m243-mov-${++n}-chave-movimento`, v.por],
  );
};

describe("migração 0243: o já pago na entrada, o pagamento pelo sócio e a fatura do cartão", () => {
  it("ida e volta sem dados: a volta deixa o banco exatamente como antes", { timeout: 180_000 }, async () => {
    expect(await existe("fin_cartao_fatura")).toBe(false);
    const antes = await retratoDoBanco(URL);
    await ida();
    for (const t of ["estoque_entrada_pago", "fin_cartao_fatura", "fin_cartao_fatura_item", "fin_cartao_fatura_fechamento"]) expect(await existe(t), t).toBe(true);
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM fin_categoria WHERE chave = 'financeiras.fatura_cartao' AND fixa AND ativa"))[0]!.n).toBe(1);
    expect(await reverterUltima(URL, calado)).toBe("0243");
    expect(await retratoDoBanco(URL)).toEqual(antes);
  });

  it("o aporte que já tinha pago uma conta (antes da 0243) ganha o pagamento pelo sócio na ida: a conta aparece paga, uma vez só", { timeout: 120_000 }, async () => {
    const b = await base();
    const conta = await contaAPagar(b, 4_321, false);
    const m = (await aporte(c as unknown as pg.Client, b, { valor: 4_321, pagar: conta })).rows[0]!.id as number;
    const estornada = await contaAPagar(b, 1_234, false);
    const e = (await aporte(c as unknown as pg.Client, b, { valor: 1_234, pagar: estornada })).rows[0]!.id as number;
    await q("INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES ($1, 'Errado', $2)", [e, b.pessoas.dono]);
    await ida();
    const baixas = await q<{ conta_id: number; socio_movimento_id: number; principal_centavos: string; conta_financeira_id: number | null }>(
      "SELECT conta_id, socio_movimento_id, principal_centavos::text, conta_financeira_id FROM fin_conta_pagar_baixa ORDER BY id",
    );
    expect(baixas).toEqual([{ conta_id: conta, socio_movimento_id: m, principal_centavos: "4321", conta_financeira_id: null }]);
    // As regras voltaram a valer depois da ida (os gatilhos religados).
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid = 'fin_conta_pagar_baixa'::regclass AND NOT tgisinternal AND tgenabled <> 'O'"))[0]!.n).toBe(0);
    // A volta é recusada: há pagamento pelo sócio.
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0243 não volta: há pagamento pelo sócio/);
  });

  it("o dia de fechamento e o de vencimento: depois do dia (nunca no próprio dia), o último dia no mês curto, a virada do ano", async () => {
    const prox = async (depois: string, dia: number) => (await q<{ d: string }>("SELECT to_char(fin_cartao_proximo_dia($1::date, $2), 'YYYY-MM-DD') AS d", [depois, dia]))[0]!.d;
    // A compra na véspera do fechamento entra na fatura que fecha no dia; a do dia do fechamento, na seguinte.
    expect(await prox("2027-01-09", 10)).toBe("2027-01-10");
    expect(await prox("2027-01-10", 10)).toBe("2027-02-10");
    // Dia 31 no mês de 30 (e no fevereiro): o último dia do mês; o próprio último dia já é o fechamento (vai para o seguinte).
    expect(await prox("2027-04-29", 31)).toBe("2027-04-30");
    expect(await prox("2027-04-30", 31)).toBe("2027-05-31");
    expect(await prox("2027-02-27", 30)).toBe("2027-02-28");
    expect(await prox("2028-02-28", 30)).toBe("2028-02-29");
    expect(await prox("2027-02-28", 30)).toBe("2027-03-30");
    // A virada do mês e do ano.
    expect(await prox("2027-01-31", 1)).toBe("2027-02-01");
    expect(await prox("2026-12-31", 1)).toBe("2027-01-01");
    expect(await prox("2026-12-15", 10)).toBe("2027-01-10");
  });

  it("regras por SQL direto como a gestão: o cartão só com os dias, a fatura (do dia; o estorno como crédito), o aporte fora do cartão", { timeout: 120_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const conta = await contaAPagar(b, 1_000);
    const outra = await contaAPagar(b, 1_000);
    await comoPapel("erp_app", async (x) => {
      // O cartão sem os dias da fatura não paga (cadastro manual: nada é inventado).
      await expect(pagar(x, conta, b.semDias, b.pessoas.financeiro)).rejects.toThrow(/ainda não tem o dia de fechamento e o de vencimento/);
      // Com os dias: a conta fica paga e o pagamento entra na fatura do cartão.
      const baixa = (await pagar(x, conta, b.cartao, b.pessoas.financeiro)).rows[0]!.id as string;
      const itens = await q<{ tipo: string; valor: string; fatura: string }>("SELECT tipo, valor_centavos::text AS valor, fatura_id::text AS fatura FROM fin_cartao_fatura_item WHERE baixa_id = $1", [baixa]);
      expect(itens.map((i) => [i.tipo, i.valor])).toEqual([["pagamento", "1000"]]);
      const fatura = (await q<{ fechamento: string; vencimento: string; esperado: string; venc: string }>(
        "SELECT to_char(fechamento, 'YYYY-MM-DD') AS fechamento, to_char(vencimento, 'YYYY-MM-DD') AS vencimento, to_char(fin_cartao_proximo_dia(current_date, 10), 'YYYY-MM-DD') AS esperado, to_char(fin_cartao_proximo_dia(fin_cartao_proximo_dia(current_date, 10), 17), 'YYYY-MM-DD') AS venc FROM fin_cartao_fatura WHERE id = $1",
        [itens[0]!.fatura],
      ))[0]!;
      expect(fatura.fechamento).toBe(fatura.esperado);
      expect(fatura.vencimento).toBe(fatura.venc);
      // O estorno, enquanto a fatura não fechou: um crédito na MESMA fatura (o total volta a zero).
      await x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'Registrado errado', $2)", [baixa, b.pessoas.financeiro]);
      expect((await q<{ tipo: string; valor: string; fatura: string }>("SELECT tipo, valor_centavos::text AS valor, fatura_id::text AS fatura FROM fin_cartao_fatura_item WHERE baixa_id = $1 ORDER BY id", [baixa])).map((i) => [i.tipo, i.valor, i.fatura])).toEqual([
        ["pagamento", "1000", itens[0]!.fatura],
        ["pagamento_estorno", "-1000", itens[0]!.fatura],
      ]);
      // Sem aprovação, a gestão não paga, nem fingindo ser o pagamento da entrada (a conta é manual, não nasceu agora).
      const semAprovacao = await contaAPagar(b, 1_000, false);
      await expect(pagar(x, semAprovacao, b.banco, b.pessoas.financeiro)).rejects.toThrow(/ainda não foi aprovada/);
      // A gestão não grava o pagamento pelo sócio nem o da entrada (as colunas não são dela): só o aporte e o worker, pela função.
      await expect(x.query("INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, entrada_id, dia, principal_centavos, chave, por) VALUES ($1, 1, 1, $2, 1, current_date, 1000, 'm243-entrada-falsa-0001', $3)", [semAprovacao, b.banco, b.pessoas.financeiro])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, socio_movimento_id, dia, principal_centavos, chave, por) VALUES ($1, 1, 1, 1, current_date, 1000, 'm243-socio-falso-00001', $2)", [semAprovacao, b.pessoas.financeiro])).rejects.toThrow(/permission denied/);
      // O aporte não entra no cartão de crédito (só no banco ou no cofre); a retirada no cartão entra na fatura.
      await expect(aporte(x, b, { conta: b.cartao })).rejects.toThrow(/não no cartão de crédito/);
      await expect(aporte(x, b, { tipo: "retirada", conta: b.semDias })).rejects.toThrow(/ainda não tem o dia de fechamento/);
      const retirada = (await aporte(x, b, { tipo: "retirada", conta: b.cartao, valor: 2_500 })).rows[0]!.id as number;
      expect((await q<{ tipo: string; valor: string }>("SELECT tipo, valor_centavos::text AS valor FROM fin_cartao_fatura_item WHERE movimento_id = $1", [retirada])).map((i) => [i.tipo, i.valor])).toEqual([["socio", "2500"]]);
      // O aporte que paga uma conta grava o pagamento pelo sócio na conta (uma baixa por parcela, sem conta do financeiro).
      const m = (await aporte(x, b, { pagar: outra })).rows[0]!.id as number;
      expect(await q("SELECT socio_movimento_id, conta_financeira_id, principal_centavos::text AS p FROM fin_conta_pagar_baixa WHERE conta_id = $1", [outra])).toEqual([{ socio_movimento_id: m, conta_financeira_id: null, p: "1000" }]);
      // Esse pagamento não se estorna sozinho; o estorno do aporte o estorna junto.
      const doSocio = (await q<{ id: string }>("SELECT id::text FROM fin_conta_pagar_baixa WHERE socio_movimento_id = $1", [m]))[0]!.id;
      // E não se concilia com o extrato (não passou pelo banco).
      await x.query("BEGIN");
      try {
        const conc = (await x.query("INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, origem, por) VALUES ($1, 'baixa', 1, -1000, -1000, 'uma', $2) RETURNING id", [b.unidade, b.pessoas.financeiro])).rows[0]!.id as string;
        await expect(x.query("INSERT INTO fin_conciliacao_item (conciliacao_id, baixa_id) VALUES ($1, $2)", [conc, doSocio])).rejects.toThrow(/não passou pelo banco: não se concilia com o extrato/);
      } finally {
        await x.query("ROLLBACK");
      }
      await expect(x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'Errado', $2)", [doSocio, b.pessoas.dono])).rejects.toThrow(/estorna o aporte/);
      await x.query("INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES ($1, 'Foi a empresa', $2)", [m, b.pessoas.dono]);
      expect((await q<{ motivo: string }>("SELECT motivo FROM fin_conta_pagar_baixa_estorno WHERE baixa_id = $1", [doSocio]))[0]!.motivo).toBe("Aporte do sócio estornado: Foi a empresa");
      // Com o aporte estornado, a empresa paga (e não com o cartão a fatura de um cartão: ver abaixo).
      await pagar(x, outra, b.banco, b.pessoas.financeiro);
    });
  });

  it("a fatura fecha pela função, uma vez só, no dia (não antes); a conta dela não se paga com cartão; ninguém grava a fatura direto", { timeout: 120_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    // Um cartão que fecha HOJE (no dia da loja): o pagamento de ontem entra na fatura de hoje.
    const hoje = (await q<{ d: number; ontem: string }>("SELECT extract(day FROM (clock_timestamp() AT TIME ZONE u.fuso_horario)::date)::int AS d, to_char((clock_timestamp() AT TIME ZONE u.fuso_horario)::date - 1, 'YYYY-MM-DD') AS ontem FROM unidade u WHERE u.id = $1", [b.unidade]))[0]!;
    const cartao = (await q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, dia_fechamento, dia_vencimento, criado_por, atualizado_por) VALUES ($1, 'cartao_credito', $2, $3, 28, $4, $4) RETURNING id", [b.unidade, `Cartão hoje M243 ${++n}`, hoje.d, b.pessoas.dono]))[0]!.id;
    const futuro = (await q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, dia_fechamento, dia_vencimento, criado_por, atualizado_por) VALUES ($1, 'cartao_credito', $2, $3, 28, $4, $4) RETURNING id", [b.unidade, `Cartão amanhã M243 ${++n}`, hoje.d === 28 ? 1 : (hoje.d % 28) + 1, b.pessoas.dono]))[0]!.id;
    const conta = await contaAPagar(b, 3_000);
    const conta2 = await contaAPagar(b, 700);
    const conta4 = await contaAPagar(b, 900);
    let fatura = "";
    let aberta = "";
    await comoPapel("erp_app", async (x) => {
      const baixa = (await pagar(x, conta, cartao, b.pessoas.financeiro, { valor: 3_000, dia: hoje.ontem })).rows[0]!.id as string;
      fatura = (await q<{ f: string }>("SELECT fatura_id::text AS f FROM fin_cartao_fatura_item WHERE baixa_id = $1", [baixa]))[0]!.f;
      // O estorno de um pagamento de ontem, com a fatura dele (a de hoje) ainda aberta: o crédito entra NELA, e não na fatura do
      // dia do estorno (a do mês seguinte).
      const b4 = (await pagar(x, conta4, cartao, b.pessoas.financeiro, { valor: 900, dia: hoje.ontem })).rows[0]!.id as string;
      await x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'Registrado errado', $2)", [b4, b.pessoas.financeiro]);
      expect((await q<{ f: string }>("SELECT DISTINCT fatura_id::text AS f FROM fin_cartao_fatura_item WHERE baixa_id = $1", [b4])).map((r) => r.f)).toEqual([fatura]);
      const b2 = (await pagar(x, conta2, futuro, b.pessoas.financeiro, { valor: 700 })).rows[0]!.id as string;
      aberta = (await q<{ f: string }>("SELECT fatura_id::text AS f FROM fin_cartao_fatura_item WHERE baixa_id = $1", [b2]))[0]!.f;
      // Ninguém grava a fatura direto, nem chama as funções dela.
      await expect(x.query("INSERT INTO fin_cartao_fatura (cartao_id, fechamento, vencimento) VALUES ($1, '2030-01-01', '2030-01-10')", [cartao])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_cartao_fatura_item (fatura_id, tipo, baixa_id, valor_centavos, dia, por) VALUES ($1, 'pagamento', $2, 1, current_date, $3)", [fatura, baixa, b.pessoas.financeiro])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_cartao_fatura_fechamento (fatura_id, total_centavos) VALUES ($1, 0)", [fatura])).rejects.toThrow(/permission denied/);
      for (const f of ["fin_cartao_fatura_fechar($1::bigint)", "fin_compra_pagar_na_entrada($1::int)", "fin_cartao_fatura_incluir($1::int, current_date, 1, 'pagamento', NULL, NULL, 1, NULL)"])
        await expect(x.query(`SELECT ${f}`, [fatura]), f).rejects.toThrow(/permission denied/);
    });
    await comoPapel("erp_worker", async (x) => {
      // O worker não lê os itens da fatura (a retirada do sócio está neles) nem chama a função que põe valores nela.
      await expect(x.query("SELECT valor_centavos FROM fin_cartao_fatura_item")).rejects.toThrow(/permission denied/);
      await expect(x.query("SELECT fin_cartao_fatura_incluir($1::int, current_date, 1, 'pagamento', NULL, NULL, 1, NULL)", [cartao])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_cartao_fatura_fechamento (fatura_id, total_centavos) VALUES ($1, 0)", [fatura])).rejects.toThrow(/permission denied/);
      // A que fecha amanhã não fecha hoje.
      await expect(x.query("SELECT * FROM fin_cartao_fatura_fechar($1::bigint)", [aberta])).rejects.toThrow(/ainda não fechou/);
      // A de hoje fecha: uma conta a pagar "fatura" com o total, a aprovar; de novo, a mesma conta, sem fechar outra vez.
      const r1 = (await x.query("SELECT * FROM fin_cartao_fatura_fechar($1::bigint)", [fatura])).rows[0];
      const r2 = (await x.query("SELECT * FROM fin_cartao_fatura_fechar($1::bigint)", [fatura])).rows[0];
      expect(r1).toMatchObject({ total_centavos: "3000", fechou_agora: true });
      expect(r2).toEqual({ ...r1, fechou_agora: false });
      expect(await q("SELECT origem FROM fin_conta_pagar WHERE id = $1", [r1.conta_id])).toEqual([{ origem: "fatura" }]);
      expect((await q<{ chave: string; valor: string }>("SELECT c.chave, v.valor_centavos::text AS valor FROM fin_conta_pagar_versao v JOIN fin_categoria c ON c.id = v.categoria_id WHERE v.conta_id = $1", [r1.conta_id]))).toEqual([{ chave: "financeiras.fatura_cartao", valor: "3000" }]);
      // A conta da fatura não se paga com cartão.
      await q("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES ($1, 1, $2)", [r1.conta_id, b.pessoas.dono]);
      await comoPapel("erp_app", async (y) => {
        await expect(pagar(y, r1.conta_id, futuro, b.pessoas.financeiro, { valor: 3_000 })).rejects.toThrow(/não com um cartão/);
        await pagar(y, r1.conta_id, b.banco, b.pessoas.financeiro, { valor: 3_000 });
      });
      // Um pagamento com data da fatura que já fechou vai para a seguinte (nunca entra numa fatura fechada).
      await comoPapel("erp_app", async (y) => {
        const conta3 = await contaAPagar(b, 500);
        const b3 = (await pagar(y, conta3, cartao, b.pessoas.financeiro, { valor: 500, dia: hoje.ontem })).rows[0]!.id as string;
        expect((await q<{ f: string }>("SELECT fatura_id::text AS f FROM fin_cartao_fatura_item WHERE baixa_id = $1", [b3]))[0]!.f).not.toBe(fatura);
      });
      // Uma conta "fatura" sem o fechamento dela não nasce (nem pelo dono do banco).
      await c.query("BEGIN");
      await expect(
        (async () => {
          await q("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ($1, 'fatura', $2)", [b.unidade, b.pessoas.financeiro]);
          await c.query("COMMIT");
        })(),
      ).rejects.toThrow();
      await c.query("ROLLBACK").catch(() => undefined);
    });
    // O cartão com fatura: os dias mudam, mas não ficam em branco.
    await comoPapel("erp_app", async (x) => {
      await x.query("UPDATE fin_conta SET dia_fechamento = 3, dia_vencimento = 9 WHERE id = $1", [cartao]);
      await expect(x.query("UPDATE fin_conta SET dia_fechamento = NULL WHERE id = $1", [cartao])).rejects.toThrow(/já tem fatura/);
      await x.query("UPDATE fin_conta SET dia_fechamento = NULL, dia_vencimento = NULL WHERE id = $1", [b.semDias]);
    });
    // Nada muda nem se apaga.
    await expect(q("UPDATE fin_cartao_fatura SET vencimento = vencimento + 1 WHERE id = $1", [fatura])).rejects.toThrow();
    await expect(q("DELETE FROM fin_cartao_fatura_item WHERE fatura_id = $1", [fatura])).rejects.toThrow();
    await expect(q("DELETE FROM fin_cartao_fatura_fechamento WHERE fatura_id = $1", [fatura])).rejects.toThrow();
  });

  it("o já pago: só junto da entrada com fornecedor, sem 'Vence em', na conta do banco, no cartão com os dias ou com um sócio", { timeout: 120_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    await comoPapel("erp_app", async (x) => {
      const entrada = async (fornecedor: number | null) =>
        (await x.query("INSERT INTO estoque_movimento (tipo, autor_id, fornecedor_id) VALUES ('entrada', $1, $2) RETURNING id", [b.pessoas.gerente, fornecedor])).rows[0]!.id as string;
      const pago = (mov: string, forma: string, conta: number | null, socio: number | null) =>
        x.query("INSERT INTO estoque_entrada_pago (movimento_id, forma, conta_financeira_id, socio_id, por) VALUES ($1, $2, $3, $4, $5)", [mov, forma, conta, socio, b.pessoas.gerente]);
      const naEntrada = async (fornecedor: number | null, fazer: (mov: string) => Promise<unknown>) => {
        await x.query("BEGIN");
        try {
          await fazer(await entrada(fornecedor));
        } finally {
          await x.query("ROLLBACK");
        }
      };
      // Fora da transação da entrada: recusado.
      const velha = await entrada(b.fornecedor);
      await expect(pago(velha, "conta", b.banco, null)).rejects.toThrow(/junto da entrada/);
      await naEntrada(null, async (m) => expect(pago(m, "conta", b.banco, null)).rejects.toThrow(/com o fornecedor/));
      await naEntrada(b.fornecedor, async (m) => expect(pago(m, "conta", b.cartao, null)).rejects.toThrow(/conta do banco ativa/));
      await naEntrada(b.fornecedor, async (m) => expect(pago(m, "cartao", b.banco, null)).rejects.toThrow(/cartão de crédito da empresa ativo/));
      await naEntrada(b.fornecedor, async (m) => expect(pago(m, "cartao", b.semDias, null)).rejects.toThrow(/ainda não tem o dia de fechamento/));
      await naEntrada(b.fornecedor, async (m) => expect(pago(m, "socio", null, b.pessoas.administrador)).rejects.toThrow(/sócio da loja/));
      await naEntrada(b.fornecedor, async (m) => expect(pago(m, "socio", b.banco, b.pessoas.dono)).rejects.toThrow(/estoque_entrada_pago_de_onde/));
      await naEntrada(b.fornecedor, async (m) => {
        await x.query("INSERT INTO estoque_entrada_vencimento (movimento_id, vence_em, por) VALUES ($1, current_date + 5, $2)", [m, b.pessoas.gerente]);
        await expect(pago(m, "conta", b.banco, null)).rejects.toThrow(/não tem "Vence em"/);
      });
      for (const [forma, conta, socio] of [["conta", b.banco, null], ["cartao", b.cartao, null], ["socio", null, b.pessoas.gerente_geral]] as const)
        await naEntrada(b.fornecedor, async (m) => {
          await pago(m, forma, conta, socio);
          await expect(x.query("UPDATE estoque_entrada_pago SET forma = 'conta' WHERE movimento_id = $1", [m])).rejects.toThrow();
        });
      // O aporte em nome de quem não é sócio, fora do caminho da entrada: recusado como sempre.
      await expect(aporte(x, b, { conta: b.banco, por: b.pessoas.gerente })).rejects.toThrow(/Só os sócios lançam/);
    });
  });

  it("a categoria da fatura só na conta da fatura (nem à mão, nem na despesa fixa); a fatura não se cancela (revisão do PR 813, B2)", { timeout: 120_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const daFatura = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'financeiras.fatura_cartao'"))[0]!.id;
    // À mão, na categoria da fatura: recusado (o lançamento e a versão nova de uma conta à mão).
    await expect(contaAPagar(b, 1_000, false, daFatura)).rejects.toThrow(/só da conta que nasce da fatura/);
    const manual = await contaAPagar(b, 1_000, false);
    await comoPapel("erp_app", async (x) => {
      await expect(
        x.query("INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) VALUES ($1, 2, $2, 'Conta M243', date_trunc('month', current_date), 1000, 1, 'Mudei', $3, $4)", [manual, daFatura, `m243-mudar-${++n}-chave-envio`, b.pessoas.financeiro]),
      ).rejects.toThrow(/só da conta que nasce da fatura/);
      // Na despesa fixa: recusado.
      await x.query("BEGIN");
      try {
        const d = (await x.query<{ id: number }>("INSERT INTO fin_despesa_fixa (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, b.pessoas.administrador])).rows[0]!.id;
        await expect(
          x.query("INSERT INTO fin_despesa_fixa_versao (despesa_id, versao, categoria_id, descricao, valor_centavos, dia_vencimento, repetir, desde, chave, por) VALUES ($1, 1, $2, 'Despesa M243', 1000, 10, false, NULL, $3, $4)", [d, daFatura, `m243-despesa-${++n}-chave`, b.pessoas.administrador]),
        ).rejects.toThrow(/só da conta que nasce da fatura/);
      } finally {
        await x.query("ROLLBACK");
      }
    });
    // A conta da fatura (com a categoria dela) nasce pelo fechamento; não se cancela.
    const hoje = (await q<{ d: number; ontem: string }>("SELECT extract(day FROM (clock_timestamp() AT TIME ZONE u.fuso_horario)::date)::int AS d, to_char((clock_timestamp() AT TIME ZONE u.fuso_horario)::date - 1, 'YYYY-MM-DD') AS ontem FROM unidade u WHERE u.id = $1", [b.unidade]))[0]!;
    const cartao = (await q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, dia_fechamento, dia_vencimento, criado_por, atualizado_por) VALUES ($1, 'cartao_credito', $2, $3, 28, $4, $4) RETURNING id", [b.unidade, `Cartão B2 M243 ${++n}`, hoje.d, b.pessoas.dono]))[0]!.id;
    const paga = await contaAPagar(b, 2_000);
    let fatura = "";
    await comoPapel("erp_app", async (x) => {
      const baixa = (await pagar(x, paga, cartao, b.pessoas.financeiro, { valor: 2_000, dia: hoje.ontem })).rows[0]!.id as string;
      fatura = (await q<{ f: string }>("SELECT fatura_id::text AS f FROM fin_cartao_fatura_item WHERE baixa_id = $1", [baixa]))[0]!.f;
    });
    const contaDaFatura = (await q<{ conta_id: number }>("SELECT conta_id FROM fin_cartao_fatura_fechar($1::bigint)", [fatura]))[0]!.conta_id;
    await comoPapel("erp_app", async (x) => {
      await expect(x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Não quero', $2)", [contaDaFatura, b.pessoas.financeiro])).rejects.toThrow(
        "A fatura não se cancela; corrija o valor (desconto ou acréscimo) ao pagar",
      );
      // A conta da fatura muda (o valor da fatura do banco), com a categoria dela.
      await x.query("INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) VALUES ($1, 2, $2, 'Fatura M243', date_trunc('month', current_date), 2100, 1, 'Anuidade', $3, $4)", [contaDaFatura, daFatura, `m243-fatura-${++n}-chave-envio`, b.pessoas.financeiro]).then(
        () => undefined,
        (e: Error) => expect(e.message).not.toMatch(/só da conta que nasce da fatura/),
      );
    });
  });

  it("a fatura que fecha negativa passa o crédito para a seguinte, e a conta dela já sai com o desconto (revisão do PR 813, L1)", { timeout: 120_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    // Duas faturas seguidas que já fecharam no calendário: o fechamento de 40 dias atrás e o seguinte (antes de hoje).
    const dias = (await q<{ a: string; dia: number }>("SELECT to_char((clock_timestamp() AT TIME ZONE u.fuso_horario)::date - 40, 'YYYY-MM-DD') AS a, extract(day FROM (clock_timestamp() AT TIME ZONE u.fuso_horario)::date - 40)::int AS dia FROM unidade u WHERE u.id = $1", [b.unidade]))[0]!;
    const cartao = (await q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, dia_fechamento, dia_vencimento, criado_por, atualizado_por) VALUES ($1, 'cartao_credito', $2, $3, $3, $4, $4) RETURNING id", [b.unidade, `Cartão crédito M243 ${++n}`, dias.dia, b.pessoas.dono]))[0]!.id;
    const fa = (await q<{ id: string }>("INSERT INTO fin_cartao_fatura (cartao_id, fechamento, vencimento) VALUES ($1, $2::date, fin_cartao_proximo_dia($2::date, $3)) RETURNING id::text", [cartao, dias.a, dias.dia]))[0]!.id;
    const fb = (await q<{ id: string; fech: string }>("INSERT INTO fin_cartao_fatura (cartao_id, fechamento, vencimento) VALUES ($1, fin_cartao_proximo_dia($2::date, $3), fin_cartao_proximo_dia(fin_cartao_proximo_dia($2::date, $3), $3)) RETURNING id::text, to_char(fechamento, 'YYYY-MM-DD') AS fech", [cartao, dias.a, dias.dia]))[0]!;
    // Os valores entram pela função (o dono do banco chama; nos testes, como os gatilhos fariam): A com -R$ 50, B com R$ 100.
    const c1 = await contaAPagar(b, 5_000);
    const c2 = await contaAPagar(b, 10_000);
    const baixas: string[] = [];
    await comoPapel("erp_app", async (x) => {
      for (const [k, v] of [[c1, 5_000], [c2, 10_000]] as const) baixas.push((await pagar(x, k, b.banco, b.pessoas.financeiro, { valor: v })).rows[0]!.id as string);
    });
    await q("SELECT fin_cartao_fatura_incluir($1, $2::date - 1, -5000, 'pagamento_estorno', $3, NULL, $4, $5)", [cartao, dias.a, baixas[0], b.pessoas.financeiro, fa]);
    await q("SELECT fin_cartao_fatura_incluir($1, $2::date - 1, 10000, 'pagamento', $3, NULL, $4, $5)", [cartao, fb.fech, baixas[1], b.pessoas.financeiro, fb.id]);
    // A fecha negativa: sem conta; o crédito vai para B.
    expect((await q<{ conta_id: number | null; total_centavos: string }>("SELECT conta_id, total_centavos::text FROM fin_cartao_fatura_fechar($1::bigint)", [fa]))[0]).toMatchObject({ conta_id: null, total_centavos: "-5000" });
    expect(await q("SELECT fatura_id::text AS f, tipo, valor_centavos::text AS v, credito_de::text AS de FROM fin_cartao_fatura_item WHERE credito_de = $1", [fa])).toEqual([{ f: fb.id, tipo: "credito", v: "-5000", de: fa }]);
    // B fecha com R$ 100 - R$ 50: a conta sai com R$ 50.
    const r = (await q<{ conta_id: number; total_centavos: string }>("SELECT conta_id, total_centavos::text FROM fin_cartao_fatura_fechar($1::bigint)", [fb.id]))[0]!;
    expect(r.total_centavos).toBe("5000");
    expect(await q("SELECT valor_centavos::text AS v FROM fin_conta_pagar_versao WHERE conta_id = $1", [r.conta_id])).toEqual([{ v: "5000" }]);
    // O crédito entra uma vez só (fechar de novo não muda nada).
    await q("SELECT * FROM fin_cartao_fatura_fechar($1::bigint)", [fa]);
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM fin_cartao_fatura_item WHERE credito_de = $1", [fa]))[0]!.n).toBe(1);
  });

  it("a volta é recusada com fatura, pagamento pelo sócio ou já pago registrados", async () => {
    await expect(volta()).rejects.toThrow(/A 0243 não volta/);
    expect(await existe("fin_cartao_fatura")).toBe(true);
  });
});
