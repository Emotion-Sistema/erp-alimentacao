/** Rotas do pacote contábil (E31, decisão 0082): por enquanto, os dados da empresa que vão na capa (PR 2). */
import { salvarDadosDaEmpresa, verDadosDaEmpresa } from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro } from "./base";

/** Os dados da empresa da loja e o histórico (configuracao.gerenciar; o domínio confere). */
export const verDadosDaEmpresaDaLoja = seguro(async (req) => json(await verDadosDaEmpresa(obterBanco(), await ator(req))));
/** Grava os dados da empresa (linha nova se algo mudou). Corpo pequeno: três textos. */
export const gravarDadosDaEmpresaDaLoja = seguro(async (req) => json(await salvarDadosDaEmpresa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
