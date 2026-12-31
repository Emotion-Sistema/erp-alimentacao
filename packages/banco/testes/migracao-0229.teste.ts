/**
 * Migração 0229 (as taxas do cartão e os valores a receber; E30 PR 11; decisão 0079), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim. Ida e volta sem dados, com a volta EXATA (o retrato do banco inteiro igual ao de antes); as
 * regras por SQL direto, nos papéis de verdade (`erp_app` e `erp_worker`, com as permissões da implantação): a taxa em versões,
 * em ordem, com motivo, uma regra por chave, online e totem só no crédito sem bandeira; o valor a receber só do fato e com os
 * dados dele, uma vez; nasce com o previsto (também com SET CONSTRAINTS ALL IMMEDIATE); o previsto é o que vale pelo cadastro
 * (o calculado antes da taxa nova entrar é recusado, com a trava da regra entre duas conexões), em ordem e sem repetir; só em
 * READ COMMITTED; quem grava o quê, por coluna; nada muda nem se apaga; os avisos que saem sozinhos; a volta recusada com dados
 * (também com uma taxa gravada ao mesmo tempo). Só dados fictícios (gravados com os gatilhos desligados, só neste banco). As
 * taxas daqui são FICTÍCIAS.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";
import { retratoDoBanco } from "./retrato";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0229");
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
async function numaTransacao<T>(x: Pick<pg.Client, "query">, fn: () => Promise<T>, inicio = "BEGIN"): Promise<T> {
  await x.query(inicio);
  try {
    const r = await fn();
    await x.query("COMMIT");
    return r;
  } catch (e) {
    await x.query("ROLLBACK");
    throw e;
  }
}

let n = 0;
async function base() {
  const s = ++n;
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M229') RETURNING id", [`Empresa M229 ${s} ${randomUUID()}`]))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M229 ${s}`]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m229.${s}.${randomUUID().slice(0, 6)}`]))[0]!.id;
  return { unidade, pessoa };
}
type Base = Awaited<ReturnType<typeof base>>;
const ONTEM = "(now() AT TIME ZONE 'America/Sao_Paulo')::date - 1";
const diaDeOntem = async () => (await q<{ d: string }>(`SELECT to_char(${ONTEM}, 'YYYY-MM-DD') AS d`))[0]!.d;
const ontemAs = async (hora: string) => (await q<{ t: string }>(`SELECT ((${ONTEM})::timestamp + $1::time) AT TIME ZONE 'America/Sao_Paulo' AS t`, [hora]))[0]!.t;

/**
 * Um cartão do totem já no financeiro (o pagamento e o dia sem caixa lançado com ele), no instante `em`. Só neste banco, com os
 * gatilhos desligados: aqui importa a regra do valor a receber (o caminho de verdade está no teste do domínio).
 */
async function cartaoNoFinanceiro(b: Base, o: { em: string; valor: number }): Promise<{ pagamento: number; lancamento: number }> {
  return numaTransacao(c, async () => {
    await c.query("SET LOCAL session_replication_role = replica");
    const pedido = (await c.query<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES ($1, 'retirada', 'loja', $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
    const lojaPedido = (
      await c.query<{ id: number }>(
        `INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
         VALUES ($1, $2, 'retirada', $3, 0, 0, $3, 'totem', 1) RETURNING id`,
        [pedido, `m229-${randomUUID()}`, o.valor],
      )
    ).rows[0]!.id;
    const lp = (
      await c.query<{ id: number }>(
        `INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo)
         VALUES ($1, 'cartao_presencial', 'simulador', $2, 'pago', $3, $3, $2, $4, $4, 'pago') RETURNING id`,
        [lojaPedido, o.valor, `M229${randomUUID().replace(/-/g, "").slice(0, 20)}`, o.em],
      )
    ).rows[0]!.id;
    const pagamento = (
      await c.query<{ id: number }>("INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id, em) VALUES ($1, NULL, 'credito', $2, $3, NULL, $4, $5) RETURNING id", [
        pedido,
        o.valor,
        `loja-pagamento-m229-${lp}`,
        lp,
        o.em,
      ])
    ).rows[0]!.id;
    const dia = (await c.query<{ d: string }>("SELECT to_char(($1::timestamptz AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS d", [o.em])).rows[0]!.d;
    // Um lançamento do dia do totem por fato (a versão seguinte do mesmo dia: a compensação só com ele).
    const origem = `${b.unidade}-${dia}-totem`;
    const versao = (await c.query<{ v: number }>("SELECT coalesce(max(versao), 0)::int + 1 AS v FROM fin_lancamento WHERE origem_tipo = 'sem_caixa_dia' AND origem_id = $1", [origem])).rows[0]!.v;
    const lancamento = Number(
      (
        await c.query<{ id: string }>("INSERT INTO fin_lancamento (unidade_id, origem_tipo, origem_id, versao, natureza, motivo) VALUES ($1, 'sem_caixa_dia', $2, $3, $4, $5) RETURNING id", [
          b.unidade,
          origem,
          versao,
          versao === 1 ? "original" : "compensacao",
          versao === 1 ? null : "Entrou depois no teste.",
        ])
      ).rows[0]!.id,
    );
    await c.query("INSERT INTO fin_lancamento_sem_caixa (tipo, pagamento_id, lancamento_id, forma, canal, valor_centavos) VALUES ('pagamento', $1, $2, 'credito', 'totem', $3)", [pagamento, lancamento, o.valor]);
    return { pagamento, lancamento };
  });
}
/** Uma regra de taxa com a versão 1 (fictícia), gravada como a gestão grava (por coluna). */
async function taxa(x: Pick<pg.Client, "query">, b: Base, o: { maquininha?: string; forma?: string; bandeira?: string | null; milesimos: number; prazo: number; desde: string }) {
  return numaTransacao(x, async () => {
    const id = (
      await x.query<{ id: number }>("INSERT INTO fin_taxa (unidade_id, maquininha, forma, bandeira, criado_por) VALUES ($1, $2, $3, $4, $5) RETURNING id", [b.unidade, o.maquininha ?? "totem", o.forma ?? "credito", o.bandeira ?? null, b.pessoa])
    ).rows[0]!.id;
    await x.query("INSERT INTO fin_taxa_versao (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, chave, por) VALUES ($1, 1, 'Fictícia', $2, $3, $4, $5, $6)", [id, o.milesimos, o.prazo, o.desde, `m229-${randomUUID()}`, b.pessoa]);
    return id;
  });
}
/** O valor a receber do pagamento e o previsto 1, como o worker grava (os valores calculados pelo banco, ou os de `previsto`). */
async function receber(x: Pick<pg.Client, "query">, f: { pagamento: number }, o: { previsto?: unknown[]; sem?: boolean; imediato?: boolean; depois?: () => Promise<unknown>; bruto?: number } = {}) {
  return numaTransacao(x, async () => {
    const r = (
      await x.query<{ id: string }>(
        `INSERT INTO fin_recebivel (unidade_id, fato, fato_id, lancamento_id, maquininha, forma, bandeira, dia_da_venda, dia_do_fato, bruto_centavos)
         SELECT unidade_id, fato, fato_id, lancamento_id, maquininha, forma, bandeira, dia_da_venda, dia_do_fato, coalesce($2, bruto_centavos) FROM fin_recebivel_fato WHERE fato = 'pagamento' AND fato_id = $1 RETURNING id`,
        [f.pagamento, o.bruto ?? null],
      )
    ).rows[0]!.id;
    if (o.imediato) await x.query("SET CONSTRAINTS ALL IMMEDIATE");
    if (!o.sem) {
      if (o.previsto) await x.query("INSERT INTO fin_recebivel_previsto (recebivel_id, versao, taxa_id, taxa_versao, taxa_centavos, liquido_centavos, data_prevista) VALUES ($1, 1, $2, $3, $4, $5, $6)", [r, ...o.previsto]);
      else
        await x.query(
          "INSERT INTO fin_recebivel_previsto (recebivel_id, versao, taxa_id, taxa_versao, taxa_centavos, liquido_centavos, data_prevista) SELECT $1, 1, c.* FROM fin_recebivel_calculo($1) c",
          [r],
        );
    }
    await o.depois?.();
    return r;
  });
}
const recalcular = (x: Pick<pg.Client, "query">, recebivel: string, versao: number) =>
  numaTransacao(x, () =>
    x.query(
      "INSERT INTO fin_recebivel_previsto (recebivel_id, versao, taxa_id, taxa_versao, taxa_centavos, liquido_centavos, data_prevista, motivo) SELECT $1, $2, c.*, 'A taxa mudou no teste.' FROM fin_recebivel_calculo($1) c",
      [recebivel, versao],
    ),
  );

describe("migração 0229: as taxas do cartão e os valores a receber", () => {
  it("ida e volta sem dados: a volta deixa o banco exatamente como antes; nenhum número de taxa vem na migração", { timeout: 180_000 }, async () => {
    expect(await existe("fin_recebivel")).toBe(false);
    const antes = await retratoDoBanco(URL);
    await ida();
    for (const t of ["fin_taxa", "fin_taxa_versao", "fin_recebivel", "fin_recebivel_previsto", "fin_recebivel_inicio", "fin_recebivel_fato"]) expect(await existe(t), t).toBe(true);
    expect(await q("SELECT (SELECT count(*)::int FROM fin_taxa) AS taxas, (SELECT count(*)::int FROM fin_taxa_versao) AS versoes, (SELECT count(*)::int FROM fin_recebivel_inicio) AS inicio")).toEqual([{ taxas: 0, versoes: 0, inicio: 1 }]);
    expect(await reverterUltima(URL, calado)).toBe("0229");
    expect(await retratoDoBanco(URL)).toEqual(antes);
    // As listas das tentativas e dos avisos voltaram às da 0224.
    await expect(q("INSERT INTO fin_automatico_tentativa (origem, alvo, erro) VALUES ('recebivel', 1, 'x')")).rejects.toThrow(/fin_automatico_tentativa_origem_check/);
    await ida();
  });

  it("a conta da taxa no banco: ao centavo mais próximo, o meio para longe do zero, a devolução com o sinal trocado", async () => {
    expect(await q("SELECT fin_taxa_centavos(50, 1000)::int AS a, fin_taxa_centavos(49, 1000)::int AS b, fin_taxa_centavos(-50, 1000)::int AS c, fin_taxa_centavos(2500, 1990)::int AS d, fin_taxa_centavos(12345, 2345)::int AS e, fin_taxa_centavos(7, 0)::int AS f")).toEqual([
      { a: 1, b: 0, c: -1, d: 50, e: 289, f: 0 },
    ]);
  });

  it("regras por SQL direto, nos papéis de verdade", { timeout: 120_000 }, async () => {
    const b = await base();
    const outra = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const dia = await diaDeOntem();
    const fim = await cartaoNoFinanceiro(b, { em: await ontemAs("23:59:59.999"), valor: 2500 });
    const outroFato = await cartaoNoFinanceiro(b, { em: await ontemAs("10:00"), valor: 1300 });
    // O fato: o dia da venda é o dia da loja (23:59:59,999 de ontem é de ontem), a maquininha do totem, o valor.
    expect(await q("SELECT fato, maquininha, forma, bandeira, to_char(dia_da_venda, 'YYYY-MM-DD') AS d, bruto_centavos::int AS v FROM fin_recebivel_fato WHERE fato_id = $1", [fim.pagamento])).toEqual([
      { fato: "pagamento", maquininha: "totem", forma: "credito", bandeira: null, d: dia, v: 2500 },
    ]);

    await comoPapel("erp_app", async (x) => {
      // A gestão cadastra a taxa (por coluna), em ordem, com motivo da 2 em diante; uma regra por chave (sem bandeira também).
      const t = await taxa(x, b, { milesimos: 2000, prazo: 1, desde: "2020-01-01" });
      await expect(taxa(x, b, { milesimos: 2100, prazo: 1, desde: "2020-01-01" })).rejects.toThrow(/fin_taxa_uma_por_chave/);
      await expect(taxa(x, b, { maquininha: "totem", forma: "debito", milesimos: 1, prazo: 1, desde: "2020-01-01" })).rejects.toThrow(/fin_taxa_sem_caixa/);
      await expect(taxa(x, b, { maquininha: "online", bandeira: "Visa", milesimos: 1, prazo: 1, desde: "2020-01-01" })).rejects.toThrow(/fin_taxa_sem_caixa/);
      await expect(taxa(x, b, { maquininha: "caixa", forma: "debito", milesimos: 100_001, prazo: 1, desde: "2020-01-01" })).rejects.toThrow(/taxa_milesimos_check/);
      await expect(taxa(x, b, { maquininha: "caixa", forma: "debito", milesimos: 1, prazo: 366, desde: "2020-01-01" })).rejects.toThrow(/prazo_dias_check/);
      await expect(taxa(x, b, { maquininha: "caixa", forma: "debito", milesimos: 1, prazo: 1, desde: "2099-01-01" })).rejects.toThrow(/até um ano à frente/);
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_taxa (unidade_id, maquininha, forma, criado_por) VALUES ($1, 'caixa', 'debito', $2)", [b.unidade, b.pessoa]))).rejects.toThrow(/nasce com a primeira versão/);
      const versao = (v: number, motivo: string | null) =>
        numaTransacao(x, () =>
          x.query("INSERT INTO fin_taxa_versao (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, motivo, chave, por) VALUES ($1, $2, 'Fictícia', 2500, 2, '2020-01-01', $3, $4, $5)", [t, v, motivo, `m229-${randomUUID()}`, b.pessoa]),
        );
      await expect(versao(3, "Fora de ordem")).rejects.toThrow(/fora de ordem/);
      await expect(versao(2, null)).rejects.toThrow(/fin_taxa_versao_motivo/);
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_taxa_versao (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, motivo, chave, por) VALUES ($1, 2, 'F', 1, 1, '2020-01-01', 'Só em READ COMMITTED', $2, $3)", [t, `m229-${randomUUID()}`, b.pessoa]), "BEGIN ISOLATION LEVEL REPEATABLE READ")).rejects.toThrow(
        /READ COMMITTED/,
      );
      // Por coluna: sem o número nem a hora.
      await expect(x.query("INSERT INTO fin_taxa (id, unidade_id, maquininha, forma, criado_por) OVERRIDING SYSTEM VALUE VALUES (99999, $1, 'caixa', 'credito', $2)", [b.unidade, b.pessoa])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_taxa_versao (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, motivo, chave, por, em) VALUES ($1, 2, 'F', 1, 1, '2020-01-01', 'Com hora', $2, $3, now())", [t, `m229-${randomUUID()}`, b.pessoa])).rejects.toThrow(/permission denied/);
      // A gestão não grava valor a receber nem previsto (cada tabela sozinha); lê.
      await expect(receber(x, fim)).rejects.toThrow(/permission denied/);
      await expect(
        x.query(
          `INSERT INTO fin_recebivel (unidade_id, fato, fato_id, lancamento_id, maquininha, forma, bandeira, dia_da_venda, dia_do_fato, bruto_centavos)
           SELECT unidade_id, fato, fato_id, lancamento_id, maquininha, forma, bandeira, dia_da_venda, dia_do_fato, bruto_centavos FROM fin_recebivel_fato WHERE fato_id = $1`,
          [fim.pagamento],
        ),
      ).rejects.toThrow(/permission denied for table fin_recebivel$/);
      await expect(x.query("INSERT INTO fin_recebivel_previsto (recebivel_id, versao) VALUES (1, 1)")).rejects.toThrow(/permission denied for table fin_recebivel_previsto/);
      expect((await x.query("SELECT count(*)::int AS n FROM fin_recebivel_fato WHERE fato_id = $1", [fim.pagamento])).rows[0]).toEqual({ n: 1 });
    });

    const r1 = await comoPapel("erp_worker", async (x) => {
      // O worker não cadastra taxa.
      await expect(taxa(x, b, { maquininha: "caixa", forma: "debito", milesimos: 1, prazo: 1, desde: "2020-01-01" })).rejects.toThrow(/permission denied/);
      // O valor a receber é o do fato: outro valor, recusado; sem o previsto, recusado (também antecipando a conferência).
      await expect(receber(x, fim, { bruto: 2400 })).rejects.toThrow(/com a loja, o lançamento, a forma, os dias e o valor/);
      await expect(receber(x, fim, { sem: true })).rejects.toThrow(/nasce com o previsto/);
      await expect(receber(x, fim, { sem: true, imediato: true })).rejects.toThrow(/nasce com o previsto/);
      // O previsto errado: sem a taxa que vale (2%), com a taxa arredondada errada, com outra data.
      await expect(receber(x, fim, { previsto: [null, null, null, null, null] })).rejects.toThrow(/o que vale agora pela taxa cadastrada/);
      const t = (await x.query<{ id: number }>("SELECT id FROM fin_taxa WHERE unidade_id = $1", [b.unidade])).rows[0]!.id;
      const amanha = (await x.query<{ d: string }>("SELECT to_char($1::date + 1, 'YYYY-MM-DD') AS d", [dia])).rows[0]!.d;
      await expect(receber(x, fim, { previsto: [t, 1, 49, 2451, amanha] })).rejects.toThrow(/o que vale agora/);
      await expect(receber(x, fim, { previsto: [t, 1, 50, 2450, dia] })).rejects.toThrow(/o que vale agora/);
      // O certo: 2500 × 2% = 50, cai amanhã (o dia da venda + 1).
      const r = await receber(x, fim, { previsto: [t, 1, 50, 2450, amanha] });
      // O mesmo fato de novo: recusado (a chave é o fato).
      await expect(receber(x, fim)).rejects.toThrow(/fin_recebivel_um_por_fato/);
      // O previsto 1 noutra transação, e o 2 sem a taxa mudar: recusados.
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_recebivel_previsto (recebivel_id, versao, taxa_id, taxa_versao, taxa_centavos, liquido_centavos, data_prevista) VALUES ($1, 1, NULL, NULL, NULL, NULL, NULL)", [r]))).rejects.toThrow(/fora de ordem/);
      await expect(recalcular(x, r, 2)).rejects.toThrow(/só muda quando a taxa cadastrada muda/);
      await expect(recalcular(x, r, 3)).rejects.toThrow(/fora de ordem/);
      // Só em READ COMMITTED.
      await expect(numaTransacao(x, () => x.query("INSERT INTO fin_recebivel_previsto (recebivel_id, versao, taxa_id, taxa_versao, taxa_centavos, liquido_centavos, data_prevista, motivo) SELECT $1, 2, c.*, 'Teste' FROM fin_recebivel_calculo($1) c", [r]), "BEGIN ISOLATION LEVEL REPEATABLE READ")).rejects.toThrow(/READ COMMITTED/);
      // Por coluna: sem o número nem a hora.
      await expect(x.query("INSERT INTO fin_recebivel (id, unidade_id, fato, fato_id, lancamento_id, maquininha, forma, dia_da_venda, dia_do_fato, bruto_centavos) OVERRIDING SYSTEM VALUE VALUES (9999, $1, 'pagamento', $2, $3, 'totem', 'credito', $4, $4, 1300)", [b.unidade, outroFato.pagamento, outroFato.lancamento, dia])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_recebivel_inicio (desde) VALUES (now())")).rejects.toThrow(/permission denied/);
      // De outra loja: o fato não bate.
      await expect(
        numaTransacao(x, () =>
          x.query("INSERT INTO fin_recebivel (unidade_id, fato, fato_id, lancamento_id, maquininha, forma, dia_da_venda, dia_do_fato, bruto_centavos) VALUES ($1, 'pagamento', $2, $3, 'totem', 'credito', $4, $4, 1300)", [outra.unidade, outroFato.pagamento, outroFato.lancamento, dia]),
        ),
      ).rejects.toThrow(/com a loja, o lançamento/);
      // O que não é venda no cartão no financeiro: recusado.
      await expect(
        numaTransacao(x, () => x.query("INSERT INTO fin_recebivel (unidade_id, fato, fato_id, lancamento_id, maquininha, forma, dia_da_venda, dia_do_fato, bruto_centavos) VALUES ($1, 'devolucao', $2, $3, 'totem', 'credito', $4, $4, -2500)", [b.unidade, fim.pagamento, fim.lancamento, dia])),
      ).rejects.toThrow(/Não é uma venda no cartão que já entrou no financeiro/);
      return r;
    });

    // A trava da regra entre duas conexões: a versão nova gravando (transação aberta) faz o worker esperar; o previsto que ele
    // calculou ANTES da trava (na mesma instrução) é recusado depois que a versão entra; calculado depois, entra.
    const t = (await q<{ id: number }>("SELECT id FROM fin_taxa WHERE unidade_id = $1", [b.unidade]))[0]!.id;
    const comoGestao = new globalThis.URL(URL);
    comoGestao.searchParams.set("options", "-c role=erp_app");
    const gestao = new pg.Client({ connectionString: comoGestao.href });
    await gestao.connect();
    try {
      await gestao.query("BEGIN");
      await gestao.query("INSERT INTO fin_taxa_versao (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, motivo, chave, por) VALUES ($1, 2, 'Fictícia', 3000, 5, '2020-01-01', 'Contrato novo', $2, $3)", [t, `m229-${randomUUID()}`, b.pessoa]);
      const velho = comoPapel("erp_worker", (x) => receber(x, outroFato));
      await new Promise((r) => setTimeout(r, 600));
      await gestao.query("COMMIT");
      await expect(velho).rejects.toThrow(/o que vale agora pela taxa cadastrada/);
    } finally {
      await gestao.end();
    }
    await comoPapel("erp_worker", async (x) => {
      const r2 = await receber(x, outroFato);
      expect((await x.query("SELECT taxa_versao, taxa_centavos::int AS t, liquido_centavos::int AS l FROM fin_recebivel_previsto WHERE recebivel_id = $1", [r2])).rows).toEqual([{ taxa_versao: 2, t: 39, l: 1261 }]);
      // O que já tinha previsto com a versão 1: o seguinte, com motivo, com a versão 2 (2500 × 3% = 75).
      await recalcular(x, r1, 2);
      expect((await x.query("SELECT versao, taxa_versao, taxa_centavos::int AS t, motivo FROM fin_recebivel_previsto WHERE recebivel_id = $1 ORDER BY versao", [r1])).rows).toEqual([
        { versao: 1, taxa_versao: 1, t: 50, motivo: null },
        { versao: 2, taxa_versao: 2, t: 75, motivo: "A taxa mudou no teste." },
      ]);
      // As tentativas e os avisos aceitam a origem nova.
      await x.query("INSERT INTO fin_automatico_tentativa (origem, alvo, erro) VALUES ('recebivel', $1, 'erro de teste')", [fim.lancamento]);
      expect((await x.query("SELECT fin_recebivel_pendentes($1) AS n", [fim.lancamento])).rows[0]).toEqual({ n: 0 });
    });
    // A regra da bandeira vale antes da de todas; no mesmo "vale a partir de", a versão mais nova.
    const cx = await taxa(c, b, { maquininha: "caixa", forma: "debito", milesimos: 1000, prazo: 1, desde: "2020-01-01" });
    const elo = await taxa(c, b, { maquininha: "caixa", forma: "debito", bandeira: "Elo", milesimos: 500, prazo: 2, desde: "2026-01-01" });
    const doDia = async (bandeira: string | null, d: string) => (await q<{ taxa_id: number; versao: number }>("SELECT * FROM fin_taxa_do_dia($1, 'caixa', 'debito', $2, $3)", [b.unidade, bandeira, d]))[0] ?? null;
    expect(await doDia("Elo", "2026-01-01")).toEqual({ taxa_id: elo, versao: 1 });
    expect(await doDia("Elo", "2025-12-31")).toEqual({ taxa_id: cx, versao: 1 });
    expect(await doDia("Visa", "2026-06-01")).toEqual({ taxa_id: cx, versao: 1 });
    expect(await doDia(null, "2019-12-31")).toBeNull();
    // A da bandeira vale antes mesmo quando a de todas tem um "vale a partir de" mais recente.
    const credito = await taxa(c, b, { maquininha: "caixa", forma: "credito", milesimos: 3000, prazo: 30, desde: "2025-01-01" });
    const hiper = await taxa(c, b, { maquininha: "caixa", forma: "credito", bandeira: "Hipercard", milesimos: 3500, prazo: 30, desde: "2021-01-01" });
    const doCredito = async (bandeira: string, d: string) => (await q<{ taxa_id: number; versao: number }>("SELECT * FROM fin_taxa_do_dia($1, 'caixa', 'credito', $2, $3)", [b.unidade, bandeira, d]))[0] ?? null;
    expect(await doCredito("Hipercard", "2026-06-01")).toEqual({ taxa_id: hiper, versao: 1 });
    expect(await doCredito("Visa", "2026-06-01")).toEqual({ taxa_id: credito, versao: 1 });
    expect(await doCredito("Visa", "2024-12-31")).toBeNull();
    // Nada muda nem se apaga.
    for (const [tabela, coluna] of [["fin_taxa", "bandeira = 'Visa'"], ["fin_taxa_versao", "taxa_milesimos = 1"], ["fin_recebivel", "bruto_centavos = 1"], ["fin_recebivel_previsto", "taxa_centavos = 1"], ["fin_recebivel_inicio", "desde = now()"]] as const) {
      await expect(q(`DELETE FROM ${tabela}`), tabela).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(q(`UPDATE ${tabela} SET ${coluna}`), tabela).rejects.toThrow(/não pode ser alterado nem apagado/);
    }
  });

  it("os avisos saem sozinhos quando nada mais falta do lançamento", { timeout: 60_000 }, async () => {
    const b = await base();
    const f = await cartaoNoFinanceiro(b, { em: await ontemAs("09:00"), valor: 4100 });
    const aviso = async (tipo: string) => {
      const id = (await q<{ id: string }>("INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, expira_em) VALUES ($1, '{dono}', $2, 'teste', 'alerta', now() + interval '1 day') RETURNING id::text AS id", [b.unidade, `fin.recebivel.${tipo}`]))[0]!.id;
      await q("INSERT INTO fin_automatico_aviso (origem, alvo, tipo, aviso_id) VALUES ('recebivel', $1, $2, $3)", [f.lancamento, tipo, id]);
      return id;
    };
    const demora = await aviso("demora");
    const resolvido = async (id: string) => (await q<{ r: Date | null }>("SELECT fin_recebivel_aviso_resolvido_em($1) AS r", [id]))[0]!.r;
    expect(await resolvido(demora)).toBeNull();
    const falha = await aviso("falha");
    expect(await resolvido(demora)).not.toBeNull();
    expect(await resolvido(falha)).toBeNull();
    expect(await q("SELECT fin_recebivel_pendentes($1) AS n", [f.lancamento])).toEqual([{ n: 1 }]);
    await receber(c, f);
    expect(await resolvido(falha)).not.toBeNull();
  });

  it("a volta é recusada com dados", { timeout: 60_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0229 não volta/);
    expect(await existe("fin_recebivel")).toBe(true);
  });

  it("num banco sem dados, uma taxa gravada ao mesmo tempo faz a volta esperar e ser recusada", { timeout: 120_000 }, async () => {
    await recomecar();
    const b = await base();
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      const t = (await outra.query<{ id: number }>("INSERT INTO fin_taxa (unidade_id, maquininha, forma, criado_por) VALUES ($1, 'caixa', 'credito', $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
      await outra.query("INSERT INTO fin_taxa_versao (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, chave, por) VALUES ($1, 1, 'Fictícia', 1, 1, '2020-01-01', $2, $3)", [t, `m229-${randomUUID()}`, b.pessoa]);
      const volta = reverterUltima(URL, calado);
      await new Promise((r) => setTimeout(r, 700));
      await outra.query("COMMIT");
      await expect(volta).rejects.toThrow(/A 0229 não volta/);
    } finally {
      await outra.end();
    }
    expect(await existe("fin_recebivel")).toBe(true);
  });
});
