/**
 * O pool de conexões do sistema (`criarBanco`), contra PostgreSQL real, num banco vazio só deste arquivo, apagado no fim.
 *
 * Erro 57P01 solto na suíte (25/12/2026, no treino.teste.ts): o `destroy()` respondia antes de as conexões fecharem de
 * verdade; o `DROP DATABASE ... WITH (FORCE)` logo depois derrubava as que ainda estavam vivas, e o aviso do PostgreSQL
 * ("terminating connection due to administrator command") chegava a um pool sem ouvinte de erro: erro não tratado, que
 * no vitest suja a suíte e na gestão, na loja e no worker derrubaria o processo.
 *
 * Para a corrida acontecer sempre (e não 1 vez em 4, como solta), o "tchau" de cada conexão ao PostgreSQL sai 300 ms
 * depois de pedido: é a janela em que, na máquina carregada, o PostgreSQL ainda não tinha lido o "tchau".
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { criarBanco, sql, urlDoBancoDeTeste } from "../src/index";
import { PoolDoBanco } from "../src/conexao";

const URL_TESTE = urlDoBancoDeTeste();
const NOME = decodeURIComponent(new URL(URL_TESTE).pathname.slice(1)).replace(/_teste$/, "") + "_conexao_teste";
const URL_PROPRIA = (() => {
  const u = new URL(URL_TESTE);
  u.pathname = "/" + NOME;
  return u.href;
})();
const URL_ADMIN = (() => {
  const u = new URL(URL_TESTE);
  u.pathname = "/postgres";
  return u.href;
})();

let admin: pg.Client;
const conexoesNoBanco = async () =>
  Number((await admin.query<{ n: string }>("SELECT count(*)::text AS n FROM pg_stat_activity WHERE datname = $1", [NOME])).rows[0]!.n);
const derrubarConexoesDoBanco = async () =>
  Number((await admin.query<{ n: string }>("SELECT count(pg_terminate_backend(pid))::text AS n FROM pg_stat_activity WHERE datname = $1", [NOME])).rows[0]!.n);
const recriar = async () => {
  await admin.query(`DROP DATABASE IF EXISTS "${NOME}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${NOME}"`);
};
/** Ocupa as 3 conexões do pool ao mesmo tempo: depois ficam as 3 paradas (ociosas) no pool. */
const ocuparTres = async (db: ReturnType<typeof criarBanco>) => {
  await Promise.all([1, 2, 3].map(() => sql`SELECT pg_sleep(0.05)`.execute(db)));
};
const atrasarOTchau = () => {
  const original = pg.Connection.prototype.end;
  return vi.spyOn(pg.Connection.prototype, "end").mockImplementation(function (this: pg.Connection) {
    setTimeout(() => original.call(this), 300);
  });
};
const esperar = async (condicao: () => boolean, ms = 5000) => {
  const ate = Date.now() + ms;
  while (!condicao()) {
    if (Date.now() > ate) throw new Error("a condição não aconteceu a tempo");
    await new Promise((ok) => setTimeout(ok, 20));
  }
};

beforeAll(async () => {
  admin = new pg.Client({ connectionString: URL_ADMIN });
  await admin.connect();
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await admin.query(`DROP DATABASE IF EXISTS "${NOME}" WITH (FORCE)`);
  await admin.end();
});

describe("criarBanco: fechar o pool e conexão que cai", () => {
  it("destroy() só termina com as conexões fechadas no PostgreSQL; o DROP ... WITH (FORCE) logo depois não deixa erro solto", async () => {
    await recriar();
    const avisos = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = criarBanco(URL_PROPRIA, 3);
    await ocuparTres(db);
    expect(await conexoesNoBanco()).toBe(3);
    atrasarOTchau();
    await db.destroy();
    // Antes da correção: as 3 ainda estavam vivas aqui, e o DROP abaixo as derrubava (57P01 sem ouvinte).
    expect(await conexoesNoBanco()).toBe(0);
    await admin.query(`DROP DATABASE IF EXISTS "${NOME}" WITH (FORCE)`);
    await new Promise((ok) => setTimeout(ok, 300));
    expect(avisos).not.toHaveBeenCalled();
  });

  it("conexão parada derrubada pelo PostgreSQL não derruba o processo: fica o aviso (sem a senha) e a próxima consulta abre outra", async () => {
    await recriar();
    const avisos = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const db = criarBanco(URL_PROPRIA, 3);
    try {
      await ocuparTres(db);
      expect(await derrubarConexoesDoBanco()).toBe(3);
      await esperar(() => avisos.mock.calls.length === 3);
      for (const [linha] of avisos.mock.calls) {
        expect(JSON.parse(String(linha))).toMatchObject({ nivel: "aviso", codigo: "57P01" });
        expect(String(linha)).not.toMatch(/erp:erp|password|senha/);
      }
      expect((await sql<{ um: number }>`SELECT 1 AS um`.execute(db)).rows[0]!.um).toBe(1);
    } finally {
      await db.destroy();
    }
  });

  it("conexão derrubada enquanto o pool fecha: esperado, sem aviso e sem erro solto", async () => {
    await recriar();
    const avisos = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pool = new PoolDoBanco({ connectionString: URL_PROPRIA, max: 3 });
    await Promise.all([1, 2, 3].map(() => pool.query("SELECT pg_sleep(0.05)")));
    atrasarOTchau();
    const fechando = pool.end();
    expect(pool.conexoesAbertas).toBe(3);
    expect(await derrubarConexoesDoBanco()).toBe(3);
    await fechando;
    expect(pool.conexoesAbertas).toBe(0);
    expect(await conexoesNoBanco()).toBe(0);
    expect(avisos).not.toHaveBeenCalled();
  });

  it("end(cb) também espera as conexões fecharem", async () => {
    await recriar();
    const pool = new PoolDoBanco({ connectionString: URL_PROPRIA, max: 2 });
    await Promise.all([1, 2].map(() => pool.query("SELECT 1")));
    atrasarOTchau();
    await new Promise<void>((ok) => pool.end(ok));
    expect(await conexoesNoBanco()).toBe(0);
  });
});
