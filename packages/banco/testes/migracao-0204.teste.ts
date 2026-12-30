/**
 * Migração 0204 (venda perdida, E33 PR 4, decisão 0081 seção 7), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim. Ida e volta sem dados; as regras do banco por SQL direto: o começo e o fim na hora de uma ronda da mesma
 * unidade, um período aberto por produto e canal, nada muda nem se apaga; a gestão só lê e o worker grava; a volta recusada
 * com um período gravado (também gravado ao mesmo tempo). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0204");

const TABELAS = ["produto_sem_venda", "produto_sem_venda_fim", "produto_sem_venda_ronda"];
const tabelas = async () =>
  (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);

async function comoPapel<T>(papel: string, fn: (x: pg.Client) => Promise<T>): Promise<T> {
  const u = new globalThis.URL(URL);
  if (papel) u.searchParams.set("options", `-c role=${papel}`);
  const x = new pg.Client({ connectionString: u.href });
  await x.connect();
  try {
    return await fn(x);
  } finally {
    await x.end();
  }
}

async function base() {
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M204', 'M204') RETURNING id"))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M204') RETURNING id", [empresa]))[0]!.id;
  const outra = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Outra M204') RETURNING id", [empresa]))[0]!.id;
  const categoria = (await q<{ id: number }>("INSERT INTO categoria (nome) VALUES ('Categoria M204') RETURNING id"))[0]!.id;
  const produto = (await q<{ id: number }>("INSERT INTO produto (nome, categoria_id, preco_centavos) VALUES ('Produto M204', $1, 1000) RETURNING id", [categoria]))[0]!.id;
  return { unidade, outra, produto };
}
const ronda = async (unidade: number) => (await q<{ id: string }>("INSERT INTO produto_sem_venda_ronda (unidade_id) VALUES ($1) RETURNING id::text", [unidade]))[0]!.id;
const abrir = (b: { unidade: number; produto: number }, r: string, canal = "loja") =>
  q<{ id: string }>("INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) SELECT $1, $2, $3, 'esgotado', id, em FROM produto_sem_venda_ronda WHERE id = $4 RETURNING id::text", [
    b.unidade,
    b.produto,
    canal,
    r,
  ]);

describe("migração 0204: o registro do \"sem venda\"", () => {
  it("ida e volta sem dados; ida de novo", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await reverterUltima(URL, calado)).toBe("0204");
    expect(await tabelas()).toEqual([]);
    expect(await q("SELECT proname FROM pg_proc WHERE proname LIKE 'produto_sem_venda%'")).toEqual([]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
  });

  it("regras por SQL direto: hora da ronda, um aberto por produto e canal, fim depois do começo e da mesma unidade, nada muda", { timeout: 60_000 }, async () => {
    const b = await base();
    const r1 = await ronda(b.unidade);
    // O começo fora da hora da ronda, ou com a ronda de outra unidade: recusado.
    await expect(
      q("INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) VALUES ($1, $2, 'loja', 'esgotado', $3, now() - interval '1 hour')", [b.unidade, b.produto, r1]),
    ).rejects.toThrow(/hora da ronda/);
    await expect(
      q("INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) SELECT $1, $2, 'loja', 'esgotado', id, em FROM produto_sem_venda_ronda WHERE id = $3", [b.outra, b.produto, r1]),
    ).rejects.toThrow(/hora da ronda/);
    // Canal e motivo fora da lista: recusados.
    await expect(abrir(b, r1, "ifood")).rejects.toThrow(/check/);
    const [s] = await abrir(b, r1);
    // Um aberto por produto, canal e unidade; outro canal pode.
    await expect(abrir(b, r1)).rejects.toThrow(/já está sem venda/);
    await abrir(b, r1, "delivery");
    // O fim: na hora de uma ronda da mesma unidade, uma vez só.
    const daOutra = await ronda(b.outra);
    await expect(q("INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) SELECT $1, 'voltou', id, em FROM produto_sem_venda_ronda WHERE id = $2", [s!.id, daOutra])).rejects.toThrow(/mesma unidade/);
    const r2 = await ronda(b.unidade);
    await expect(q("INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) VALUES ($1, 'voltou', $2, now() + interval '1 hour')", [s!.id, r2])).rejects.toThrow(/mesma unidade/);
    await q("INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) SELECT $1, 'voltou', id, em FROM produto_sem_venda_ronda WHERE id = $2", [s!.id, r2]);
    await expect(q("INSERT INTO produto_sem_venda_fim (sem_venda_id, motivo, ronda_id, em) SELECT $1, 'voltou', id, em FROM produto_sem_venda_ronda WHERE id = $2", [s!.id, r2])).rejects.toThrow(/duplicate key/);
    // Fechado, o mesmo produto e canal pode abrir de novo.
    await abrir(b, await ronda(b.unidade));
    // Nada muda nem se apaga.
    for (const t of TABELAS) {
      await expect(q(`DELETE FROM ${t}`)).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(q(`TRUNCATE ${t} CASCADE`)).rejects.toThrow(/não pode ser alterado nem apagado/);
    }
    await expect(q("UPDATE produto_sem_venda SET motivo = 'acabou'")).rejects.toThrow(/não pode ser alterado nem apagado/);
  });

  it("papéis: a gestão só lê; o worker grava (sem mudar nem apagar)", { timeout: 60_000 }, async () => {
    await c.query(PERMISSOES_DAS_TABELAS);
    for (const t of TABELAS) {
      const [p] = await q<{ app_ler: boolean; app_inserir: boolean; app_mudar: boolean; w_ler: boolean; w_inserir: boolean; w_apagar: boolean }>(
        `SELECT has_table_privilege('erp_app', $1, 'SELECT') AS app_ler, has_table_privilege('erp_app', $1, 'INSERT') AS app_inserir,
           has_table_privilege('erp_app', $1, 'UPDATE') AS app_mudar, has_table_privilege('erp_worker', $1, 'SELECT') AS w_ler,
           has_table_privilege('erp_worker', $1, 'INSERT') AS w_inserir, has_table_privilege('erp_worker', $1, 'DELETE') AS w_apagar`,
        [t],
      );
      expect(p, t).toEqual({ app_ler: true, app_inserir: false, app_mudar: false, w_ler: true, w_inserir: true, w_apagar: false });
    }
    const unidade = (await q<{ id: number }>("SELECT id FROM unidade WHERE nome = 'Loja M204'"))[0]!.id;
    await comoPapel("erp_app", async (x) => {
      expect((await x.query("SELECT 1 FROM produto_sem_venda LIMIT 1")).rows).toHaveLength(1);
      await expect(x.query("INSERT INTO produto_sem_venda_ronda (unidade_id) VALUES ($1)", [unidade])).rejects.toThrow(/permission denied/);
    });
    await comoPapel("erp_worker", async (x) => {
      await x.query("INSERT INTO produto_sem_venda_ronda (unidade_id) VALUES ($1)", [unidade]);
    });
  });

  it("com um período gravado, a volta é recusada; gravado ao mesmo tempo também segura a volta; sem dados, volta", { timeout: 120_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0204 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
    // Banco novo: um período gravado noutra conexão, com a transação aberta. A volta trava as tabelas antes de conferir.
    await recomecar();
    const b = await base();
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      const r = (await outra.query<{ id: string }>("INSERT INTO produto_sem_venda_ronda (unidade_id) VALUES ($1) RETURNING id::text", [b.unidade])).rows[0]!.id;
      await outra.query("INSERT INTO produto_sem_venda (unidade_id, produto_id, canal, motivo, ronda_id, inicio) SELECT $1, $2, 'loja', 'esgotado', id, em FROM produto_sem_venda_ronda WHERE id = $3", [b.unidade, b.produto, r]);
      const pid = (await outra.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      const voltar = reverterUltima(URL, calado).then(
        (v) => `voltou ${v}`,
        (e: Error) => e.message,
      );
      let esperando = false;
      for (let i = 0; i < 200 && !esperando; i++) {
        esperando = (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND pid <> $1 AND pid <> pg_backend_pid()", [pid]))[0]!.n > 0;
        if (!esperando) await new Promise((ok) => setTimeout(ok, 25));
      }
      expect(esperando).toBe(true);
      await outra.query("COMMIT");
      expect(await voltar).toMatch(/A 0204 não volta/);
    } finally {
      await outra.end();
    }
    expect(await q("SELECT count(*)::int AS n FROM produto_sem_venda")).toEqual([{ n: 1 }]);
    // Só rondas (sem período): a volta passa (são o relógio do trabalho).
    await recomecar();
    await ronda((await base()).unidade);
    expect(await reverterUltima(URL, calado)).toBe("0204");
    expect(await tabelas()).toEqual([]);
  });
});
