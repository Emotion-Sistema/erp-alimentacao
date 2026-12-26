import { describe, expect, it } from "vitest";
import { ajustarColuna, escalaMinima, MENOR_NUMERO_PX, MOLDES_DO_PREPARO, MOLDES_DO_PRONTO, type Molde } from "../app/painel/ajuste";

/**
 * Ajuste automático dos cartões da TV (pedido do responsável, 26/12/2026; H98/H99 da 0066): todas as senhas aparecem, entre
 * o tamanho ideal (máximo) e o mínimo de leitura (número da senha com 60 px); páginas só no caso extremo.
 */
const PRONTO = { largura: 1012, altura: 738 };
const PREPARO = { largura: 628, altura: 738 };

function confere<N extends string>(n: number, espaco: { largura: number; altura: number }, moldes: readonly Molde<N>[]) {
  const a = ajustarColuna(n, espaco.largura, espaco.altura, moldes);
  const molde = moldes.find((m) => m.nivel === a.nivel)!;
  const naTela = a.paginas > 1 ? a.porPagina : n;
  const linhas = Math.ceil(naTela / a.colunas);
  // Cabe: nada corta nem rola.
  expect(a.colunas * a.largura + (a.colunas - 1) * a.vao).toBeLessThanOrEqual(espaco.largura);
  expect(linhas * a.altura + (linhas - 1) * a.vao).toBeLessThanOrEqual(espaco.altura);
  // Nunca maior que o ideal, nunca menor que o mínimo de leitura.
  expect(a.escala).toBeLessThanOrEqual(1);
  expect(a.largura).toBeLessThanOrEqual(molde.largura);
  expect(a.escala * molde.numero).toBeGreaterThanOrEqual(MENOR_NUMERO_PX - 1e-6);
  expect(a.escala).toBeGreaterThanOrEqual(escalaMinima(molde) - 1e-9);
  // Toda senha aparece: numa tela só ou nas páginas.
  expect(a.porPagina * a.paginas).toBeGreaterThanOrEqual(n);
  return a;
}

describe("ajuste automático dos cartões da TV", () => {
  it("poucas senhas: o tamanho ideal de hoje, sem crescer além dele", () => {
    for (const n of [1, 2, 3, 4]) {
      const a = confere(n, PRONTO, MOLDES_DO_PRONTO);
      expect(a).toMatchObject({ nivel: "grande", escala: 1, largura: 496, altura: 340, paginas: 1 });
    }
    expect(confere(1, PREPARO, MOLDES_DO_PREPARO)).toMatchObject({ nivel: "normal", escala: 1, largura: 196, altura: 150 });
    expect(confere(12, PREPARO, MOLDES_DO_PREPARO)).toMatchObject({ nivel: "normal", escala: 1, colunas: 3 });
  });

  it("mais senhas: todos diminuem por igual até o mínimo, depois o cartão enxuto; páginas só no caso extremo", () => {
    let antes = Infinity;
    for (let n = 1; n <= 120; n++) {
      const a = confere(n, PRONTO, MOLDES_DO_PRONTO);
      const b = confere(n, PREPARO, MOLDES_DO_PREPARO);
      // A área do cartão nunca cresce quando entra mais uma senha.
      const area = a.largura * a.altura;
      expect(area).toBeLessThanOrEqual(antes);
      antes = area;
      if (n <= 42) expect(a.paginas).toBe(1);
      if (n <= 32) expect(b.paginas).toBe(1);
    }
    expect(confere(10, PRONTO, MOLDES_DO_PRONTO).nivel).toBe("linha");
    expect(confere(20, PRONTO, MOLDES_DO_PRONTO).nivel).toBe("compacto");
    expect(confere(40, PRONTO, MOLDES_DO_PRONTO).paginas).toBe(1);
    expect(confere(80, PRONTO, MOLDES_DO_PRONTO)).toMatchObject({ nivel: "compacto", paginas: 2 });
    expect(confere(24, PREPARO, MOLDES_DO_PREPARO).nivel).toBe("normal");
    expect(confere(25, PREPARO, MOLDES_DO_PREPARO).nivel).toBe("compacto");
    expect(confere(80, PREPARO, MOLDES_DO_PREPARO)).toMatchObject({ nivel: "compacto", paginas: 3 });
  });

  it("H99: o número da senha nunca fica com menos de 60 px", () => {
    for (const m of [...MOLDES_DO_PRONTO, ...MOLDES_DO_PREPARO]) expect(escalaMinima(m) * m.numero).toBeGreaterThanOrEqual(MENOR_NUMERO_PX - 1e-6);
  });
});
