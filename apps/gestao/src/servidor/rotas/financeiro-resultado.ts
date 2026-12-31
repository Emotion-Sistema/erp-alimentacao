/**
 * Rotas do Resultado do mês (E30 PR 18, decisão 0079): o resultado do mês e a origem de cada número, só leitura, com
 * `financeiro.ver` (os sócios, o administrador, o financeiro e o programador). A origem do pró-labore pede também
 * `financeiro.socios` (só os sócios e o programador, resposta R6). A permissão é conferida no domínio antes de qualquer leitura.
 */
import { origemDoResultado, resultadoDoMes } from "@erp/dominio";
import { json } from "../http";
import { obterBanco, ator, seguro } from "./base";

/** Só os parâmetros que vieram, cortados (o domínio recusa o que sobrar ou vier fora do formato). */
function parametros(req: Request, nomes: readonly string[]): Record<string, string> {
  const q = new URL(req.url).searchParams;
  const saida: Record<string, string> = {};
  for (const n of nomes) {
    const v = q.get(n);
    if (v !== null) saida[n] = v.slice(0, 20);
  }
  return saida;
}

export const verResultadoDoMes = seguro(async (req) => json(await resultadoDoMes(obterBanco(), await ator(req), parametros(req, ["mes", "regime"]))));
export const verOrigemDoResultado = seguro(async (req) => json(await origemDoResultado(obterBanco(), await ator(req), parametros(req, ["mes", "regime", "linha", "frente"]))));
