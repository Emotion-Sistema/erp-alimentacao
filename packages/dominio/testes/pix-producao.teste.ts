/**
 * Trava do Pix (decisão 0043): a configuração de produção nunca liga o provedor de simulação. Roda o mesmo script
 * do fluxo implantar-producao.yml e da skill publicar (infra/conferir-sem-simulador.sh): o repositório de hoje passa;
 * as linhas da homologação, copiadas para um arquivo de produção, reprovam.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = join(import.meta.dirname, "..", "..", "..");
const SCRIPT = join(RAIZ, "infra", "conferir-sem-simulador.sh");

function rodar(...args: string[]): { codigo: number; saida: string } {
  try {
    return { codigo: 0, saida: execFileSync("bash", [SCRIPT, ...args], { stdio: "pipe" }).toString() };
  } catch (e) {
    const x = e as { status: number; stderr: Buffer };
    return { codigo: x.status, saida: x.stderr.toString() };
  }
}

describe("a produção nunca liga o simulador Pix", () => {
  it("a configuração de produção do repositório passa", () => {
    expect(rodar()).toMatchObject({ codigo: 0 });
  });

  it("as linhas da homologação num arquivo de produção reprovam (em qualquer formato)", () => {
    const pasta = mkdtempSync(join(tmpdir(), "pix-producao-"));
    try {
      const casos = [
        "      ERP_PIX_PROVEDOR: simulador\n",
        "      ERP_AMBIENTE: homologacao\n",
        'ERP_PIX_PROVEDOR="simulador"\n',
        "export ERP_AMBIENTE=desenvolvimento\n",
        "  - ERP_AMBIENTE='homologacao'\n",
      ];
      casos.forEach((linha, i) => {
        const arq = join(pasta, `producao-${i}.yml`);
        writeFileSync(arq, `services:\n  gestao:\n    environment:\n${linha}`);
        const r = rodar(arq);
        expect(r.codigo, linha).toBe(1);
        expect(r.saida).toContain("simulador Pix");
      });
      // O que a produção deve ter passa.
      const certo = join(pasta, "certo.yml");
      writeFileSync(certo, "      NODE_ENV: production\n      ERP_AMBIENTE: producao\n      ERP_PIX_PROVEDOR: itau\n");
      expect(rodar(certo).codigo).toBe(0);
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
    // E o compose da homologação, de propósito, reprovaria (é por isso que ele fica de fora da conferência).
    expect(rodar(join(RAIZ, "infra", "homologacao", "compose.yml")).codigo).toBe(1);
  });
});
