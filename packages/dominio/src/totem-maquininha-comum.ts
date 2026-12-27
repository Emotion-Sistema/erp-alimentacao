/**
 * A maquininha de cada totem, do lado da gestão (Totem T5-2b; decisão 0066, H249 e H291 a H295). Comum ao servidor e à tela
 * (Configurações, Totens). Sem banco.
 */

/**
 * O identificador do terminal no Mercado Pago Point (decisão do responsável de 26/12/2026; H291): o tipo do aparelho, dois
 * sublinhados e o número de série, como a própria Mercado Pago mostra em `GET /terminals/v1/list` e no campo
 * `config.point.terminal_id` (ex.: `NEWLAND_N950__N950NCB123456789`; docs/integracoes/mercado-pago-point-perguntas.md). O "dois
 * sublinhados no meio" é o que a documentação da Mercado Pago mostra; "só letras maiúsculas, números e sublinhado" é HIPÓTESE
 * nossa (H291), tirada dos exemplos, não regra escrita da Mercado Pago: a confirmar com a lista de terminais da conta. No máximo
 * 64 caracteres (o limite da porta, `terminalValido`).
 */
export const FORMATO_DA_MAQUININHA = /^[A-Z0-9]+(?:_[A-Z0-9]+)*__[A-Z0-9]+$/;
export const MAQUININHA_NO_MAXIMO = 64;
export const EXEMPLO_DE_MAQUININHA = "NEWLAND_N950__N950NCB123456789";
export const MAQUININHA_INVALIDA = `Número da maquininha inválido. Use o que o painel do Mercado Pago mostra: o tipo, dois sublinhados e o número de série (ex.: ${EXEMPLO_DE_MAQUININHA}).`;

/** Como a pessoa digitou (espaços nas pontas e letras minúsculas são aceitos) para o formato guardado. */
export const maquininhaNormalizada = (texto: string) => texto.trim().toUpperCase();
export const maquininhaValida = (texto: string) => texto.length <= MAQUININHA_NO_MAXIMO && FORMATO_DA_MAQUININHA.test(texto);

/** Uma ligação da maquininha a um totem: quem ligou e quando; e, se acabou, quem desligou e quando (nada se apaga). */
export type LigacaoDaMaquininha = {
  id: number;
  terminal: string;
  /** O provedor (a adquirente) da ligação; a tela marca a de outro provedor que não o deste servidor (revisão do PR 656, L3). */
  provedor: string;
  ligadaPor: string;
  ligadaEm: string;
  desligadaPor: string | null;
  desligadaEm: string | null;
};

/** A maquininha de um totem: a ligada agora (nula: nenhuma) e o histórico (a mais recente primeiro). */
export type MaquininhaDoTotem = {
  totemId: number;
  totemNome: string;
  agora: LigacaoDaMaquininha | null;
  historico: LigacaoDaMaquininha[];
};

/** O que a seção mostra: o cartão está ligado neste servidor? E a maquininha de cada totem pareado e não revogado. */
export type MaquininhasDosTotens = { cartaoLigado: boolean; provedor: string | null; totens: MaquininhaDoTotem[] };
