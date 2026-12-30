/**
 * Rotas das despesas fixas (E30 PR 7, decisão 0079, H13 com a resposta R5): lançar e mudar o modelo e lançar a conta do mês
 * com `financeiro.despesas_fixas` (sócios, administrador e programador); aprovar o modelo com `financeiro.contas_pagar_aprovar`
 * (sócios e programador); ver e listar com `financeiro.ver`. A permissão é conferida no domínio antes de qualquer outra coisa.
 */
import { aprovarDespesaFixa, lancarContaDoMesDaDespesaFixa, lancarDespesaFixa, listarDespesasFixas, mudarDespesaFixa, verDespesaFixa } from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro, idDaUrl } from "./base";

export const verDespesasFixas = seguro(async (req) => json(await listarDespesasFixas(obterBanco(), await ator(req))));
export const verUmaDespesaFixa = seguro(async (req) => json(await verDespesaFixa(obterBanco(), await ator(req), { id: idDaUrl(req, "id") })));
export const lancarUmaDespesaFixa = seguro(async (req) => json(await lancarDespesaFixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 8192, "Dados inválidos.")), 201));
export const mudarUmaDespesaFixa = seguro(async (req) => json(await mudarDespesaFixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 8192, "Dados inválidos."))));
export const aprovarUmaDespesaFixa = seguro(async (req) => json(await aprovarDespesaFixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const lancarContaDoMesDeUmaDespesaFixa = seguro(async (req) =>
  json(await lancarContaDoMesDaDespesaFixa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos.")), 201),
);
