/**
 * Rotas das taxas do cartão e dos valores a receber (E30 PR 11, decisão 0079; H16 com a resposta R4): ver os valores a receber
 * e o cadastro das taxas com `financeiro.ver`; cadastrar e mudar uma taxa com `financeiro.gerenciar`. A permissão é conferida no
 * domínio antes de qualquer outra coisa. O cálculo dos valores a receber é só do worker (nenhuma rota o chama).
 */
import { cadastrarTaxa, mudarTaxa, valoresAReceber, verTaxas } from "@erp/dominio";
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

export const verValoresAReceberRota = seguro(async (req) => json(await valoresAReceber(obterBanco(), await ator(req), periodo(req))));
export const verTaxasRota = seguro(async (req) => json(await verTaxas(obterBanco(), await ator(req))));
export const cadastrarTaxaRota = seguro(async (req) => json(await cadastrarTaxa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos.")), 201));
export const mudarTaxaRota = seguro(async (req) => json(await mudarTaxa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
