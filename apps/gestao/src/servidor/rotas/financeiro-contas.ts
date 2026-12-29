/**
 * Rotas da base do financeiro completo (E30 PR 1, decisão 0079): as contas onde o dinheiro fica, o saldo inicial e o plano de
 * contas. Ver com `financeiro.ver`. Cadastrar e mudar as contas e lançar o saldo inicial com `financeiro.contas_gerenciar` (D1 da
 * 0079: sócios, administrador e programador); mudar o plano de contas com `financeiro.gerenciar`. Tudo conferido no domínio,
 * antes de qualquer outra coisa.
 */
import { lancarSaldoInicial, listarContasFinanceiras, salvarCategoriaDoPlano, salvarContaFinanceira, verPlanoDeContas } from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro } from "./base";

export const verContasFinanceiras = seguro(async (req) => json(await listarContasFinanceiras(obterBanco(), await ator(req))));
export const gravarContaFinanceira = seguro(async (req) => json(await salvarContaFinanceira(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const gravarSaldoInicial = seguro(async (req) => json(await lancarSaldoInicial(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const verOPlanoDeContas = seguro(async (req) => json(await verPlanoDeContas(obterBanco(), await ator(req))));
export const gravarCategoriaDoPlano = seguro(async (req) => json(await salvarCategoriaDoPlano(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
