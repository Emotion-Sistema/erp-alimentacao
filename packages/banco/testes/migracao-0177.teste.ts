/**
 * Migração 0177 (LGPD: a observação do item sai na anonimização e o pedido parado também é anonimizado; pendências B4 e B5
 * da decisão 0053), com o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a própria
 * 0177 voltam antes; a ida troca as funções da 0137 e os gatilhos do item e do ticket, e cria os ajudantes (caminho de busca
 * fixo, nenhum para PUBLIC, nem para a gestão nem para o worker); a descrição do ticket perde só o pedaço da observação; a
 * volta devolve as funções da 0137 (e as do item) letra por letra e os gatilhos de antes; ida de novo. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima, urlDoBancoDeTeste } from "../src/index";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0177_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];
const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;

beforeAll(async () => {
  const base = new pg.Client({ connectionString: URL_TESTE });
  await base.connect();
  try {
    await base.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0177"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0177").toBe(true);
    depois.push(v!);
  }
  c = new pg.Client({ connectionString: URL });
  await c.connect();
}, 120_000);

afterAll(async () => {
  await c?.end();
  const admin = new globalThis.URL(URL);
  const nome = decodeURIComponent(admin.pathname.slice(1));
  admin.pathname = "/postgres";
  const a = new pg.Client({ connectionString: admin.href });
  await a.connect();
  try {
    await a.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
  } finally {
    await a.end();
  }
});

const ida = async () => {
  expect(await migrar(URL, calado)).toEqual(["0177", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};
const NOVAS = ["loja_pedido_parado_prazo()", "loja_pedido_so_em_pedido_online()", "pedido_item_tira_observacao(pedido_item,pedido_item)", "producao_descricao_sem_observacao(text,text)", "producao_ticket_item_so_anonimiza()"];
const AJUDANTES = NOVAS.filter((f) => !f.endsWith("_so_anonimiza()") && f !== "loja_pedido_so_em_pedido_online()");
const TROCADAS = ["loja_pedido_anonimizar(integer)", "loja_pedido_anonimizavel(integer)", "loja_pedidos_anonimizar(integer)", "pedido_item_do_pedido_online()", "pedido_item_trava()"];
const novas = async () => (await q<{ f: string }>("SELECT p.oid::regprocedure::text AS f FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)", [NOVAS])).map((x) => x.f).sort();
const definicoes = async () =>
  Object.fromEntries((await q<{ f: string; d: string }>("SELECT p.oid::regprocedure::text AS f, pg_get_functiondef(p.oid) AS d FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1)", [TROCADAS])).map((x) => [x.f, x.d]));
const gatilhos = async () =>
  (await q<{ t: string }>("SELECT tgrelid::regclass::text || '.' || tgname || ':' || tgfoid::regproc::text || ':' || tgtype AS t FROM pg_trigger WHERE tgrelid = 'producao_ticket_item'::regclass AND NOT tgisinternal ORDER BY 1")).map((x) => x.t);

describe("migração 0177: a observação do item e o pedido parado (LGPD); ida, volta letra por letra e ida", () => {
  it("ida (ajudantes fechados, descrição sem a observação), volta com as funções da 0137 iguais e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await definicoes();
    expect(Object.keys(antes).sort()).toEqual([...TROCADAS].sort());
    for (const f of ["loja_pedido_anonimizar(integer)", "loja_pedidos_anonimizar(integer)", "loja_pedido_anonimizavel(integer)"]) expect(antes[f], f).not.toContain("observacao");
    const gatilhosAntes = await gatilhos();
    expect(gatilhosAntes.filter((t) => t.includes("producao_ticket_item_imutavel"))).toEqual(["producao_ticket_item.producao_ticket_item_imutavel:recusar_alteracao:27"]);
    expect(await novas()).toEqual([]);

    // 1. Ida.
    await ida();
    expect(await novas()).toEqual([...NOVAS].sort());
    const ida1 = await definicoes();
    for (const f of TROCADAS) expect(ida1[f], f).not.toEqual(antes[f]);
    expect(ida1["loja_pedido_anonimizavel(integer)"]).toContain("loja_pedido_parado_prazo()");
    expect(ida1["loja_pedido_anonimizar(integer)"]).toContain("observacao = NULL");
    expect(await gatilhos()).toEqual(
      [...gatilhosAntes.filter((t) => !t.includes("producao_ticket_item_imutavel")),
        "producao_ticket_item.producao_ticket_item_imutavel:recusar_alteracao:11",
        "producao_ticket_item.producao_ticket_item_so_anonimiza:producao_ticket_item_so_anonimiza:19"].sort(),
    );
    const cfg = await q<{ f: string; cfg: string[] | null; publico: boolean; app: boolean; worker: boolean }>(
      `SELECT p.oid::regprocedure::text AS f, p.proconfig AS cfg, has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
         has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app, has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker
       FROM pg_proc p WHERE p.oid::regprocedure::text = ANY($1) ORDER BY 1`,
      [NOVAS],
    );
    expect(cfg).toHaveLength(NOVAS.length);
    for (const x of cfg) {
      expect([x.f, x.cfg, x.publico], x.f).toEqual([x.f, ["search_path=pg_catalog, public, pg_temp"], false]);
      if (AJUDANTES.includes(x.f)) expect([x.f, x.app, x.worker]).toEqual([x.f, false, false]);
    }
    // O prazo do pedido parado: 90 dias, num lugar só.
    expect((await q<{ p: string }>("SELECT loja_pedido_parado_prazo()::text AS p"))[0]!.p).toBe("90 days");
    // A descrição do ticket perde só o pedaço da observação (também cortada no limite), e nada mais.
    const sem = async (d: string | null, o: string | null) => (await q<{ r: string | null }>("SELECT producao_descricao_sem_observacao($1, $2) AS r", [d, o]))[0]!.r;
    expect(await sem("X-Burger (Grande) · + Bacon · Obs.: sem cebola, é da Ana · Cliente: Mesa 3", "sem cebola, é da Ana")).toBe("X-Burger (Grande) · + Bacon · Cliente: Mesa 3");
    expect(await sem("X-Burger · Obs.: sem cebola, é da A", "sem cebola, é da Ana")).toBe("X-Burger");
    expect(await sem("X-Burger · + Bacon", "sem cebola")).toBe("X-Burger · + Bacon");
    expect(await sem("X-Burger · Obs.: sem cebola", null)).toBe("X-Burger · Obs.: sem cebola");
    expect(await sem("Obs.: começo", "começo")).toBe("Obs.: começo");
    // Revisão do PR 694, L2: cortado, só sai o que é mesmo o começo da observação (do fim para o começo); o " · Obs.: " do
    // nome do produto fica.
    expect(await sem("Pão · Obs.: vegano (G) · + Bacon · Obs.: sem s", "sem sal")).toBe("Pão · Obs.: vegano (G) · + Bacon");
    expect(await sem("Pão · Obs.: vegano (G) · + Bacon · Obs.: com s", "sem sal")).toBe("Pão · Obs.: vegano (G) · + Bacon · Obs.: com s");
    expect(await sem("Pão · Obs.: vegano (G) · + Bacon · Obs.: sem sal", "sem sal")).toBe("Pão · Obs.: vegano (G) · + Bacon");
    expect(await sem("Pão · Obs.: sem sal (G) · + Bacon · Obs.: sem sal · Cliente: Ana", "sem sal")).toBe("Pão · Obs.: sem sal (G) · + Bacon · Cliente: Ana");
    // L4 da 2ª rodada: o corte por caractere de verdade (emoji inteiro) é reconhecido pelo banco.
    expect(await sem("X-Burger · Obs.: 😀😀😀", "😀😀😀 sem sal")).toBe("X-Burger");

    // 2. Volta: as funções da 0137 (e as do item) letra por letra, os gatilhos de antes, os ajudantes fora.
    expect(await reverterUltima(URL, calado)).toBe("0177");
    expect(await novas()).toEqual([]);
    expect(await definicoes()).toEqual(antes);
    expect(await gatilhos()).toEqual(gatilhosAntes);

    // 3. Ida de novo: igual à primeira.
    await ida();
    expect(await novas()).toEqual([...NOVAS].sort());
    expect(await definicoes()).toEqual(ida1);
  });
});
