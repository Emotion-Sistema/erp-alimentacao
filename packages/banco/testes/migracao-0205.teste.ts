/**
 * Migração 0205 (aviso de vencimento das contas a pagar; E30 PR 5b, H23, decisão 0079), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim. Ida e volta sem dados; um aviso por conta por dia (a chave); tipo, parcela e falta
 * conferidos; nada muda nem se apaga; só o worker grava a marca (por coluna, sem a hora) e a gestão só lê; a volta recusada
 * com aviso registrado. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0205");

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

/** Uma conta a pagar fictícia (uma parcela) e um aviso. */
async function base(): Promise<{ conta: number; aviso: number; unidade: number }> {
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M205', 'M205') RETURNING id"))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M205') RETURNING id", [empresa]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m205.financeiro', 'm205.financeiro', 'x') RETURNING id"))[0]!.id;
  await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'financeiro', $2)", [pessoa, unidade]);
  // A conta com a versão e a parcela na mesma transação (o gatilho adiado da 0197 exige a versão).
  const energia = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'"))[0]!.id;
  await q("BEGIN");
  const conta = (await q<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [unidade, pessoa]))[0]!.id;
  const v = (
    await q<{ id: string }>(
      "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Conta M205', '2026-12-01', 100, 1, 'm205-chave-do-envio-1', $3) RETURNING id",
      [conta, energia, pessoa],
    )
  )[0]!.id;
  await q("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', 100)", [v]);
  await q("COMMIT");
  const aviso = (await q<{ id: string }>("INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em) VALUES ($1, '{financeiro}', 'fin.conta_pagar.atrasada', 'M205', 'urgente', 'alerta', now() + interval '1 day') RETURNING id", [unidade]))[0]!.id;
  return { conta, aviso: Number(aviso), unidade };
}
/** Uma marca, com um aviso novo (uma marca por aviso: UNIQUE, revisão do PR 765, N4). */
const marcar = async (x: { query: pg.Client["query"] } | pg.Client, b: { conta: number; aviso: number; unidade: number }, dia: string, extra: { tipo?: string; falta?: number; parcela?: number; aviso?: number } = {}) => {
  const aviso =
    extra.aviso ??
    Number((await q<{ id: string }>("INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em) VALUES ($1, '{financeiro}', 'fin.conta_pagar.atrasada', 'M205', 'urgente', 'alerta', now() + interval '1 day') RETURNING id", [b.unidade]))[0]!.id);
  return x.query("INSERT INTO fin_conta_pagar_aviso (conta_id, dia, tipo, versao, parcela, vencimento, falta_centavos, aviso_id) VALUES ($1, $2, $3, 1, $4, '2026-12-20', $5, $6)", [
    b.conta,
    dia,
    extra.tipo ?? "atrasada",
    extra.parcela ?? 1,
    extra.falta ?? 100,
    aviso,
  ]);
};

describe("migração 0205: aviso de vencimento das contas a pagar", () => {
  it("ida e volta sem dados", { timeout: 120_000 }, async () => {
    expect(await existe("fin_conta_pagar_aviso")).toBe(false);
    await ida();
    expect(await existe("fin_conta_pagar_aviso")).toBe(true);
    const funcao = async () => (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'fin_conta_pagar_aviso_resolvido_em'"))[0]!.n;
    expect(await funcao()).toBe(1);
    expect(await reverterUltima(URL, calado)).toBe("0205");
    expect(await existe("fin_conta_pagar_aviso")).toBe(false);
    expect(await funcao()).toBe(0);
    await ida();
  });

  it("um por conta por dia; tipo, parcela e falta conferidos; nada muda nem se apaga; só o worker grava", { timeout: 60_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    await comoPapel("erp_worker", async (x) => {
      await marcar(x, b, "2026-12-21", { aviso: b.aviso });
      await expect(marcar(x, b, "2026-12-21", { tipo: "vence_amanha" })).rejects.toThrow(/fin_conta_pagar_aviso_pkey/);
      await marcar(x, b, "2026-12-22");
      // Uma marca por aviso (N4): o mesmo aviso em outro dia é recusado.
      await expect(marcar(x, b, "2026-12-26", { aviso: b.aviso })).rejects.toThrow(/fin_conta_pagar_aviso_aviso_id_key/);
      await marcar(x, b, "2026-12-23", { tipo: "vence_hoje" });
      await expect(marcar(x, b, "2026-12-24", { tipo: "vence_ontem" })).rejects.toThrow(/check/);
      await expect(marcar(x, b, "2026-12-23", { falta: 0 })).rejects.toThrow(/check/);
      await expect(marcar(x, b, "2026-12-23", { parcela: 0 })).rejects.toThrow(/check/);
      await expect(
        x.query("INSERT INTO fin_conta_pagar_aviso (conta_id, dia, tipo, versao, parcela, vencimento, falta_centavos, aviso_id, em) VALUES ($1, '2026-12-24', 'atrasada', 1, 1, '2026-12-20', 1, $2, now())", [b.conta, b.aviso]),
      ).rejects.toThrow(/permission denied/);
      await expect(x.query("UPDATE fin_conta_pagar_aviso SET tipo = 'atrasada'")).rejects.toThrow(/permission denied/);
    });
    await comoPapel("erp_app", async (x) => {
      expect((await x.query("SELECT 1 FROM fin_conta_pagar_aviso")).rows).toHaveLength(3);
      await expect(marcar(x, b, "2026-12-25")).rejects.toThrow(/permission denied/);
    });
    await expect(q("UPDATE fin_conta_pagar_aviso SET tipo = 'vence_amanha'")).rejects.toThrow(/não pode ser alterado nem apagado/);
    await expect(q("DELETE FROM fin_conta_pagar_aviso")).rejects.toThrow(/não pode ser alterado nem apagado/);
  });

  it("com aviso registrado, a volta é recusada; sem, volta", { timeout: 120_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0205 não volta/);
    expect(await existe("fin_conta_pagar_aviso")).toBe(true);
    await recomecar();
    expect(await reverterUltima(URL, calado)).toBe("0205");
    await ida();
  });
});
