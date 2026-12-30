/**
 * Linha digitável do boleto (E30 PR 2, H6; decisão 0079), sem banco. O exemplo de boleto de banco é o da documentação
 * pública (Banco do Brasil, valor R$ 1,00), conferido por fora do código; as duas de arrecadação (módulo 10 e 11) são
 * linhas públicas conferidas na revisão do PR 727; as outras são montadas aqui, inventadas, com os dígitos do padrão. Errar qualquer número tem de ser recusado.
 */
import { describe, expect, it } from "vitest";
import { lerLinhaDigitavel, modulo10, modulo11Arrecadacao, modulo11Banco, vencimentoDoFator } from "../src/boleto-comum";

const HOJE = "2026-12-29";
/** O exemplo público da documentação (fator 3737, valor 100 centavos). */
const EXEMPLO_DOCUMENTACAO = "00190.50095 40144.816069 06809.350314 3 37370000000100";

/** Monta uma linha de boleto de banco (inventada) a partir do banco, do fator, do valor e de 25 números livres. */
function linhaDeBanco(banco: string, fator: number, valor: number, livre: string): string {
  const f = String(fator).padStart(4, "0");
  const v = String(valor).padStart(10, "0");
  const barrasSemDv = `${banco}9${f}${v}${livre}`;
  const dv = modulo11Banco(barrasSemDv);
  const c1 = `${banco}9${livre.slice(0, 5)}`;
  const c2 = livre.slice(5, 15);
  const c3 = livre.slice(15, 25);
  return `${c1}${modulo10(c1)}${c2}${modulo10(c2)}${c3}${modulo10(c3)}${dv}${f}${v}`;
}

/** Monta uma linha de arrecadação (inventada): 8, segmento, tipo de valor (6 a 9), valor em 11 números e o resto. */
function linhaDeArrecadacao(segmento: string, idValor: "6" | "7" | "8" | "9", valor: number, resto: string): string {
  const dv = idValor === "6" || idValor === "7" ? modulo10 : modulo11Arrecadacao;
  const semDv = `8${segmento}${idValor}${String(valor).padStart(11, "0")}${resto}`;
  const barras = semDv.slice(0, 3) + dv(semDv) + semDv.slice(3);
  return [0, 1, 2, 3].map((i) => barras.slice(i * 11, i * 11 + 11)).map((b) => b + dv(b)).join("");
}

describe("boleto: dígitos e leitura", () => {
  it("o exemplo da documentação confere e dá valor e vencimento", () => {
    const r = lerLinhaDigitavel(EXEMPLO_DOCUMENTACAO, HOJE);
    expect(r).toEqual({ tipo: "banco", linha: "00190500954014481606906809350314337370000000100", valorCentavos: 100, vencimento: "2032-08-21" });
  });

  it("qualquer número trocado é recusado (cada um dos 47 do exemplo)", () => {
    const l = EXEMPLO_DOCUMENTACAO.replace(/[^0-9]/g, "");
    for (let i = 0; i < l.length; i++) {
      const trocado = l.slice(0, i) + String((Number(l[i]) + 1) % 10) + l.slice(i + 1);
      expect("erro" in lerLinhaDigitavel(trocado, HOJE), `posição ${i + 1}`).toBe(true);
    }
  });

  it("boleto de banco inventado: valor, vencimento, sem valor e sem vencimento", () => {
    const livre = "1234567890123456789012345";
    const l = linhaDeBanco("341", 1000 + 30, 12_345, livre);
    expect(lerLinhaDigitavel(l, HOJE)).toEqual({ tipo: "banco", linha: l, valorCentavos: 12_345, vencimento: "2025-03-24" });
    expect(lerLinhaDigitavel(linhaDeBanco("341", 0, 0, livre), HOJE)).toMatchObject({ valorCentavos: null, vencimento: null });
  });

  it("fator de vencimento: recomeça em 1000 em 22/02/2025; vale a data mais perto de hoje", () => {
    expect(vencimentoDoFator(9999, "2025-02-01")).toBe("2025-02-21");
    expect(vencimentoDoFator(1000, HOJE)).toBe("2025-02-22");
    expect(vencimentoDoFator(1000 + 675, HOJE)).toBe("2026-12-29");
    // O mesmo fator perto de 2018 (contagem antiga) e perto de hoje (contagem nova).
    expect(vencimentoDoFator(7552, "2018-06-01")).toBe("2018-06-11");
    expect(vencimentoDoFator(7552, "2043-01-01")).toBe("2043-01-31");
    expect(vencimentoDoFator(0, HOJE)).toBeNull();
  });

  it("arrecadação (conta de consumo, guia): módulo 10 e módulo 11, valor quando o tipo diz", () => {
    const resto = "00012345678901234567890123456";
    for (const id of ["6", "8"] as const) {
      const l = linhaDeArrecadacao("2", id, 98_765, resto);
      expect(l).toHaveLength(48);
      expect(lerLinhaDigitavel(l, HOJE), id).toEqual({ tipo: "arrecadacao", linha: l, valorCentavos: 98_765, vencimento: null });
      const trocado = l.slice(0, 20) + String((Number(l[20]) + 1) % 10) + l.slice(21);
      expect("erro" in lerLinhaDigitavel(trocado, HOJE), id).toBe(true);
    }
    // Tipo 7 e 9: o valor é de referência (não é o valor a pagar): fica sem leitura.
    expect(lerLinhaDigitavel(linhaDeArrecadacao("2", "7", 98_765, resto), HOJE)).toMatchObject({ valorCentavos: null });
  });

  it("arrecadação: as duas linhas públicas conferidas na revisão do PR 727 (módulo 10 e módulo 11)", () => {
    const mod10 = "846700000017435900240209024050002435842210108119";
    const mod11 = "858900004609524601791605607593050865831483000010";
    expect(lerLinhaDigitavel(mod10, HOJE)).toEqual({ tipo: "arrecadacao", linha: mod10, valorCentavos: 14_359, vencimento: null });
    expect(lerLinhaDigitavel(mod11, HOJE)).toEqual({ tipo: "arrecadacao", linha: mod11, valorCentavos: 4_605_246, vencimento: null });
    for (const l of [mod10, mod11])
      for (let i = 0; i < l.length; i++) {
        const trocado = l.slice(0, i) + String((Number(l[i]) + 1) % 10) + l.slice(i + 1);
        expect("erro" in lerLinhaDigitavel(trocado, HOJE), `${l.slice(0, 4)} posição ${i + 1}`).toBe(true);
      }
  });

  it("formato: só números (pontos e espaços podem ficar); código de barras e tamanho errado têm aviso próprio", () => {
    expect(lerLinhaDigitavel("0019a500954014481606906809350314337370000000100", HOJE)).toMatchObject({ erro: expect.stringContaining("só números") });
    expect(lerLinhaDigitavel("0".repeat(44), HOJE)).toMatchObject({ erro: expect.stringContaining("código de barras") });
    expect(lerLinhaDigitavel("123", HOJE)).toMatchObject({ erro: expect.stringContaining("47 números") });
  });
});
