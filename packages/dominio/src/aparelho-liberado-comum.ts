/**
 * Aparelho liberado pelo QR do sócio (decisão 0075): o que a tela e o servidor dividem (sem banco, sem segredo). As regras
 * ficam em aparelho-liberado.ts.
 */

/** Quanto vale o QR mostrado na conta do sócio (ideia do responsável: 2 minutos). O banco põe o prazo (migração 0152). */
export const QR_DO_APARELHO_VALE_SEGUNDOS = 120;
/** O código do terminal do servidor (`erp liberar-aparelho`, para quem ficou sem nenhum aparelho liberado): 10 minutos. */
export const QR_DO_SERVIDOR_VALE_MINUTOS = 10;
/** Quantos QR a mesma pessoa gera por hora (contra clique repetido sem fim). */
export const QRS_DO_APARELHO_POR_HORA = 20;
/**
 * Leitura do QR (ou o código digitado) errada, por aparelho da loja ou, sem ele, por endereço (H12 da decisão 0075): 10 a
 * cada 10 minutos e 30 por dia. Só os erros contam (a leitura certa devolve a vez). Antes disso, o limite por minuto da rota.
 */
export const LIMITE_DA_LEITURA_DO_QR = { fonte10min: 10, fonteDia: 30 } as const;

/** O endereço da tela que o QR abre no aparelho novo (o código vai depois do #, que o navegador não manda ao servidor). */
export const CAMINHO_DA_LEITURA_DO_QR = "/liberar-aparelho";

/** O mesmo alfabeto do código do totem: sem 0, O, 1, I nem L (dá para digitar no computador sem câmera). */
export const ALFABETO_DO_CODIGO_DO_APARELHO = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const CARACTERES_DO_CODIGO_DO_APARELHO = 10;
const FORMATO = new RegExp(`^[${ALFABETO_DO_CODIGO_DO_APARELHO}]{${CARACTERES_DO_CODIGO_DO_APARELHO}}$`);

/** O código como foi digitado (com hífen, espaço, minúsculas) no formato guardado; fora do formato, null. */
export function normalizarCodigoDoAparelho(digitado: unknown): string | null {
  if (typeof digitado !== "string" || digitado.length > 40) return null;
  const c = digitado.replace(/[\s-]/g, "").toUpperCase();
  return FORMATO.test(c) ? c : null;
}

/** Para ler e digitar: dois grupos de 5, "ABCDE-FGHJK". */
export function codigoDoAparelhoNaTela(codigo: string): string {
  return `${codigo.slice(0, 5)}-${codigo.slice(5)}`;
}

/** A MESMA mensagem para errado, vencido, já usado, trocado e cancelado: quem lê não descobre qual foi (fica na auditoria). */
export const QR_DO_APARELHO_NAO_SERVIU =
  "Este QR não serviu: ele pode ter vencido (vale 2 minutos), já ter sido usado ou trocado por outro. Peça para gerar um QR novo na gestão.";
/** A recusa da entrada num aparelho não liberado, com "Exigir aparelho liberado" ligado (antes de conferir a senha). */
export const APARELHO_NAO_LIBERADO =
  "Este aparelho ainda não está liberado para entrar na gestão. Peça a um sócio (ou ao administrador) para mostrar o QR de liberação na conta dele e leia o QR com este aparelho.";
export const LEITURA_DO_QR_BLOQUEADA = "Muitos QR errados por aqui. Espere alguns minutos e peça um QR novo na gestão.";

/** O QR acabado de gerar: o código aparece UMA vez, na tela de quem gerou. */
export interface QrDoAparelhoGerado {
  id: number;
  nome: string;
  /** O código, como guardado (10 caracteres). */
  codigo: string;
  /** "ABCDE-FGHJK", para digitar no computador sem câmera. */
  codigoNaTela: string;
  expiraEm: string;
  /** A hora do banco quando nasceu (a tela conta o tempo a partir dela, não do relógio do aparelho). */
  agora: string;
  valeSegundos: number;
}

/** A situação de um QR, para a gaveta de quem gerou (nunca o código). */
export interface SituacaoDoQr {
  situacao: "aberto" | "usado" | "vencido" | "substituido" | "cancelado";
  /** O nome do aparelho que nasceu do QR, quando ele foi usado. */
  aparelho: string | null;
}

/** A situação do aparelho que pergunta (a tela de entrada): nada interno, só o que ele já sabe de si. */
export interface SituacaoDoAparelho {
  liberado: boolean;
  nome: string | null;
  /**
   * "Exigir aparelho liberado" está ligado (sem isso, a entrada continua como antes). Nulo para quem não é conhecido (sem
   * sessão e sem cookie de aparelho do banco): um estranho não descobre se o portão está ligado (revisão do PR 574, L8).
   */
  exigido: boolean | null;
}

export interface PortaoDosAparelhos {
  exigir: boolean;
  mudadoEm: string;
  mudadoPor: string | null;
  motivo: string;
}

/** Um aparelho liberado na lista de Configurações. Nunca o resumo do cookie, nunca o código. */
export interface AparelhoDaLista {
  id: number;
  nome: string;
  via: "qr" | "este_aparelho" | "servidor";
  liberadoEm: string;
  liberadoPor: string;
  /** O navegador, como ele se apresentou (resumido). */
  navegador: string | null;
  ultimaEntradaEm: string | null;
  ultimaPessoa: string | null;
  sessoesAbertas: number;
  /** É o aparelho de quem está vendo a lista. */
  esteAparelho: boolean;
  revogadoEm: string | null;
  revogadoPor: string | null;
  motivo: string | null;
}
