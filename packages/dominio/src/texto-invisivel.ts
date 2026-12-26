/**
 * Caracteres que não aparecem na tela ou que mudam a direção da leitura (Portão 3, parte A, B3). Valem para tudo que o
 * público escreve e a equipe lê (nome do convidado, nome do celular da mesa, observação do item, nome para chamar no
 * totem): a loja, a mesa e o totem usam esta mesma conferência, no servidor.
 *
 * Recusa:
 * - os de controle (Unicode Cc: quebra de linha, tabulação, ESC...), como antes;
 * - os de formato (Unicode Cf): os de direção (U+202A a U+202E, U+2066 a U+2069, U+200E, U+200F, U+061C), que invertem a
 *   leitura de um nome na tela da cozinha; os de largura zero (U+200B, U+2060, U+FEFF); o hífen invisível (U+00AD);
 *   e os demais do grupo;
 * - os que não são Cf mas também não aparecem (revisão do PR 486): separador de linha e de parágrafo (U+2028, U+2029), os
 *   preenchimentos do coreano (U+115F, U+1160, U+3164, U+FFA0) e o braile vazio (U+2800);
 * - mais de 4 marcas de acento seguidas (o texto "derretido" que cobre as linhas de cima e de baixo na tela). Nenhuma
 *   língua usada aqui precisa de mais que 3 sobre a mesma letra.
 *
 * Aceita (fazem parte de emoji, e acento não é Cf):
 * - o "junta emoji" (U+200D, ZWJ) quando está ENTRE dois emojis (👨‍👩‍👧, 🏳️‍🌈, 👩🏽‍💻, ❤️‍🔥, também com o seletor de texto U+FE0E);
 * - o "não junta" (U+200C, ZWNJ) e o "junta" (U+200D) entre duas letras das escritas que os usam: árabe (persa) e as
 *   indianas (devanágari, bengali, gurmukhi, guzerate, oriá, tâmil, telugo, canarês, malaiala, cingalês);
 * - as letras-etiqueta (U+E0020 a U+E007F) só dentro da bandeira de região (🏴 da Inglaterra, Escócia, País de Gales).
 * O seletor de emoji (U+FE0F), o tom de pele e as marcas de acento (é, ç, ã, combinadas ou não) não são Cf: passam.
 */

/** O ZWJ entre dois emojis (o de antes pode ter seletor U+FE0F ou U+FE0E, ou tom de pele). */
const ZWJ_ENTRE_EMOJIS = /(?<=\p{Extended_Pictographic}(?:\u{FE0F}|\u{FE0E}|[\u{1F3FB}-\u{1F3FF}])?)\u200D(?=\p{Extended_Pictographic})/gu;
/** As escritas que usam o ZWNJ e o ZWJ dentro da palavra. */
const ESCRITAS_QUE_JUNTAM =
  "\\p{sc=Arabic}\\p{sc=Devanagari}\\p{sc=Bengali}\\p{sc=Gurmukhi}\\p{sc=Gujarati}\\p{sc=Oriya}\\p{sc=Tamil}\\p{sc=Telugu}\\p{sc=Kannada}\\p{sc=Malayalam}\\p{sc=Sinhala}";
/** ZWNJ ou ZWJ entre duas letras dessas escritas (a de antes pode ter marcas, como as vogais curtas do árabe). */
const JUNTA_NA_ESCRITA = new RegExp(`(?<=[${ESCRITAS_QUE_JUNTAM}]\\p{M}*)[\\u200C\\u200D](?=[${ESCRITAS_QUE_JUNTAM}])`, "gu");
/** Não são Cf, mas não aparecem: separadores de linha e parágrafo, preenchimentos do coreano, braile vazio. */
const INVISIVEIS_FORA_DO_CF = /[\u2028\u2029\u115F\u1160\u3164\uFFA0\u2800]/u;
/** Mais de 4 marcas de acento seguidas. */
const MARCAS_DEMAIS = /\p{M}{5,}/u;
/** A bandeira de região: 🏴, as letras-etiqueta e o fim da etiqueta. */
const BANDEIRA_DE_REGIAO = /\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}/gu;
const CONTROLE_OU_FORMATO = /[\p{Cc}\p{Cf}]/u;

/** Verdadeiro quando o texto tem caractere de controle, invisível ou de direção (fora dos que fazem parte de emoji ou da escrita). */
export function temCaractereInvisivel(v: string): boolean {
  if (INVISIVEIS_FORA_DO_CF.test(v) || MARCAS_DEMAIS.test(v)) return true;
  return CONTROLE_OU_FORMATO.test(v.replace(BANDEIRA_DE_REGIAO, "\u{1F3F4}").replace(ZWJ_ENTRE_EMOJIS, "").replace(JUNTA_NA_ESCRITA, ""));
}

/** Para `.refine`: o texto não tem caractere de controle, invisível nem de direção. */
export const semInvisiveis = (v: string) => !temCaractereInvisivel(v);
