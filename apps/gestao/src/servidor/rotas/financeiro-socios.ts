/**
 * Rotas do movimento dos sócios (E30 PR 9, decisão 0079, H19; resposta R6: "Somente sócios"): ver, lançar e estornar com
 * `financeiro.socios` (os dois sócios e o programador). A permissão é conferida no domínio antes de qualquer outra coisa.
 */
import { estornarMovimentoDoSocio, lancarMovimentoDoSocio, verMovimentoDosSocios } from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro } from "./base";

/** Só os parâmetros que vieram (o domínio recusa o que sobrar). */
function periodo(req: Request): Record<string, string> {
  const q = new URL(req.url).searchParams;
  const saida: Record<string, string> = {};
  for (const n of ["de", "ate"]) {
    const v = q.get(n);
    if (v !== null) saida[n] = v.slice(0, 20);
  }
  return saida;
}

export const verMovimentoDosSociosRota = seguro(async (req) => json(await verMovimentoDosSocios(obterBanco(), await ator(req), periodo(req))));
export const lancarMovimentoDoSocioRota = seguro(async (req) => json(await lancarMovimentoDoSocio(obterBanco(), await ator(req), await corpoJsonLimitado(req, 4096, "Dados inválidos.")), 201));
export const estornarMovimentoDoSocioRota = seguro(async (req) => json(await estornarMovimentoDoSocio(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
