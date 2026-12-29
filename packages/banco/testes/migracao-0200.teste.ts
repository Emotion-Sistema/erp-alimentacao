/**
 * Migração 0200 (contas a pagar, aprovar; E30 PR 3, decisão 0079), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim. Ida e volta sem dados (o índice do boleto vai e volta junto); as regras por SQL direto, como a gestão
 * (erp_app): só quem tem cargo de sócio (ou de programador, P1 respondida: "Programador aprova") aprova, quem lançou ou mudou não aprova, a versão
 * aprovada é a que vale, conta cancelada não se aprova, uma aprovação por versão, nada muda nem se apaga, só READ COMMITTED;
 * a lista de cargos do banco é a mesma do aplicativo; a gestão grava por coluna e o worker só lê; a volta recusada com
 * aprovação. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { CARGOS, pode } from "../../dominio/src/permissoes";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0200");

let n = 0;
const chave = () => `m200-chave-do-envio-${++n}`;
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

/** Uma loja, a pessoa que lança (cargo financeiro) e uma pessoa por cargo, todas na loja. */
async function base() {
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M200', 'M200') RETURNING id"))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M200') RETURNING id", [empresa]))[0]!.id;
  const pessoas: Record<string, number> = {};
  for (const cargo of CARGOS) {
    pessoas[cargo] = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $2, 'x') RETURNING id", [`m200.${cargo}`, `Pessoa M200 ${cargo}`]))[0]!.id;
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [pessoas[cargo], cargo, unidade]);
  }
  const energia = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'"))[0]!.id;
  return { unidade, pessoas, energia };
}

/** Lança uma conta (uma transação) em nome de `por` e devolve o número dela. */
async function lancar(x: pg.Client, b: Awaited<ReturnType<typeof base>>, por: number): Promise<number> {
  await x.query("BEGIN");
  const conta = (await x.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, por])).rows[0]!.id;
  await versao(x, b, conta, 1, por);
  await x.query("COMMIT");
  return conta;
}
async function versao(x: pg.Client, b: Awaited<ReturnType<typeof base>>, conta: number, v: number, por: number) {
  const id = (
    await x.query<{ id: string }>(
      "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) VALUES ($1, $2, $3, 'Conta M200', '2026-12-01', 1000, 1, $4, $5, $6) RETURNING id",
      [conta, v, b.energia, v > 1 ? "Mudou" : null, chave(), por],
    )
  ).rows[0]!.id;
  await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', 1000)", [id]);
}
const aprovar = (x: pg.Client, conta: number, v: number, por: number) => x.query("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES ($1, $2, $3)", [conta, v, por]);

describe("migração 0200: aprovar a conta a pagar", () => {
  it("ida e volta sem dados (a tabela, as regras e o índice do boleto); ida de novo", { timeout: 120_000 }, async () => {
    expect(await existe("fin_conta_pagar_aprovacao")).toBe(false);
    await ida();
    expect(await existe("fin_conta_pagar_aprovacao")).toBe(true);
    expect(await q("SELECT indexdef FROM pg_indexes WHERE indexname = 'fin_conta_pagar_parcela_boleto'")).toEqual([
      { indexdef: "CREATE INDEX fin_conta_pagar_parcela_boleto ON public.fin_conta_pagar_parcela USING btree (linha_digitavel) WHERE (linha_digitavel IS NOT NULL)" },
    ]);
    expect(await reverterUltima(URL, calado)).toBe("0200");
    expect(await existe("fin_conta_pagar_aprovacao")).toBe(false);
    expect(await existe("fin_conta_pagar_parcela_boleto")).toBe(false);
    expect(await q("SELECT count(*)::int AS n FROM pg_proc WHERE proname IN ('fin_pode_aprovar_conta', 'fin_conta_pagar_aprovacao_regra')")).toEqual([{ n: 0 }]);
    await ida();
    expect(await existe("fin_conta_pagar_parcela_boleto")).toBe(true);
  });

  it("a lista de cargos do banco é a mesma do aplicativo (financeiro.contas_pagar_aprovar)", { timeout: 60_000 }, async () => {
    const b = await base();
    const noBanco = [];
    for (const cargo of CARGOS) if ((await q<{ ok: boolean }>("SELECT fin_pode_aprovar_conta($1, $2) AS ok", [b.pessoas[cargo], b.unidade]))[0]!.ok) noBanco.push(cargo);
    expect(noBanco).toEqual(CARGOS.filter((cargo) => pode(cargo, "financeiro.contas_pagar_aprovar")));
    expect(noBanco).toEqual(["dono", "gerente_geral", "programador"]);
    // Cargo removido não vale; cargo de outra loja também não.
    const ex = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m200.ex', 'Ex-sócio M200', 'x') RETURNING id"))[0]!.id;
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'dono', $2)", [ex, b.unidade]);
    expect((await q<{ ok: boolean }>("SELECT fin_pode_aprovar_conta($1, $2) AS ok", [ex, b.unidade]))[0]!.ok).toBe(true);
    await q("UPDATE usuario_perfil SET removido_em = now(), removido_por = $1 WHERE usuario_id = $1", [ex]);
    expect((await q<{ ok: boolean }>("SELECT fin_pode_aprovar_conta($1, $2) AS ok", [ex, b.unidade]))[0]!.ok).toBe(false);
    expect((await q<{ ok: boolean }>("SELECT fin_pode_aprovar_conta($1, $2) AS ok", [b.pessoas.gerente_geral, b.unidade + 1000]))[0]!.ok).toBe(false);
  });

  it("regras por SQL direto, como a gestão: cargo, quem lançou ou mudou, versão que vale, cancelada, uma por versão, isolamento, nada se apaga", { timeout: 60_000 }, async () => {
    await c.query(PERMISSOES_DAS_TABELAS);
    const b = (await q<{ unidade: number }>("SELECT max(id) AS unidade FROM unidade"))[0]!;
    const p = Object.fromEntries((await q<{ login: string; id: number }>("SELECT login, id FROM usuario WHERE login LIKE 'm200.%' AND login <> 'm200.ex'")).map((x) => [x.login.slice(5), x.id]));
    const energia = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'"))[0]!.id;
    const loja = { unidade: b.unidade, pessoas: p, energia };
    await comoPapel("erp_app", async (x) => {
      const conta = await lancar(x, loja, p.financeiro!);
      // Sem cargo de sócio (o administrador, o financeiro): recusado.
      await expect(aprovar(x, conta, 1, p.administrador!)).rejects.toThrow(/Só os sócios aprovam/);
      await expect(aprovar(x, conta, 1, p.financeiro!)).rejects.toThrow(/Só os sócios aprovam/);
      // Versão que não vale.
      await expect(aprovar(x, conta, 2, p.gerente_geral!)).rejects.toThrow(/A conta mudou/);
      await aprovar(x, conta, 1, p.gerente_geral!);
      await expect(aprovar(x, conta, 1, p.dono!)).rejects.toThrow(/fin_conta_pagar_aprovacao_uma/);
      // Quem criou a conta não aprova; quem gravou a versão que vale também não.
      const doSocio = await lancar(x, loja, p.dono!);
      await expect(aprovar(x, doSocio, 1, p.dono!)).rejects.toThrow(/Quem lançou ou mudou/);
      await x.query("BEGIN");
      await versao(x, loja, conta, 2, p.programador!);
      await x.query("COMMIT");
      await expect(aprovar(x, conta, 2, p.programador!)).rejects.toThrow(/Quem lançou ou mudou/);
      await aprovar(x, conta, 2, p.dono!);
      // L2 (revisão do PR 736): quem gravou QUALQUER versão não aprova, mesmo que outra pessoa mexa depois.
      const tres = await lancar(x, loja, p.financeiro!);
      for (const [v, por] of [[2, p.dono!], [3, p.financeiro!]] as const) {
        await x.query("BEGIN");
        await versao(x, loja, tres, v, por);
        await x.query("COMMIT");
      }
      await expect(aprovar(x, tres, 3, p.dono!)).rejects.toThrow(/Quem lançou ou mudou/);
      await aprovar(x, tres, 3, p.gerente_geral!);
      // Cancelada não se aprova.
      const cancelada = await lancar(x, loja, p.financeiro!);
      await x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Em dobro', $2)", [cancelada, p.financeiro]);
      await expect(aprovar(x, cancelada, 1, p.dono!)).rejects.toThrow(/cancelada/);
      // Só READ COMMITTED.
      const outra = await lancar(x, loja, p.financeiro!);
      for (const nivel of ["REPEATABLE READ", "SERIALIZABLE"]) {
        await x.query(`BEGIN ISOLATION LEVEL ${nivel}`);
        await expect(aprovar(x, outra, 1, p.dono!)).rejects.toThrow(/READ COMMITTED/);
        await x.query("ROLLBACK");
      }
      // Nada muda nem se apaga; a gestão não escolhe o número nem a hora.
      await expect(x.query("UPDATE fin_conta_pagar_aprovacao SET versao = 2 WHERE conta_id = $1", [conta])).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(x.query("DELETE FROM fin_conta_pagar_aprovacao WHERE conta_id = $1", [conta])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por, em) VALUES ($1, 1, $2, now())", [outra, p.dono])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conta_pagar_aprovacao (id, conta_id, versao, por) OVERRIDING SYSTEM VALUE VALUES (999999, $1, 1, $2)", [outra, p.dono])).rejects.toThrow(/permission denied/);
    });
    await comoPapel("erp_worker", async (x) => {
      expect((await x.query("SELECT 1 FROM fin_conta_pagar_aprovacao LIMIT 1")).rows).toHaveLength(1);
      await expect(x.query("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES (1, 1, 1)")).rejects.toThrow(/permission denied/);
    });
    await expect(q("DELETE FROM fin_conta_pagar_aprovacao")).rejects.toThrow(/não pode ser alterado nem apagado/);
  });

  it("L3 (caminho do banco): a aprovação por SQL espera a mudança aberta noutra conexão (a conta travada) e é recusada", { timeout: 60_000 }, async () => {
    await c.query(PERMISSOES_DAS_TABELAS);
    const b = (await q<{ unidade: number }>("SELECT max(id) AS unidade FROM unidade"))[0]!;
    const p = Object.fromEntries((await q<{ login: string; id: number }>("SELECT login, id FROM usuario WHERE login LIKE 'm200.%' AND login <> 'm200.ex'")).map((x) => [x.login.slice(5), x.id]));
    const energia = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'"))[0]!.id;
    const loja = { unidade: b.unidade, pessoas: p, energia };
    await comoPapel("erp_app", async (muda) => {
      await comoPapel("erp_app", async (aprova) => {
        const conta = await lancar(muda, loja, p.financeiro!);
        await muda.query("BEGIN");
        await versao(muda, loja, conta, 2, p.administrador!);
        const pid = (await aprova.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
        const r = aprovar(aprova, conta, 1, p.dono!).then(
          () => "aprovou",
          (e: Error) => e.message,
        );
        let esperando = false;
        for (let i = 0; i < 200 && !esperando; i++) {
          esperando = (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'", [pid]))[0]!.n === 1;
          if (!esperando) await new Promise((x) => setTimeout(x, 25));
        }
        await muda.query("COMMIT");
        expect(esperando).toBe(true);
        expect(await r).toMatch(/A conta mudou/);
        expect(await q("SELECT count(*)::int AS n FROM fin_conta_pagar_aprovacao WHERE conta_id = $1", [conta])).toEqual([{ n: 0 }]);
      });
    });
  });

  it("com aprovação, a volta é recusada; sem, volta (o índice sai junto)", { timeout: 120_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0200 não volta/);
    expect(await existe("fin_conta_pagar_aprovacao")).toBe(true);
    await recomecar();
    expect(await reverterUltima(URL, calado)).toBe("0200");
    expect(await existe("fin_conta_pagar_parcela_boleto")).toBe(false);
    await ida();
  });
});
