/**
 * O código de uso único que liga o desconto de funcionário na conta da loja online (decisão 0061). Comum à gestão (gera e
 * mostra), à loja (recebe o que o cliente digitou) e às telas. A regra no banco (migração 0079) usa o mesmo formato.
 */

/**
 * 10 caracteres, sem os que se confundem: sem 0 e O, sem 1, I e L (31 caracteres; 31^10, cerca de 8 × 10^14
 * combinações). Revisão da 0061: eram 8 (8,5 × 10^11), e quem lesse a tabela quebrava o SHA-256 em minutos.
 */
export const ALFABETO_DO_CODIGO_DA_LOJA = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CARACTERES_DO_CODIGO_DA_LOJA = 10;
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

const FORMATO = /^[2-9A-HJKMNP-Z]{10}$/;

/** O que o cliente digitou, sem espaços nem hífens e em maiúsculas; nulo se não tem o formato do código. */
export function normalizarCodigoDaLoja(digitado: string): string | null {
  const c = digitado.replace(/[\s-]/g, "").toUpperCase();
  return FORMATO.test(c) ? c : null;
}

/** Para ler em voz alta e digitar: dois grupos de 5, "ABCDE-FGHJK". */
export function codigoDaLojaNaTela(codigo: string): string {
  return `${codigo.slice(0, 5)}-${codigo.slice(5)}`;
}

/** A mensagem de quando o código digitado não tem o formato. */
export const FORMATO_DO_CODIGO_DA_LOJA = "O código tem 10 letras e números (não tem 0, O, 1, I nem L). Confira e digite de novo.";

/** O que a tela "Ligar minha conta da loja online" recebe do servidor. Nunca o código de antes (ele só aparece ao gerar). */
export type SituacaoDoCodigoDaLoja = {
  /** Agora, pelo relógio do servidor (a tela conta o tempo que falta com ele). */
  agora: string;
  /** Há um código aberto, gerado antes: até quando vale (o código não aparece de novo). */
  abertoAte: string | null;
  /** A conta da loja online já está ligada a este cadastro: desde quando. */
  ligadaDesde: string | null;
  /**
   * O desconto de funcionário não vale para esta pessoa agora (decisão 0062: a chave "Desconto de funcionário" do cadastro
   * em "não"): a tela não oferece gerar o código e explica. Uma conta já ligada continua ligada, sem o desconto.
   */
  semDesconto: boolean;
};

/** A mensagem de quem está sem o desconto de funcionário (decisão 0062). */
export const SEM_DESCONTO_DE_FUNCIONARIO =
  "Seu cadastro está sem o desconto de funcionário: a gerência escolhe quem tem. Se achar que é engano, fale com um sócio ou com o administrador.";

export type CodigoDaLojaGerado = { codigo: string; expiraEm: string; agora: string; valeMinutos: number };
