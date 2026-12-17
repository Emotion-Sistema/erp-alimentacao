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
 * `semente`, sempre o mesmo (a semente dos dados fictícios); sem, um número que não se repete na rodada de testes (os
 * testes dividem o banco: um CPF repetido faria o cadastro recusar com "Este CPF já é de..."). Os 9 primeiros começam
 * com 9 e não são todos iguais.
 *
 * Sem semente (revisão do PR 320; antes eram 8 dígitos sorteados, com cerca de 0,1% de chance de repetir numa rodada):
 * 9 e o relógio em milissegundos (8 dígitos, de 10000000 a 99999999; dá a volta a cada 25 horas). Nunca sai dois no
 * mesmo milissegundo: se o anterior foi neste milissegundo, espera o próximo (no máximo 1 ms). Assim não se repete, porque
 * nos testes os CPFs são gerados um de cada vez para o mesmo banco: o vitest roda um arquivo por vez, as telas e o treino
 * têm um trabalhador só (`workers: 1`) e o script de dados das telas roda com o teste parado (`execFileSync`). Se um dia
 * dois processos gerarem CPFs ao mesmo tempo para o mesmo banco, isto precisa mudar.
 * Por que não o número do processo (pid) com um contador: o sistema reaproveita o pid (com limite de 32768 processos,
 * dentro de uma rodada longa) e o script filho herdaria o mesmo número do trabalhador dos executores. O último valor fica
 * em `globalThis` porque o mesmo arquivo pode ser carregado duas vezes num processo (por caminho relativo e pelo pacote).
 * Nunca cai na faixa da semente (9000..., até a semente 1.428.570): o relógio começa em 910000000.
 * Todos os dígitos iguais: pelo relógio, só 999999999. Antes virava 999999990 (o ajuste de baixo), que o relógio também
 * dá, e podia repetir um CPF já gerado (revisão da junção do PR 320). Agora pula para 909999999, fora da faixa do relógio
 * e fora da semente (a semente dá 900000001 + 7k, e 909999999 não é dessa forma). O ajuste de baixo fica só para a semente.
 */
export function cpfFicticio(semente?: number): string {
  const base = (semente === undefined ? semSemente() : String(900_000_000 + (Math.abs(Math.trunc(semente)) % 99_999_999) * 7 + 1).slice(-9))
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

/** O lugar do 999999999 do relógio (todos iguais): abaixo da faixa do relógio e fora da semente (veja `cpfFicticio`). */
export const FORA_DO_RELOGIO = 909_999_999;

/** Os 9 primeiros números do CPF fictício sem semente (veja `cpfFicticio`). */
function semSemente(): string {
  const g = globalThis as { __erpCpfFicticioUltimo?: number };
  const ultimo = g.__erpCpfFicticioUltimo ?? 0;
  let agora = Date.now();
  // O relógio do computador voltou (acerto de hora): segue em frente, 1 ms por vez, sem esperar.
  if (agora < ultimo - 1) agora = ultimo + 1;
  // Mesmo milissegundo do anterior: espera o próximo.
  else while (agora <= ultimo) agora = Date.now();
  g.__erpCpfFicticioUltimo = agora;
  const base = 910_000_000 + (agora % 90_000_000);
  return base === 999_999_999 ? String(FORA_DO_RELOGIO) : String(base);
}
