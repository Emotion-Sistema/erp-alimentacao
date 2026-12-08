/**
 * A espera do painel de contas do caixa em palavras (conferência final do layout novo, decisão 0042, grupo B item 6):
 * espera longa em horas e em dias, nunca em milhares de minutos. Função pura; sem banco.
 */
import { describe, expect, it } from "vitest";
import { textoDaEspera } from "../src/caixa-comum";

describe("textoDaEspera", () => {
  it("até uma hora, em minutos", () => {
    expect(textoDaEspera(0)).toBe("há 0 min");
    expect(textoDaEspera(12)).toBe("há 12 min");
    expect(textoDaEspera(59)).toBe("há 59 min");
  });

  it("de uma hora a um dia, em horas e minutos", () => {
    expect(textoDaEspera(60)).toBe("há 1 h");
    expect(textoDaEspera(125)).toBe("há 2 h 05 min");
    expect(textoDaEspera(24 * 60 - 1)).toBe("há 23 h 59 min");
  });

  it("de um dia em diante, em dias (o caso da conferência: 49687 min)", () => {
    expect(textoDaEspera(24 * 60)).toBe("há 1 dia");
    expect(textoDaEspera(2 * 24 * 60 - 1)).toBe("há 1 dia");
    expect(textoDaEspera(2 * 24 * 60)).toBe("há 2 dias");
    expect(textoDaEspera(49687)).toBe("há 34 dias");
  });

  it("nunca mostra número negativo nem quebrado", () => {
    expect(textoDaEspera(-5)).toBe("há 0 min");
    expect(textoDaEspera(12.9)).toBe("há 12 min");
  });
});
