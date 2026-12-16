/**
 * Matrícula e CPF do funcionário (decisão 0063): contas puras, sem banco, que a tela também usa.
 * - A matrícula é um número dado pelo banco em sequência (migração 0081). A tela mostra com 4 dígitos (0007); passa de
 *   9999 sozinha (10000). No login, quem digita só números está digitando a matrícula (com ou sem os zeros da frente).
 * - O CPF nunca aparece inteiro em lista nem em registro: no máximo mascarado, ***.456.789-** (os 3 primeiros e os 2
 *   últimos números escondidos).
 */
import { cpfValido, somenteDigitos } from "./convenios-comum";

export { cpfValido, somenteDigitos };

/** Quantos dígitos a tela mostra no mínimo (zeros à esquerda). */
export const DIGITOS_DA_MATRICULA = 4;

/** 7 vira "0007"; 12345 fica "12345". Sem matrícula (o autor técnico): texto vazio. */
export function formatarMatricula(n: number | null | undefined): string {
  return n == null ? "" : String(n).padStart(DIGITOS_DA_MATRICULA, "0");
}

/**
 * O que a pessoa digitou no campo de entrada é uma matrícula? Só números (1 a 9), maior que zero. "0007", "007" e "7" são
 * a mesma matrícula. Qualquer letra, ponto ou traço: é o nome de usuário.
 */
export function matriculaDigitada(texto: string): number | null {
  const t = texto.trim();
  if (!/^[0-9]{1,9}$/.test(t)) return null;
  const n = Number(t);
  return n > 0 ? n : null;
}

/** "12345678909" vira "123.456.789-09". */
export function cpfFormatado(digitos: string): string {
  const d = somenteDigitos(digitos);
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : d;
}

/** "12345678909" vira "***.456.789-**": o único jeito de o CPF aparecer numa lista. */
export function cpfMascarado(digitos: string): string {
  const d = somenteDigitos(digitos);
  return d.length === 11 ? `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**` : "***.***.***-**";
}

/**
 * CPF de teste com dígitos verificadores certos, para a semente e os testes. Não existe faixa de CPF reservada para
 * teste: um número gerado assim PODE ser o de alguém de verdade. Por isso só vai para bancos de teste, treino ou
 * desenvolvimento, nunca aparece inteiro em lista ou registro e não é usado para consultar nada fora do sistema. Com
 * `semente`, sempre o mesmo (a semente dos dados fictícios); sem, sorteado (os testes dividem o banco e não podem
 * repetir). Os 9 primeiros começam com 9 e não são todos iguais.
 */
export function cpfFicticio(semente?: number): string {
  const base =
    semente === undefined
      ? Array.from({ length: 9 }, (_, i) => (i === 0 ? 9 : Math.floor(Math.random() * 10)))
      : String(900_000_000 + (Math.abs(Math.trunc(semente)) % 99_999_999) * 7 + 1)
          .slice(-9)
          .split("")
          .map(Number);
  if (new Set(base).size === 1) base[8] = (base[8]! + 1) % 10;
  const d = [...base];
  for (const tamanho of [9, 10]) {
    const soma = d.slice(0, tamanho).reduce((t, x, i) => t + x * (tamanho + 1 - i), 0);
    const resto = (soma * 10) % 11;
    d.push(resto === 10 ? 0 : resto);
  }
  return d.join("");
}
