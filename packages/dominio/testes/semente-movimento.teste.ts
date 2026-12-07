/**
 * Trava do movimento de exemplo da tela Hoje (decisão 0042, parte 2): só em banco de teste ou de
 * desenvolvimento que tenha apenas os usuários fictícios da semente; nunca em produção. O banco da
 * homologação e o de produção também se chamam `erp`, mas têm gente de verdade.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { CARGOS } from "../src/index";
import { bancoAceitaMovimentoDeExemplo, exigirBancoDaSemente, exigirBancoDeExemplo, LOGINS_DA_SEMENTE, semearComTrava, semearMovimentoDeExemplo } from "../src/semente-movimento";
import { bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
});
afterAll(async () => {
  await db.destroy();
});

describe("onde o movimento de exemplo pode rodar", () => {
  it("banco de teste: sim, mesmo com usuários criados pelos testes", () => {
    expect(bancoAceitaMovimentoDeExemplo("erp_teste", 0).ok).toBe(true);
    expect(bancoAceitaMovimentoDeExemplo("erp_tela_teste", 40).ok).toBe(true);
  });

  it("banco de desenvolvimento (erp ou ..._dev): só com os usuários da semente", () => {
    expect(bancoAceitaMovimentoDeExemplo("erp", 0).ok).toBe(true);
    expect(bancoAceitaMovimentoDeExemplo("erp_dev", 0).ok).toBe(true);
    // O "erp" da homologação e da produção tem gente de verdade: recusado.
    const real = bancoAceitaMovimentoDeExemplo("erp", 1);
    expect(real.ok).toBe(false);
    expect(real.motivo).toContain("não são da semente");
    expect(bancoAceitaMovimentoDeExemplo("loja_dev", 3).ok).toBe(false);
  });

  it("qualquer outro nome: não", () => {
    for (const nome of ["erp_producao", "producao", "erp_homologacao", "postgres", "erp_teste_copia", "erp_dev_backup", "ERP_TESTE", "x-teste"])
      expect(bancoAceitaMovimentoDeExemplo(nome, 0).ok, nome).toBe(false);
  });

  it("os logins da semente são um por cargo", () => {
    expect(LOGINS_DA_SEMENTE).toHaveLength(CARGOS.length);
    expect(LOGINS_DA_SEMENTE).toContain("gerente.geral");
  });

  it("no banco de teste de verdade passa; com NODE_ENV de produção, recusa antes de tocar em qualquer dado", async () => {
    await expect(exigirBancoDeExemplo(db)).resolves.toBeUndefined();
    const antes = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(exigirBancoDeExemplo(db)).rejects.toThrow("não roda em produção");
      await expect(semearMovimentoDeExemplo(db)).rejects.toThrow("não roda em produção");
    } finally {
      process.env.NODE_ENV = antes;
    }
  });
});

describe("trava da semente (pnpm banco:semente), antes do semear (decisão 0042, parte 3)", () => {
  /** Um banco de verdade com outro nome, só com a tabela de usuários, para a trava ler. */
  async function comBanco(nome: string, logins: string[], fn: (outro: Banco) => Promise<void>) {
    await sql`CREATE DATABASE ${sql.id(nome)} TEMPLATE template0`.execute(db);
    const url = new URL(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste");
    url.pathname = `/${nome}`;
    const outro = criarBanco(url.href, 1);
    try {
      await sql`CREATE TABLE usuario (login text NOT NULL)`.execute(outro);
      for (const l of logins) await sql`INSERT INTO usuario (login) VALUES (${l})`.execute(outro);
      await fn(outro);
    } finally {
      await outro.destroy();
      await sql`DROP DATABASE IF EXISTS ${sql.id(nome)}`.execute(db);
    }
  }
  const sufixo = `${process.pid}_${Date.now().toString(36)}`;

  it("banco de teste: passa", async () => {
    await expect(exigirBancoDaSemente(db)).resolves.toBeUndefined();
  });

  it("banco de desenvolvimento só com a semente: passa; com alguém de fora: recusa", async () => {
    await comBanco(`erp_trava_${sufixo}_dev`, [...LOGINS_DA_SEMENTE], async (outro) => {
      await expect(exigirBancoDaSemente(outro)).resolves.toBeUndefined();
      await sql`INSERT INTO usuario (login) VALUES ('pessoa.de.verdade')`.execute(outro);
      await expect(exigirBancoDaSemente(outro)).rejects.toThrow(/^Semente recusada: .*não são da semente/);
    });
  });

  it("banco com outro nome (nem _teste, nem _dev, nem erp): recusa, mesmo vazio", async () => {
    await comBanco(`erp_trava_${sufixo}_producao`, [], async (outro) => {
      await expect(exigirBancoDaSemente(outro)).rejects.toThrow(/^Semente recusada: .*não é de desenvolvimento/);
    });
  });

  it("pnpm banco:semente (e o pnpm dev): banco recusado avisa e pula tudo, sem parar e sem gravar nada", async () => {
    await comBanco(`erp_trava_${sufixo}_dev`, ["pessoa.de.verdade"], async (outro) => {
      const avisos: string[] = [];
      // O banco de mentira só tem a tabela de usuários: se o semear rodasse, daria erro.
      await expect(semearComTrava(outro, (t) => avisos.push(t))).resolves.toEqual({ semente: false, movimento: false });
      expect(avisos).toEqual([expect.stringMatching(/^Semente recusada: .*não são da semente.*não foram criados\.$/)]);
      const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM usuario`.execute(outro);
      expect(r.rows[0]!.n).toBe(1);
    });
  });

  it("pnpm banco:semente com NODE_ENV de produção: para com erro", async () => {
    const antes = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(semearComTrava(db, () => undefined)).rejects.toThrow("Semente de dados fictícios não roda em produção.");
    } finally {
      process.env.NODE_ENV = antes;
    }
  });

  it("com NODE_ENV de produção: recusa", async () => {
    const antes = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    try {
      await expect(exigirBancoDaSemente(db)).rejects.toThrow("Semente de dados fictícios não roda em produção.");
    } finally {
      process.env.NODE_ENV = antes;
    }
  });
});
