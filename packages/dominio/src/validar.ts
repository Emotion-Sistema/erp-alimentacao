/**
 * A conferência do formato dos dados que chegam, num lugar só (faxina, item 19). A recusa junta as mensagens de todos os
 * campos, cada uma UMA vez: dois campos com o mesmo erro mostram o texto uma vez só. Uso interno: não sai pelo index.
 *
 * De propósito, cinco arquivos NÃO usam esta: cadastros, embalagens, estoque, estoque-reposicao e potes repetem a mensagem
 * quando dois campos têm o mesmo erro (os dois últimos com o `validar` de estoque-esquemas.ts). Trocar mudaria o texto que a
 * pessoa lê.
 */
import type { z } from "zod";
import { ErroDeRegra } from "./erros";

export function validar<T>(esquema: z.ZodType<T>, dados: unknown): T {
  const r = esquema.safeParse(dados);
  if (!r.success) throw new ErroDeRegra("dados_invalidos", [...new Set(r.error.issues.map((i) => i.message))].join(" "));
  return r.data;
}
