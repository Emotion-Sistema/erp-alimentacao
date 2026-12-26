/**
 * Fotografia do dinheiro escrito e da porcentagem (faxina, item 9): "R$ 1.234,56" e a parte em centavos eram escritos em
 * vários arquivos, cada um do seu jeito. As contas antigas estão aqui, copiadas como eram: o que cada tela mostra tem de
 * continuar igual, centavo por centavo.
 */
import { describe, expect, it } from "vitest";
import { contasDaComanda, descontoDoConvenio, parteEmCentavos, reais, textoDoDesconto, textoDoLimite, textoDoPagarNaEntrega, textoDosCentavos, type PagarNaEntregaDoPedido } from "../src/index";

const ANTES = {
  caixaEProdutos: (centavos: number) => {
    const neg = centavos < 0;
    const c = Math.abs(Math.trunc(centavos));
    return `${neg ? "-" : ""}R$ ${String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${String(c % 100).padStart(2, "0")}`;
  },
  convenio: (c: number) => `R$ ${Math.floor(c / 100).toLocaleString("pt-BR")},${String(c % 100).padStart(2, "0")}`,
  pagarNaEntrega: (c: number) => `R$ ${(c / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`,
  parte: (centavos: number, porcento: number) => Math.floor((centavos * porcento + 50) / 100),
  servicoDaComanda: (centavos: number, porcento: number) => Math.round((centavos * porcento) / 100),
};

/** De 0 a R$ 1.200,00 um por um, depois saltos (primo, para passar por todos os finais) até a casa dos bilhões. */
const VALORES = [...Array(120_001).keys()];
for (let v = 120_001; v < 5_000_000_000; v += 7_654_321) VALORES.push(v);
/** Só o primeiro diferente (comparar um por um com expect levaria minutos). */
const primeiroDiferente = (valores: number[], igual: (v: number) => boolean) => valores.find((v) => !igual(v)) ?? null;

describe("dinheiro escrito", () => {
  it("exemplos de cada tela", () => {
    expect([0, 5, 99, 100, 123456, 99999999].map(reais)).toEqual(["R$ 0,00", "R$ 0,05", "R$ 0,99", "R$ 1,00", "R$ 1.234,56", "R$ 999.999,99"]);
    expect([-1, -100, -123456].map(reais)).toEqual(["-R$ 0,01", "-R$ 1,00", "-R$ 1.234,56"]);
    expect([-1, -100, -123456, 1250].map(textoDosCentavos)).toEqual(["-R$ 0,01", "-R$ 1,00", "-R$ 1.234,56", "R$ 12,50"]);
    expect(textoDoDesconto({ tipo: "valor", valorCentavos: 123456 })).toBe("R$ 1.234,56 de desconto por compra");
    expect(textoDoLimite({ tipo: "valor", valor: 100000, periodo: "mes" })).toBe("Até R$ 1.000,00 por mês, por pessoa");
    const naEntrega: PagarNaEntregaDoPedido = { forma: "dinheiro", valorCentavos: 123405, trocoParaCentavos: 150000, trocoCentavos: 26595 };
    expect(textoDoPagarNaEntrega("pago", naEntrega, false)).toBe(
      "Pedido confirmado e já na cozinha. Você paga R$ 1.234,05 na entrega, em dinheiro (troco para R$ 1.500,00: o entregador leva R$ 265,95 de troco). Nada foi cobrado agora.",
    );
  });

  it("igual ao de antes em todos os valores", () => {
    expect(primeiroDiferente(VALORES, (v) => reais(v) === ANTES.caixaEProdutos(v) && reais(-v) === ANTES.caixaEProdutos(-v))).toBeNull();
    expect(primeiroDiferente(VALORES, (v) => textoDosCentavos(v) === ANTES.caixaEProdutos(v) && textoDosCentavos(-v) === ANTES.caixaEProdutos(-v))).toBeNull();
    expect(primeiroDiferente(VALORES, (v) => textoDoDesconto({ tipo: "valor", valorCentavos: v }) === `${ANTES.convenio(v)} de desconto por compra`)).toBeNull();
    expect(primeiroDiferente(VALORES, (v) => textoDoPagarNaEntrega("pago", { forma: "cartao", valorCentavos: v, trocoParaCentavos: null, trocoCentavos: 0 }, false).includes(`Você paga ${ANTES.pagarNaEntrega(v)} na entrega`))).toBeNull();
  });
});

describe("porcentagem em centavos (metade para cima)", () => {
  it("exemplos: o meio centavo sobe", () => {
    expect([[1005, 10], [1004, 10], [5, 10], [4, 10], [2550, 13], [0, 50]].map(([c, p]) => parteEmCentavos(c!, p!))).toEqual([101, 100, 1, 0, 332, 0]);
  });

  it("a do convênio e a do caixa são a mesma conta, em todas as porcentagens", () => {
    for (let porcento = 0; porcento <= 100; porcento++) {
      const valores = VALORES.slice(0, 5_000).concat(VALORES.slice(120_001));
      expect(
        primeiroDiferente(valores, (v) => parteEmCentavos(v, porcento) === ANTES.parte(v, porcento) && descontoDoConvenio(v, { tipo: "porcento", porcento }) === Math.min(v, ANTES.parte(v, porcento))),
        `${porcento}%`,
      ).toBeNull();
    }
  });

  it("a taxa de serviço da comanda é a mesma conta de antes, em todas as porcentagens", () => {
    const valores = VALORES.slice(0, 20_000).concat(VALORES.slice(120_001));
    for (let porcento = 0; porcento <= 100; porcento++)
      expect(
        primeiroDiferente(valores, (v) => {
          const c = contasDaComanda([{ precoCentavos: v, quantidade: 1 }], porcento);
          return c.servico === ANTES.servicoDaComanda(v, porcento) && c.total === v + c.servico;
        }),
        `${porcento}%`,
      ).toBeNull();
  });

  it("a comanda continua recusando taxa fora de 0 a 100 ou quebrada", () => {
    for (const ruim of [-1, 101, 10.5, Number.NaN]) expect(() => contasDaComanda([{ precoCentavos: 1000, quantidade: 1 }], ruim), String(ruim)).toThrow("A taxa de serviço precisa ser uma porcentagem inteira de 0 a 100.");
  });
});
