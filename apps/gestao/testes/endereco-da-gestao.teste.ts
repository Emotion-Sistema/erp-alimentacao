/**
 * O endereço da gestão que o QR de liberação abre (decisão 0075; revisão do PR 574, rodada 2, L-c): sem a variável, nada
 * (vale o Host pedido); certa, a origem; torta, erro (a gestão não sobe, instrumentation.ts).
 */
import { describe, expect, it } from "vitest";
import { enderecoConfiguradoDaGestao } from "../src/servidor/endereco-da-gestao";

describe("ENDERECO_DA_GESTAO", () => {
  it("sem a variável (ou vazia): nada, e vale o Host pedido", () => {
    expect(enderecoConfiguradoDaGestao(undefined)).toBeNull();
    expect(enderecoConfiguradoDaGestao("")).toBeNull();
    expect(enderecoConfiguradoDaGestao("  ")).toBeNull();
  });
  it("certa: a origem, sem barra no fim", () => {
    expect(enderecoConfiguradoDaGestao("https://gestao.exemplo.com.br")).toBe("https://gestao.exemplo.com.br");
    expect(enderecoConfiguradoDaGestao("https://gestao.exemplo.com.br/")).toBe("https://gestao.exemplo.com.br");
    expect(enderecoConfiguradoDaGestao("http://localhost:3000")).toBe("http://localhost:3000");
  });
  it("torta: erro claro (a gestão não sobe), nunca o Host em silêncio", () => {
    for (const torta of ["gestao.exemplo.com.br", "ftp://gestao.exemplo.com.br", "https://gestao.exemplo.com.br/liberar", "https://x:y@gestao.exemplo.com.br", "https://gestao.exemplo.com.br/?a=1", "javascript:alert(1)", "https://"])
      expect(() => enderecoConfiguradoDaGestao(torta), torta).toThrow(/ENDERECO_DA_GESTAO inválido/);
  });
});
