/**
 * Trava do movimento de exemplo da tela Hoje (decisão 0042, parte 2): só em banco de teste ou de
 * desenvolvimento que tenha apenas os usuários fictícios da semente; nunca em produção. O banco da
 * homologação e o de produção também se chamam `erp`, mas têm gente de verdade.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Banco } from "@erp/banco";
import { CARGOS } from "../src/index";
import { bancoAceitaMovimentoDeExemplo, exigirBancoDeExemplo, LOGINS_DA_SEMENTE, semearMovimentoDeExemplo } from "../src/semente-movimento";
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
