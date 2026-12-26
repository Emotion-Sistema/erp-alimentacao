/**
 * Dinheiro escrito e porcentagem, num lugar só (sem banco e sem dependência: a tela, o servidor e o worker usam). Tudo em
 * centavos inteiros (nunca número com vírgula). Quem está fora do domínio importa pelo caixa (`reais`, `parteEmCentavos`)
 * ou pelos produtos (`textoDosCentavos`, o mesmo texto).
 */

/** "R$ 1.234,56" a partir de centavos inteiros (negativo com sinal). */
export function reais(centavos: number): string {
  const neg = centavos < 0;
  const c = Math.abs(Math.trunc(centavos));
  const inteiro = String(Math.floor(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${neg ? "-" : ""}R$ ${inteiro},${String(c % 100).padStart(2, "0")}`;
}

/** Parte de um valor em centavos por porcentagem, arredondada (metade para cima). */
export const parteEmCentavos = (centavos: number, porcento: number): number => Math.floor((centavos * porcento + 50) / 100);
