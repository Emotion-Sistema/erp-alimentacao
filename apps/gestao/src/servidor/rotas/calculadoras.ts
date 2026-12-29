/**
 * Rotas das calculadoras (E32, RC-16, decisão 0083). Só leem e calculam: nenhuma grava. A permissão de cada calculadora é
 * conferida no domínio (`exigirCalculadora`), nunca só na tela.
 */
import { calcularRendimentoNaCalculadora, converterNaCalculadora, escalarReceitaNaCalculadora, opcoesDaEscala, opcoesDoConversor, verCalculadorasDoCargo } from "@erp/dominio";
import { corpoJson, json } from "../http";
import { ator, obterBanco, seguro } from "./base";

/** A lista das calculadoras que o cargo ativo vê (tela Calculadoras): cadastros.ver. */
export const verCalculadoras = seguro(async (req) => json(await verCalculadorasDoCargo(obterBanco(), await ator(req))));
/** Conversor: as unidades padrão e os ingredientes ativos com as embalagens ativas (sem custo). */
export const verOpcoesDoConversor = seguro(async (req) => json(await opcoesDoConversor(obterBanco(), await ator(req))));
/** Conversor: a conta (POST com o corpo da conta; não grava nada). */
export const converterUnidades = seguro(async (req) => json(await converterNaCalculadora(obterBanco(), await ator(req), await corpoJson(req))));
/** Escala de receita (PR 2): as fichas ativas com receita (sem custo). */
export const verOpcoesDaEscala = seguro(async (req) => json(await opcoesDaEscala(obterBanco(), await ator(req))));
/** Escala de receita: a conta (POST com o corpo da conta; não grava nada). */
export const calcularEscala = seguro(async (req) => json(await escalarReceitaNaCalculadora(obterBanco(), await ator(req), await corpoJson(req))));
/** Rendimento (fator de correção e de cocção): a conta; o custo em R$ só para quem tem custos.ver. Não grava nada. */
export const calcularOsFatores = seguro(async (req) => json(await calcularRendimentoNaCalculadora(obterBanco(), await ator(req), await corpoJson(req))));
