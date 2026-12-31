/**
 * Rotas da conciliação do extrato (E30 PR 14, decisão 0079, H8): ver com `financeiro.ver`; conciliar, confirmar os exatos e
 * desfazer com `financeiro.gerenciar`. A permissão é conferida no domínio antes de qualquer outra coisa (e, nos envios maiores,
 * também antes de ler o corpo). Sem tela neste PR (a tela é o PR 15).
 */
import { conciliarExtrato, confirmarExatosDoExtrato, desfazerConciliacaoDoExtrato, exigir, verConciliacao } from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro } from "./base";

/** Só os parâmetros que vieram (o domínio confere cada um). */
function parametros(req: Request, nomes: readonly string[]): Record<string, string> {
  const q = new URL(req.url).searchParams;
  const saida: Record<string, string> = {};
  for (const n of nomes) {
    const v = q.get(n);
    if (v !== null) saida[n] = v.slice(0, 20);
  }
  return saida;
}

export const verConciliacaoRota = seguro(async (req) => json(await verConciliacao(obterBanco(), await ator(req), parametros(req, ["contaId", "de", "ate"]))));
/** Um par que a pessoa confirmou: 201 quando grava; 200 quando o mesmo par já estava conciliado (o clique repetido). */
export const conciliarExtratoRota = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "financeiro.gerenciar", { tipo: "fin_conciliacao" });
  const r = await conciliarExtrato(db, a, await corpoJsonLimitado(req, 64 * 1024, "Dados inválidos."));
  return json(r, r.repetida ? 200 : 201);
});
/** "Confirmar os exatos": até 200 pares de uma vez (cada um com até 500 itens). */
export const confirmarExatosDoExtratoRota = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "financeiro.gerenciar", { tipo: "fin_conciliacao" });
  return json(await confirmarExatosDoExtrato(db, a, await corpoJsonLimitado(req, 1024 * 1024, "Dados inválidos.")));
});
/** Desfazer uma conciliação: um registro novo, com motivo; nada se apaga. */
export const desfazerConciliacaoDoExtratoRota = seguro(async (req) => json(await desfazerConciliacaoDoExtrato(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
