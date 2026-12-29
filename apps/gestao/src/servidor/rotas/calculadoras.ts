/**
 * Rotas das calculadoras (E32, RC-16, decisão 0083). Só leem e calculam: nenhuma grava. A permissão de cada calculadora é
 * conferida no domínio (`exigirCalculadora`), nunca só na tela.
 */
import { converterNaCalculadora, opcoesDoConversor, verCalculadorasDoCargo } from "@erp/dominio";
import { corpoJson, json } from "../http";
import { ator, obterBanco, seguro } from "./base";

/** A lista das calculadoras que o cargo ativo vê (tela Calculadoras): cadastros.ver. */
export const verCalculadoras = seguro(async (req) => json(await verCalculadorasDoCargo(obterBanco(), await ator(req))));
/** Conversor: as unidades padrão e os ingredientes ativos com as embalagens ativas (sem custo). */
export const verOpcoesDoConversor = seguro(async (req) => json(await opcoesDoConversor(obterBanco(), await ator(req))));
/** Conversor: a conta (POST com o corpo da conta; não grava nada). */
export const converterUnidades = seguro(async (req) => json(await converterNaCalculadora(obterBanco(), await ator(req), await corpoJson(req))));
