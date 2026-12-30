/**
 * Migração 0220 (o movimento dos sócios; E30 PR 9, decisão 0079), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim. Ida e volta sem dados; a lista de quem vê é a do aplicativo; as regras por SQL direto (quem lança, o sócio
 * é sócio, a conta da loja e ativa, o dia, por onde o dinheiro passou, só o aporte paga conta a pagar, o estorno uma vez);
 * quem grava o quê (o worker nem lê); nada muda nem se apaga; a volta recusada com dados. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { CARGOS, pode } from "../../dominio/src/permissoes";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida } = bancoDaMigracao("0220");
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
async function base() {
  const s = ++n;
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M220') RETURNING id", [`Empresa M220 ${s}`]))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M220 ${s}`]))[0]!.id;
  const pessoas: Record<string, number> = {};
  for (const cargo of CARGOS) {
    const id = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m220.${s}.${cargo}`]))[0]!.id;
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [id, cargo, unidade]);
    pessoas[cargo] = id;
  }
  const conta = (await q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES ($1, 'banco', $2, $3, $3) RETURNING id", [unidade, `Banco M220 ${s}`, pessoas.dono]))[0]!.id;
  return { unidade, pessoas, conta };
}
type Base = Awaited<ReturnType<typeof base>>;
const lancar = (x: pg.Client, b: Base, o: Record<string, unknown> = {}) => {
  const v = { socio: b.pessoas.dono, tipo: "aporte", valor: 1000, dia: "2026-01-01", conta: b.conta, pagar: null, por: b.pessoas.gerente_geral, ...o };
  return x.query(
    "INSERT INTO fin_socio_movimento (unidade_id, socio_id, tipo, valor_centavos, dia, conta_financeira_id, conta_pagar_id, descricao, chave, por) VALUES ($1, $2, $3, $4, $5, $6, $7, 'Movimento M220', $8, $9) RETURNING id",
    [b.unidade, v.socio, v.tipo, v.valor, v.dia, v.conta, v.pagar, `m220-${++n}-chave-movimento`, v.por],
  );
};

describe("migração 0220: o movimento dos sócios", () => {
  it("ida e volta sem dados", { timeout: 120_000 }, async () => {
    expect(await existe("fin_socio_movimento")).toBe(false);
    await ida();
    expect(await existe("fin_socio_movimento")).toBe(true);
    expect(await existe("fin_socio_movimento_estorno")).toBe(true);
    expect(await reverterUltima(URL, calado)).toBe("0220");
    expect(await existe("fin_socio_movimento")).toBe(false);
    await ida();
  });

  it("a lista de quem vê no banco é a do aplicativo (financeiro.socios)", { timeout: 60_000 }, async () => {
    const b = await base();
    const noBanco = [];
    for (const cargo of CARGOS) if ((await q<{ ok: boolean }>("SELECT fin_pode_ver_socios($1, $2) AS ok", [b.pessoas[cargo], b.unidade]))[0]!.ok) noBanco.push(cargo);
    expect(noBanco).toEqual(CARGOS.filter((cargo) => pode(cargo, "financeiro.socios")));
    expect(new Set(noBanco)).toEqual(new Set(["dono", "gerente_geral", "programador"]));
  });

  it("regras por SQL direto e quem grava o quê", { timeout: 90_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    await comoPapel("erp_app", async (x) => {
      const id = (await lancar(x, b)).rows[0]!.id as number;
      await expect(lancar(x, b, { por: b.pessoas.administrador })).rejects.toThrow(/Só os sócios lançam/);
      await expect(lancar(x, b, { por: b.pessoas.financeiro })).rejects.toThrow(/Só os sócios lançam/);
      await expect(lancar(x, b, { socio: b.pessoas.administrador })).rejects.toThrow(/sócio da loja/);
      await expect(lancar(x, b, { dia: "2999-01-01" })).rejects.toThrow(/depois de hoje/);
      await expect(lancar(x, b, { tipo: "retirada", conta: null })).rejects.toThrow(/fin_socio_movimento_por_onde/);
      await expect(lancar(x, b, { conta: 999999 })).rejects.toThrow();
      // O estorno: com o cargo, uma vez só.
      await expect(x.query("INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES ($1, 'Errado', $2)", [id, b.pessoas.financeiro])).rejects.toThrow(/Só os sócios desfazem/);
      await x.query("INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES ($1, 'Errado', $2)", [id, b.pessoas.dono]);
      await expect(x.query("INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES ($1, 'De novo', $2)", [id, b.pessoas.dono])).rejects.toThrow(/fin_socio_movimento_estorno_pkey/);
      // Nada muda nem se apaga.
      await expect(x.query("UPDATE fin_socio_movimento SET valor_centavos = 1 WHERE id = $1", [id])).rejects.toThrow();
      await expect(q("DELETE FROM fin_socio_movimento WHERE id = $1", [id])).rejects.toThrow();
      await expect(q("DELETE FROM fin_socio_movimento_estorno WHERE movimento_id = $1", [id])).rejects.toThrow();
    });
    // O worker só lê qual conta o sócio pagou e quem (os avisos, D58 e revisão do PR 775): nunca o valor, o dia nem a descrição.
    await comoPapel("erp_worker", async (x) => {
      await x.query("SELECT id, conta_pagar_id, socio_id, em FROM fin_socio_movimento");
      for (const coluna of ["valor_centavos", "dia", "descricao", "conta_financeira_id"])
        await expect(x.query(`SELECT ${coluna} FROM fin_socio_movimento`), coluna).rejects.toThrow(/permission denied/);
      await expect(x.query("SELECT motivo FROM fin_socio_movimento_estorno")).rejects.toThrow(/permission denied/);
    });
  });

  it("a volta é recusada com movimento lançado", { timeout: 60_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0220 não volta/);
    expect(await existe("fin_socio_movimento")).toBe(true);
  });
});
