/**
 * As conferências de dado enviado que os arquivos do estoque e dos potes têm em comum (número, área, local, chave, item,
 * textos e data), com as mensagens de sempre. Uso interno: não sai pelo index. O estoque.ts ainda tem as cópias dele (iguais a
 * estas) e passa a importar daqui numa próxima mudança.
 *
 * Diferenças de propósito, que continuam em cada arquivo:
 *  - `validar` repete a mensagem quando dois campos têm o mesmo erro (reposição e potes); `validarSemRepetir` diz cada uma
 *    uma vez (contagem e recebimento). Não juntar: mudaria o texto que a pessoa lê.
 *  - Na contagem, motivo e observação em branco são recusados (estoque-contagem.ts tem o texto curto dela); aqui, em branco
 *    vira "sem texto" (nulo).
 */
import { z } from "zod";
import { AREAS_ESTOQUE } from "./cadastros";
import { ErroDeRegra } from "./erros";
import { LOCAIS } from "./estoque-comum";

/** O maior número que cabe num id do banco (integer). */
const MAIOR_ID = 2_147_483_647;

/** Confere os dados; a recusa junta as mensagens de todos os campos, repetidas inclusive. */
export function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const p = esquema.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", p.error.issues.map((i) => i.message).join(" "));
  return p.data;
}

/** Como `validar`, com cada mensagem uma vez só. */
export function validarSemRepetir<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const p = esquema.safeParse(dados);
  if (!p.success) throw new ErroDeRegra("dados_invalidos", [...new Set(p.error.issues.map((i) => i.message))].join(" "));
  return p.data;
}

export const id = (msg: string) => z.number({ error: msg }).int(msg).positive(msg).max(MAIOR_ID, msg);
export const area = z.enum(AREAS_ESTOQUE, { error: "Área de estoque inválida." });
export const local = z.enum(LOCAIS, { error: "Local inválido: em uso ou guardado." });
export const data = z.iso.date({ error: "Data em formato inválido (use AAAA-MM-DD)." });

/** A chave contra repetição de um lançamento. */
export const chave = z
  .string({ error: "Chave do lançamento em formato inválido." })
  .min(8, "Chave do lançamento em formato inválido.")
  .max(200, "Chave do lançamento em formato inválido.")
  .refine((v) => !/\p{Cc}/u.test(v), "Chave do lançamento em formato inválido.");

/** Texto que aceita quebra de linha e tabulação; em branco vira nulo. */
export const textoLivre = (rotulo: string, max: number) =>
  z
    .string({ error: `${rotulo} em formato inválido.` })
    .trim()
    .max(max, `${rotulo} com no máximo ${max} letras.`)
    .refine((v) => !/[^\P{Cc}\n\r\t]/u.test(v), `${rotulo} com caractere inválido.`)
    .transform((v) => (v === "" ? null : v));
/** Texto de uma linha só; em branco vira nulo. */
export const textoCurto = (rotulo: string, max: number) =>
  z
    .string({ error: `${rotulo} em formato inválido.` })
    .trim()
    .max(max, `${rotulo} com no máximo ${max} letras.`)
    .refine((v) => !/\p{Cc}/u.test(v), `${rotulo} com caractere inválido.`)
    .transform((v) => (v === "" ? null : v));

/** Qual item: um ingrediente OU um preparo da casa. */
export const referencia = {
  ingredienteId: id("Ingrediente não encontrado.").optional(),
  preparoId: id("Preparo não encontrado.").optional(),
};
export type Referencia = { ingredienteId?: number; preparoId?: number };
export const umItem = (r: Referencia) => (r.ingredienteId === undefined) !== (r.preparoId === undefined);
export const MSG_UM_ITEM = "Escolha um ingrediente ou um preparo.";

/** AAAA-MM-DD mais (ou menos) `dias` dias, pelo calendário. */
export function somarDias(dia: string, dias: number): string {
  const [a, m, d] = dia.split("-").map(Number);
  return new Date(Date.UTC(a!, m! - 1, d! + dias)).toISOString().slice(0, 10);
}
