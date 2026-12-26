/**
 * Migração 0149 (faxina, item 45: a lista dos pedidos abertos), com o executor de verdade, num banco só deste arquivo: a ida
 * monta a lista com os pedidos que já estavam abertos, sem perder o pedido que nasce nem o que termina enquanto ela roda; a
 * volta tira só o que ela criou; e a segunda ida acerta a lista com o que aconteceu sem ela. Só dados fictícios.
 */
import { beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL: url, q, ida, idaSoDela, volta } = bancoDaMigracao("0149");
/** Depois de `idaSoDela` (as migrações de depois já voltaram). */
const voltaSoDela = async () => expect(await reverterUltima(url, calado)).toBe("0149");
type Consulta = (texto: string, valores?: unknown[]) => Promise<{ id: number }[]>;
const daConexao = (texto: string, valores: unknown[] = []) => q<{ id: number }>(texto, valores);
let pessoa = 0;
const abrir = async (consulta: Consulta = daConexao) => (await consulta("INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (1, 'balcao', $1) RETURNING id", [pessoa]))[0]!.id;
const terminar = (id: number, consulta: Consulta = daConexao) => consulta("INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES ($1, 'cancelado', $2)", [id, pessoa]);
const lista = async () => (await q<{ id: number }>("SELECT pedido_id AS id FROM pedido_aberto ORDER BY 1")).map((x) => x.id);
const criados = async () => ({
  tabela: (await q<{ t: string | null }>("SELECT to_regclass('public.pedido_aberto')::text AS t"))[0]!.t,
  funcoes: (await q<{ n: string }>("SELECT proname::text AS n FROM pg_proc WHERE proname IN ('pedido_abriu', 'pedido_terminou', 'pedido_aberto_confere') ORDER BY 1")).map((x) => x.n),
  gatilhos: (await q<{ n: string }>("SELECT tgname::text AS n FROM pg_trigger WHERE tgname IN ('pedido_abriu', 'pedido_terminou', 'pedido_aberto_confere', 'pedido_aberto_sem_truncate') ORDER BY 1")).map((x) => x.n),
});
const SEM = { tabela: null, funcoes: [], gatilhos: [] };

beforeAll(async () => {
  await q("INSERT INTO empresa (id, razao_social, nome_fantasia) OVERRIDING SYSTEM VALUE VALUES (1, 'Empresa Fictícia', 'Fictícia')");
  await q("INSERT INTO unidade (id, empresa_id, nome) OVERRIDING SYSTEM VALUE VALUES (1, 1, 'Loja Fictícia')");
  pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia', 'x') RETURNING id"))[0]!.id;
});

describe("migração 0149", () => {
  it("ida, volta e ida: a lista nasce certa e acerta o que aconteceu sem ela", { timeout: 60_000 }, async () => {
    const [a, b, c] = [await abrir(), await abrir(), await abrir()];
    await terminar(b);
    expect(await criados()).toEqual(SEM);
    await idaSoDela();
    expect(await lista()).toEqual([a, c]);
    const d = await abrir();
    await terminar(a);
    expect(await lista()).toEqual([c, d]);

    await voltaSoDela();
    expect(await criados()).toEqual(SEM);
    // Sem a lista, o pedido continua nascendo e terminando.
    const e = await abrir();
    await terminar(c);
    await idaSoDela();
    expect(await lista()).toEqual([d, e]);
    await voltaSoDela();
  });

  it.each(["nasce", "termina"])("um pedido que %s enquanto a migração roda: ela espera, e a lista sai certa", { timeout: 60_000 }, async (oQue) => {
    let pedidoId = await abrir();
    const outra = new pg.Client({ connectionString: url });
    await outra.connect();
    const naOutra: Consulta = async (texto, valores = []) => (await outra.query<{ id: number }>(texto, valores)).rows;
    try {
      await outra.query("BEGIN");
      if (oQue === "nasce") pedidoId = await abrir(naOutra);
      else await terminar(pedidoId, naOutra);
      let acabou = false;
      const migrando = ida().finally(() => (acabou = true));
      // A migração fica parada numa trava, esperando a transação do outro acabar.
      const esperando = async () => (await q("SELECT 1 FROM pg_locks WHERE relation IN ('pedido'::regclass, 'pedido_fim'::regclass) AND mode = 'ShareRowExclusiveLock' AND NOT granted")).length > 0;
      for (let i = 0; i < 200 && !(await esperando()); i++) await new Promise((ok) => setTimeout(ok, 25));
      expect([await esperando(), acabou]).toEqual([true, false]);
      await outra.query("COMMIT");
      await migrando;
      expect((await lista()).includes(pedidoId)).toBe(oQue === "nasce");
      expect((await q("SELECT id FROM pedido p WHERE NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id) ORDER BY 1")).map((x) => x.id)).toEqual(await lista());
    } finally {
      await outra.end();
    }
    await volta();
  });
});
