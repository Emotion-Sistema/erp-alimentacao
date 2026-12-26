import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { diaEHoraNaLoja, formatarDataHora, hojeNaLoja, horaNaLoja, mesNaLoja, reaisNoCampo } from "../app/formatar";

/**
 * Data, hora e valor de campo (faxina, item 23): um lugar só e sempre no fuso da loja, nunca no do aparelho.
 * O fuso do processo muda durante o teste (Tóquio e Los Angeles) no lugar do aparelho com o fuso errado.
 */
const FUSO_DO_PROCESSO = process.env.TZ;
afterEach(() => {
  vi.useRealTimers();
  if (FUSO_DO_PROCESSO === undefined) delete process.env.TZ;
  else process.env.TZ = FUSO_DO_PROCESSO;
});

describe("app/formatar.ts", () => {
  for (const fuso of ["America/Sao_Paulo", "Asia/Tokyo", "America/Los_Angeles"]) {
    it(`com o aparelho em ${fuso}, mostra a hora e o dia da loja`, () => {
      process.env.TZ = fuso;
      // 02:05 em UTC do dia 1º de janeiro é 23:05 de 31 de dezembro na loja: vira o dia, o mês e o ano.
      const iso = "2027-01-01T02:05:09.000Z";
      expect(horaNaLoja(iso)).toBe("23:05");
      expect(horaNaLoja(new Date(iso))).toBe("23:05");
      expect(diaEHoraNaLoja(iso)).toBe("31/12, 23:05");
      expect(formatarDataHora(iso)).toBe("31/12/2026, 23:05:09");
      vi.useFakeTimers({ now: new Date(iso) });
      expect(hojeNaLoja()).toBe("2026-12-31");
      expect(mesNaLoja()).toBe("2026-12");
    });
  }

  it("o valor do campo sai sem o R$ e com o ponto do milhar", () => {
    expect([0, 5, 1250, 123456, 100000000].map(reaisNoCampo)).toEqual(["0,00", "0,05", "12,50", "1.234,56", "1.000.000,00"]);
  });

  it("nenhuma tela escreve hora ou dia no fuso do aparelho", () => {
    const raiz = join(import.meta.dirname, "..", "app");
    const achados: string[] = [];
    const olhar = (pasta: string) => {
      for (const n of readdirSync(pasta)) {
        const caminho = join(pasta, n);
        if (statSync(caminho).isDirectory()) olhar(caminho);
        else if (/\.tsx?$/.test(n)) {
          const texto = readFileSync(caminho, "utf8");
          // Os argumentos de cada chamada têm de dizer o fuso. Número (toLocaleString de quantidade) não tem hora nem dia.
          for (const m of texto.matchAll(/(?:toLocale(?:Time|Date)?String|DateTimeFormat)\(((?:[^()]|\([^()]*\))*)\)/g)) {
            if (/hour|day|month|weekday|dateStyle|timeStyle/.test(m[1]!) && !/timeZone/.test(m[1]!)) {
              achados.push(`${relative(raiz, caminho).split(sep).join("/")}: ${m[0].replace(/\s+/g, " ")}`);
            }
          }
        }
      }
    };
    olhar(raiz);
    // A janela da conta está em outra entrega aberta (PR 504): a hora dela troca na continuação deste item e sai daqui.
    expect(achados.filter((a) => !a.startsWith("caixa/receber/JanelaDaConta.tsx: "))).toEqual([]);
  });
});
