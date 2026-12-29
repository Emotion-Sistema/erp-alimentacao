/**
 * Rotas dos Painéis (E33, decisão 0081): a lista que forma cada número ("o número abre a origem"). A página dos painéis é
 * montada no servidor (sem rota); esta rota é a da gaveta. Só leitura; o domínio confere `paineis.ver` e a permissão do
 * número antes de ler (recusa na auditoria).
 */
import { origemDoNumero, pedidoDoEndereco } from "@erp/dominio";
import { json } from "../http";
import { ator, obterBanco, seguro } from "./base";

export const verOrigemDoNumero = seguro(async (req) => json(await origemDoNumero(obterBanco(), await ator(req), pedidoDoEndereco(new URL(req.url).searchParams))));
