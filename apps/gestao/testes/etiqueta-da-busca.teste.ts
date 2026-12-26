/**
 * Etiqueta do lote (ideia nº 16): o que a busca do estoque entende do texto digitado. A tela e o servidor têm de ler igual:
 * se a tela lesse a mais, perguntaria à toa; a menos, não acharia o pacote.
 */
import { leiturasDaEtiqueta } from "@erp/dominio";
import { describe, expect, it } from "vitest";
import { leiturasDaBusca } from "../app/estoque/comum";

/** [o que a pessoa digita, as etiquetas que pode ser, na ordem]. Escrito por extenso: é a fotografia da regra. */
const CASOS: readonly (readonly [string, readonly string[]])[] = [
  // Com traço ou espaço: uma leitura só.
  ["BAC-002", ["BAC-002"]],
  ["bac 2", ["BAC-002"]],
  ["  bac - 2  ", ["BAC-002"]],
  ["BAC-0002", ["BAC-002"]],
  ["BAC-999", ["BAC-999"]],
  ["BAC-1234", ["BAC-1234"]],
  ["ba1-005", ["BA1-005"]],
  ["BACAL-7", ["BACAL-007"]],
  ["BAC-999999999", ["BAC-999999999"]],
  // Sem traço: cada divisão que pode ter sido impressa.
  ["BAC002", ["BAC-002"]],
  ["bac2", ["BAC-002"]],
  ["BAC0002", ["BAC-002", "BAC0-002"]],
  ["BAC1234", ["BAC-1234", "BAC1-234"]],
  ["BA1005", ["BA-1005", "BA1-005"]],
  ["LO1007", ["LO-1007", "LO1-007"]],
  ["LO1005", ["LO-1005", "LO1-005"]],
  ["LO10007", ["LO-10007", "LO10-007"]],
  ["AB12345", ["AB-12345", "AB1-2345", "AB12-345"]],
  // Não é etiqueta.
  ["", []],
  ["   ", []],
  ["BAC", []],
  ["bacalhau", []],
  ["presunto cozido", []],
  ["B-2", []],
  ["B2", []],
  ["1AC-002", []],
  ["BACALH-002", []],
  ["BACALHAU2", []],
  ["AÇÃO-002", []],
  ["BAC_002", []],
  ["BAC-002-1", []],
  ["BAC-", []],
  ["-002", []],
  ["123", []],
  ["BAC-0", []],
  ["BAC-000", []],
  ["BAC000", []],
  ["BAC-1234567890", []],
  // Texto comprido: o limite é 40 letras, contando os espaços.
  [`BAC-002${" ".repeat(33)}`, ["BAC-002"]],
  [`BAC-002${" ".repeat(34)}`, []],
];

describe("Etiqueta do lote na busca do estoque", () => {
  it.each(CASOS)("%j vira %j, igual na tela e no servidor", (digitado, esperado) => {
    expect(leiturasDaBusca(digitado)).toEqual(esperado);
    expect(leiturasDaEtiqueta(digitado)).toEqual(esperado);
  });
});
