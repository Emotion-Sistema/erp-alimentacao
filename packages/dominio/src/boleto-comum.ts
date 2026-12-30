/**
 * Linha digitável do boleto (E30 PR 2, H6; decisão 0079). Sem banco: a tela e o servidor usam a mesma conta.
 *
 * Segue o padrão público dos boletos (FEBRABAN), sem API de banco nenhuma: o sistema só confere os dígitos e lê o que a
 * linha traz. Não lê pela câmera e não paga: o pagamento é feito no aplicativo do banco e aqui só é registrado (PR 4).
 *
 * - Boleto de banco (47 números): três campos com dígito pelo módulo 10, o dígito geral pelo módulo 11 (sobre o código de
 *   barras de 44 números montado da linha), o fator de vencimento (4 números) e o valor em centavos (10 números).
 * - Conta de consumo, guia e tributo (48 números, começa com 8): quatro blocos de 11 números com o dígito de cada um, pelo
 *   módulo 10 (terceiro número 6 ou 7) ou 11 (8 ou 9), e o dígito geral do código de barras. O valor está no código quando o
 *   terceiro número é 6 ou 8; o vencimento não tem lugar padrão nesse tipo (fica sem leitura).
 * - Fator de vencimento: dias depois de 07/10/1997; chegou a 9999 em 21/02/2025 e recomeçou em 1000 em 22/02/2025. O
 *   mesmo fator vale nas duas contagens: vale a data mais perto de hoje. Fator 0000: sem vencimento.
 */

export type LeituraDoBoleto = {
  tipo: "banco" | "arrecadacao";
  /** Só os números da linha (47 ou 48). */
  linha: string;
  /** Valor em centavos, quando a linha traz (0 na linha = sem valor). */
  valorCentavos: number | null;
  /** AAAA-MM-DD, quando a linha traz (só no boleto de banco). */
  vencimento: string | null;
};

export type ErroDoBoleto = { erro: string };

/** Módulo 10: pesos 2 e 1 da direita para a esquerda; produto de dois algarismos soma os algarismos. */
export function modulo10(numeros: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numeros.length - 1; i >= 0; i--) {
    const p = Number(numeros[i]) * peso;
    soma += p > 9 ? p - 9 : p;
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

/** Soma do módulo 11 com pesos de 2 a 9, da direita para a esquerda. */
function soma11(numeros: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = numeros.length - 1; i >= 0; i--) {
    soma += Number(numeros[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  return soma;
}

/** Dígito geral do boleto de banco: 11 menos o resto; 0, 10 e 11 viram 1. */
export function modulo11Banco(numeros: string): number {
  const d = 11 - (soma11(numeros) % 11);
  return d === 0 || d === 10 || d === 11 ? 1 : d;
}

/** Dígito do boleto de arrecadação pelo módulo 11: resto 0 ou 1 dá 0; senão, 11 menos o resto. */
export function modulo11Arrecadacao(numeros: string): number {
  const r = soma11(numeros) % 11;
  return r === 0 || r === 1 ? 0 : 11 - r;
}

const BASE_ANTIGA = Date.UTC(1997, 9, 7);
const BASE_NOVA = Date.UTC(2025, 1, 22);
const DIA = 86_400_000;
const comoData = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** O vencimento pelo fator (a data mais perto de `hoje`, AAAA-MM-DD, entre as duas contagens). */
export function vencimentoDoFator(fator: number, hoje: string): string | null {
  if (fator === 0) return null;
  const agora = Date.parse(`${hoje}T00:00:00Z`);
  const antiga = BASE_ANTIGA + fator * DIA;
  const nova = fator >= 1000 ? BASE_NOVA + (fator - 1000) * DIA : null;
  if (nova === null || antiga >= BASE_NOVA) return comoData(antiga);
  return comoData(Math.abs(nova - agora) <= Math.abs(antiga - agora) ? nova : antiga);
}

/** Lê e confere a linha digitável. `hoje` (AAAA-MM-DD) escolhe a contagem do fator de vencimento. */
export function lerLinhaDigitavel(texto: string, hoje: string): LeituraDoBoleto | ErroDoBoleto {
  if (typeof texto !== "string" || texto.length > 80 || /[^0-9 .\-\n\t]/.test(texto)) return { erro: "A linha do boleto tem só números (pontos e espaços podem ficar)." };
  const l = texto.replace(/[^0-9]/g, "");
  if (l.length === 48 && l[0] === "8") return lerArrecadacao(l);
  if (l.length === 47) return lerBanco(l, hoje);
  if (l.length === 44) return { erro: "Isto parece o código de barras (44 números). Digite a linha digitável, que fica em cima do código (47 ou 48 números)." };
  return { erro: "A linha do boleto tem 47 números (boleto de banco) ou 48 (conta de consumo ou guia, começa com 8)." };
}

function lerBanco(l: string, hoje: string): LeituraDoBoleto | ErroDoBoleto {
  const campos = [
    [l.slice(0, 9), l[9]],
    [l.slice(10, 20), l[20]],
    [l.slice(21, 31), l[31]],
  ] as const;
  for (const [i, [numeros, dv]] of campos.entries()) if (modulo10(numeros) !== Number(dv)) return { erro: `A linha do boleto não confere (campo ${i + 1}). Confira os números.` };
  const fator = l.slice(33, 37);
  const valor = l.slice(37, 47);
  // Código de barras: banco e moeda, dígito geral, fator, valor e o campo livre (os 25 números dos três campos).
  const semDigito = l.slice(0, 4) + fator + valor + l.slice(4, 9) + l.slice(10, 20) + l.slice(21, 31);
  if (modulo11Banco(semDigito) !== Number(l[32])) return { erro: "A linha do boleto não confere (dígito geral). Confira os números." };
  const centavos = Number(valor);
  return { tipo: "banco", linha: l, valorCentavos: centavos > 0 ? centavos : null, vencimento: vencimentoDoFator(Number(fator), hoje) };
}

function lerArrecadacao(l: string): LeituraDoBoleto | ErroDoBoleto {
  const id = l[2];
  if (!["6", "7", "8", "9"].includes(id!)) return { erro: "A linha do boleto não confere (tipo de valor). Confira os números." };
  const dv = id === "6" || id === "7" ? modulo10 : modulo11Arrecadacao;
  const blocos = [0, 1, 2, 3].map((i) => l.slice(i * 12, i * 12 + 12));
  for (const [i, b] of blocos.entries()) if (dv(b.slice(0, 11)) !== Number(b[11])) return { erro: `A linha do boleto não confere (bloco ${i + 1}). Confira os números.` };
  const barras = blocos.map((b) => b.slice(0, 11)).join("");
  if (dv(barras.slice(0, 3) + barras.slice(4)) !== Number(barras[3])) return { erro: "A linha do boleto não confere (dígito geral). Confira os números." };
  const centavos = id === "6" || id === "8" ? Number(barras.slice(4, 15)) : 0;
  return { tipo: "arrecadacao", linha: l, valorCentavos: centavos > 0 ? centavos : null, vencimento: null };
}
