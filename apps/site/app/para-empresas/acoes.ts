"use server";

/**
 * Ação do formulário de orçamento (E25.3). Funciona com e sem JavaScript: sem ele o navegador manda o
 * formulário normal e o Next refaz a página com a resposta. Aberta ao público: tudo é conferido em
 * receberOrcamento (limite por endereço, campo-armadilha, validação, chave de idempotência) e de novo no
 * banco. Nenhum dado interno volta.
 */
import { headers } from "next/headers";
import { enderecoDe } from "../_partes/limite";
import { receberOrcamento, type EstadoDoOrcamento } from "../_partes/orcamento";

export async function enviarOrcamento(_antes: EstadoDoOrcamento, form: FormData): Promise<EstadoDoOrcamento> {
  const campos: Record<string, unknown> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string" && !k.startsWith("$")) campos[k] = v;
  return receberOrcamento(campos, enderecoDe(await headers()));
}
