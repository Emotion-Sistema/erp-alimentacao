/**
 * O código de uso único que liga o desconto de funcionário na conta da loja online (decisão 0061). Comum à gestão (gera e
 * mostra), à loja (recebe o que o cliente digitou) e às telas. A regra no banco (migração 0079) usa o mesmo formato.
 */

/** 8 caracteres, sem os que se confundem: sem 0 e O, sem 1, I e L (31 caracteres). */
export const ALFABETO_DO_CODIGO_DA_LOJA = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CARACTERES_DO_CODIGO_DA_LOJA = 8;
/** Vale 10 minutos e serve uma vez só; um código novo encerra o anterior. */
export const CODIGO_DA_LOJA_VALE_MINUTOS = 10;
/**
 * Limite de tentativas no banco (hipótese H4 da 0061; além do limite de requisições da rota): na conta, 5 tentativas sem
 * sucesso em 15 minutos bloqueiam; no total (todas as contas juntas), 50 em 15 minutos. Os números ficam escritos também
 * na função loja_codigo_tentar (migração 0079); o teste confere os dois.
 */
export const LIMITE_DO_CODIGO_DA_LOJA = { porConta: 5, total: 50, janelaMinutos: 15 } as const;
/** Quantos códigos a mesma pessoa gera por hora (contra um clique repetido sem fim; hipótese). */
export const CODIGOS_DA_LOJA_POR_HORA = 20;

const FORMATO = /^[2-9A-HJKMNP-Z]{8}$/;

/** O que o cliente digitou, sem espaços nem hífens e em maiúsculas; nulo se não tem o formato do código. */
export function normalizarCodigoDaLoja(digitado: string): string | null {
  const c = digitado.replace(/[\s-]/g, "").toUpperCase();
  return FORMATO.test(c) ? c : null;
}

/** Para ler em voz alta e digitar: "ABCD EFGH". */
export function codigoDaLojaNaTela(codigo: string): string {
  return `${codigo.slice(0, 4)} ${codigo.slice(4)}`;
}

/** A mensagem de quando o código digitado não tem o formato. */
export const FORMATO_DO_CODIGO_DA_LOJA = "O código tem 8 letras e números (não tem 0, O, 1, I nem L). Confira e digite de novo.";

/** O que a tela "Ligar minha conta da loja online" recebe do servidor. Nunca o código de antes (ele só aparece ao gerar). */
export type SituacaoDoCodigoDaLoja = {
  /** Agora, pelo relógio do servidor (a tela conta o tempo que falta com ele). */
  agora: string;
  /** Há um código aberto, gerado antes: até quando vale (o código não aparece de novo). */
  abertoAte: string | null;
  /** A conta da loja online já está ligada a este cadastro: desde quando. */
  ligadaDesde: string | null;
};

export type CodigoDaLojaGerado = { codigo: string; expiraEm: string; agora: string; valeMinutos: number };
