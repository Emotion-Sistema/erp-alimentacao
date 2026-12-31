/**
 * Migração 0230 (o resumo do dia das contas a pagar; E30, decisão 0079, D86 a D89), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim. Ida e volta sem dados, com a volta EXATA (o retrato do banco inteiro igual ao de antes); um resumo por
 * loja por dia (a chave) e um por aviso; os CHECK; nada muda nem se apaga; só o worker grava (por coluna, sem a hora) e a gestão
 * só lê; as pendências do dia; a volta recusada com resumo registrado (também com um gravado ao mesmo tempo). Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";
import { retratoDoBanco } from "./retrato";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0230");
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
/** Uma loja e uma pessoa fictícias. */
async function base(): Promise<{ unidade: number; pessoa: number }> {
  const s = ++n;
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M230') RETURNING id", [`Empresa M230 ${s} ${randomUUID()}`]))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M230 ${s}`]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m230.${s}.${randomUUID().slice(0, 6)}`]))[0]!.id;
  return { unidade, pessoa };
}
const novoAviso = async (unidade: number) =>
  Number((await q<{ id: string }>("INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em) VALUES ($1, '{financeiro}', 'fin.conta_pagar.resumo', 'M230', 'urgente', 'alerta', now() + interval '1 day') RETURNING id", [unidade]))[0]!.id);
/** Uma conta a pagar fictícia com as parcelas dadas (a versão e as parcelas na mesma transação: o gatilho adiado da 0197). */
async function conta(b: { unidade: number; pessoa: number }, parcelas: { vencimento: string; valor: number }[]): Promise<number> {
  const energia = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'"))[0]!.id;
  const total = parcelas.reduce((s, p) => s + p.valor, 0);
  await q("BEGIN");
  try {
    const id = (await q<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, b.pessoa]))[0]!.id;
    const v = (
      await q<{ id: string }>(
        "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Conta M230', '2026-12-01', $3, $4, $5, $6) RETURNING id",
        [id, energia, total, parcelas.length, `m230-${randomUUID()}`, b.pessoa],
      )
    )[0]!.id;
    for (const [i, p] of parcelas.entries()) await q("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, $2, $3, $4)", [v, i + 1, p.vencimento, p.valor]);
    await q("COMMIT");
    return id;
  } catch (e) {
    await q("ROLLBACK");
    throw e;
  }
}
const marcar = (x: Pick<pg.Client, "query">, unidade: number, dia: string, aviso: number, extra: { atrasadas?: number; hoje?: number; falta?: number } = {}) =>
  x.query("INSERT INTO fin_conta_pagar_resumo (unidade_id, dia, atrasadas, vencem_hoje, falta_centavos, aviso_id) VALUES ($1, $2, $3, $4, $5, $6)", [
    unidade,
    dia,
    extra.atrasadas ?? 1,
    extra.hoje ?? 0,
    extra.falta ?? 100,
    aviso,
  ]);

describe("migração 0230: o resumo do dia das contas a pagar", () => {
  it("ida e volta sem dados: a volta deixa o banco exatamente como antes", { timeout: 180_000 }, async () => {
    expect(await existe("fin_conta_pagar_resumo")).toBe(false);
    const antes = await retratoDoBanco(URL);
    await ida();
    expect(await existe("fin_conta_pagar_resumo")).toBe(true);
    const funcoes = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc WHERE proname IN ('fin_conta_pagar_pendencias', 'fin_conta_pagar_resumo_resolvido_em')"))[0]!.n;
    expect(await funcoes()).toBe(2);
    expect(await reverterUltima(URL, calado)).toBe("0230");
    expect(await retratoDoBanco(URL)).toEqual(antes);
    expect(await funcoes()).toBe(0);
    await ida();
  });

  it("as pendências do dia: atrasadas, de hoje (a conta com as duas conta uma vez, como atrasada) e o total; o resto não entra", { timeout: 60_000 }, async () => {
    const b = await base();
    const pend = async (dia: string) => (await q<{ atrasadas: number; vencem_hoje: number; falta: string }>("SELECT atrasadas, vencem_hoje, falta_centavos::text AS falta FROM fin_conta_pagar_pendencias($1, $2)", [b.unidade, dia]))[0];
    expect(await pend("2026-12-20")).toEqual({ atrasadas: 0, vencem_hoje: 0, falta: "0" });
    await conta(b, [{ vencimento: "2026-12-18", valor: 1_000 }]);
    await conta(b, [{ vencimento: "2026-12-20", valor: 200 }]);
    await conta(b, [
      { vencimento: "2026-12-19", valor: 30 },
      { vencimento: "2026-12-20", valor: 4 },
      { vencimento: "2026-12-21", valor: 50_000 },
    ]);
    const cancelada = await conta(b, [{ vencimento: "2026-12-19", valor: 7_000 }]);
    await q("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Lançada em dobro', $2)", [cancelada, b.pessoa]);
    expect(await pend("2026-12-20")).toEqual({ atrasadas: 2, vencem_hoje: 1, falta: "1234" });
    // Na véspera, só a primeira está atrasada e a de 19 vence no dia.
    expect(await pend("2026-12-19")).toEqual({ atrasadas: 1, vencem_hoje: 1, falta: "1030" });
    // Outra loja não entra.
    const outra = await base();
    expect((await q("SELECT * FROM fin_conta_pagar_pendencias($1, '2026-12-20')", [outra.unidade]))[0]).toEqual({ atrasadas: 0, vencem_hoje: 0, falta_centavos: "0" });
  });

  it("um por loja por dia e um por aviso; os CHECK; nada muda nem se apaga; só o worker grava, por coluna, e a gestão só lê", { timeout: 60_000 }, async () => {
    const b = await base();
    const outra = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const a1 = await novoAviso(b.unidade);
    await comoPapel("erp_worker", async (x) => {
      await marcar(x, b.unidade, "2026-12-21", a1);
      await expect(marcar(x, b.unidade, "2026-12-21", await novoAviso(b.unidade))).rejects.toThrow(/fin_conta_pagar_resumo_pkey/);
      await expect(marcar(x, b.unidade, "2026-12-22", a1)).rejects.toThrow(/fin_conta_pagar_resumo_aviso_id_key/);
      // Outra loja no mesmo dia: pode.
      await marcar(x, outra.unidade, "2026-12-21", await novoAviso(outra.unidade));
      await expect(marcar(x, b.unidade, "2026-12-23", await novoAviso(b.unidade), { atrasadas: 0, hoje: 0 })).rejects.toThrow(/check/);
      await expect(marcar(x, b.unidade, "2026-12-23", await novoAviso(b.unidade), { atrasadas: -1, hoje: 2 })).rejects.toThrow(/check/);
      await expect(marcar(x, b.unidade, "2026-12-23", await novoAviso(b.unidade), { falta: 0 })).rejects.toThrow(/check/);
      await marcar(x, b.unidade, "2026-12-23", await novoAviso(b.unidade), { atrasadas: 0, hoje: 3 });
      await expect(
        x.query("INSERT INTO fin_conta_pagar_resumo (unidade_id, dia, atrasadas, vencem_hoje, falta_centavos, aviso_id, em) VALUES ($1, '2026-12-24', 1, 0, 1, $2, now())", [b.unidade, await novoAviso(b.unidade)]),
      ).rejects.toThrow(/permission denied/);
      await expect(x.query("UPDATE fin_conta_pagar_resumo SET atrasadas = 2")).rejects.toThrow(/permission denied/);
    });
    await comoPapel("erp_app", async (x) => {
      expect((await x.query("SELECT 1 FROM fin_conta_pagar_resumo WHERE unidade_id = $1", [b.unidade])).rows).toHaveLength(2);
      await expect(marcar(x, b.unidade, "2026-12-25", await novoAviso(b.unidade))).rejects.toThrow(/permission denied/);
    });
    await expect(q("UPDATE fin_conta_pagar_resumo SET atrasadas = 2")).rejects.toThrow(/não pode ser alterado nem apagado/);
    await expect(q("DELETE FROM fin_conta_pagar_resumo")).rejects.toThrow(/não pode ser alterado nem apagado/);
    await expect(q("TRUNCATE fin_conta_pagar_resumo")).rejects.toThrow(/não pode ser alterado nem apagado/);
  });

  it("resolvido: no fim do dia da loja; antes, só quando não resta nenhuma", { timeout: 60_000 }, async () => {
    const b = await base();
    const resolvido = async (aviso: number) => (await q<{ r: Date | null }>("SELECT fin_conta_pagar_resumo_resolvido_em($1) AS r", [aviso]))[0]!.r;
    const fuso = (await q<{ f: string }>("SELECT fuso_horario AS f FROM unidade WHERE id = $1", [b.unidade]))[0]!.f;
    // Um dia que já passou (com a conta ainda atrasada): resolvido na meia-noite seguinte, no fuso da loja.
    await conta(b, [{ vencimento: "2026-01-01", valor: 100 }]);
    const passado = await novoAviso(b.unidade);
    await marcar(c, b.unidade, "2026-01-02", passado);
    const fim = (await q<{ t: Date }>("SELECT ('2026-01-03'::timestamp AT TIME ZONE $1) AS t", [fuso]))[0]!.t;
    expect((await resolvido(passado))?.toISOString()).toBe(fim.toISOString());
    // O dia que terminou devolve o fim do dia SEM recalcular as pendências (revisão do PR 786, L2): mesmo com as contas daquele
    // dia todas canceladas antes do fim, às 9h, a resposta é a meia-noite (recalcular daria as 9h).
    const b2 = await base();
    const cancelada = await conta(b2, [{ vencimento: "2026-02-01", valor: 100 }]);
    await q("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por, em) VALUES ($1, 'Lançada em dobro', $2, ('2026-02-02 09:00'::timestamp AT TIME ZONE $3))", [cancelada, b2.pessoa, fuso]);
    const doDia = await novoAviso(b2.unidade);
    await q("INSERT INTO fin_conta_pagar_resumo (unidade_id, dia, atrasadas, vencem_hoje, falta_centavos, aviso_id, em) VALUES ($1, '2026-02-02', 1, 0, 100, $2, ('2026-02-02 08:00'::timestamp AT TIME ZONE $3))", [b2.unidade, doDia, fuso]);
    const fimDoDia = (await q<{ t: Date }>("SELECT ('2026-02-03'::timestamp AT TIME ZONE $1) AS t", [fuso]))[0]!.t;
    expect((await resolvido(doDia))?.toISOString()).toBe(fimDoDia.toISOString());
    // E o dia de hoje, com as contas canceladas: resolvido na hora do cancelamento (antes do fim do dia).
    const b3 = await base();
    const hojeDaLoja = (await q<{ d: string }>("SELECT to_char(now() AT TIME ZONE $1, 'YYYY-MM-DD') AS d", [fuso]))[0]!.d;
    const deHoje = await conta(b3, [{ vencimento: hojeDaLoja, valor: 100 }]);
    const aviso3 = await novoAviso(b3.unidade);
    await marcar(c, b3.unidade, hojeDaLoja, aviso3, { atrasadas: 0, hoje: 1 });
    expect(await resolvido(aviso3)).toBeNull();
    await q("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Lançada em dobro', $2)", [deHoje, b3.pessoa]);
    const r3 = await resolvido(aviso3);
    expect(r3).toBeInstanceOf(Date);
    expect(r3!.getTime()).toBeLessThan(Date.now() + 1_000);
    // Um dia que ainda vem (2099): pendente, nulo.
    const futuro = await novoAviso(b.unidade);
    await marcar(c, b.unidade, "2099-01-02", futuro);
    expect(await resolvido(futuro)).toBeNull();
  });

  it("com resumo registrado, a volta é recusada; sem, volta", { timeout: 120_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0230 não volta/);
    expect(await existe("fin_conta_pagar_resumo")).toBe(true);
    await recomecar();
    expect(await reverterUltima(URL, calado)).toBe("0230");
    await ida();
  });

  it("num banco sem dados, um resumo gravado ao mesmo tempo faz a volta esperar e ser recusada", { timeout: 120_000 }, async () => {
    await recomecar();
    const b = await base();
    const aviso = await novoAviso(b.unidade);
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await marcar(outra, b.unidade, "2026-12-21", aviso);
      const volta = reverterUltima(URL, calado);
      await new Promise((r) => setTimeout(r, 700));
      await outra.query("COMMIT");
      await expect(volta).rejects.toThrow(/A 0230 não volta/);
    } finally {
      await outra.end();
    }
    expect(await existe("fin_conta_pagar_resumo")).toBe(true);
  });
});
