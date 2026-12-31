/** Rotas do financeiro: contas dos funcionários, faturamento, sorveteria e convênios. */
import {
  pedidosDeVinculo,
  decidirPedidoDeVinculo,
  desfazerVinculo,
  exigir,
  lancarDiaDaSorveteria,
  telaDoDiaDaSorveteria,
  acrescentarPessoasEmLote,
  aplicarConvenio,
  conveniosNoCaixa,
  listarConvenios,
  salvarConvenio,
  salvarPessoaDoConvenio,
  verConvenio,
  estornarQuitacaoDaFatura,
  extratoDaFatura,
  faturasDoMes,
  fecharFatura,
  quitarFatura,
  contasAReceberDosFuncionarios,
  extratoParaOFinanceiro,
  faturamentoDoPeriodo,
  mudarAvisoDaConta,
  origemDoFaturamento,
  verAvisoDaConta,
  aPagarAosMotoboys,
  registrarAjusteDaPrestacao,
} from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro, idDaUrl } from "./base";

// ---------- financeiro básico (E21 parte 1, decisão 0044) ----------
/** Só os parâmetros que vieram (o domínio recusa o que sobrar ou faltar). */
function parametros(req: Request, nomes: readonly string[]): Record<string, string> {
  const q = new URL(req.url).searchParams;
  const saida: Record<string, string> = {};
  for (const n of nomes) {
    const v = q.get(n);
    if (v !== null) saida[n] = v.slice(0, 60);
  }
  return saida;
}
export const verFaturamento = seguro(async (req) => json(await faturamentoDoPeriodo(obterBanco(), await ator(req), parametros(req, ["de", "ate"]))));
export const verOrigemDoFaturamento = seguro(async (req) => {
  const { sessao, ...resto } = parametros(req, ["de", "ate", "grupo", "dia", "forma", "bandeira", "canal", "sessao", "semCaixa"]);
  return json(await origemDoFaturamento(obterBanco(), await ator(req), { ...resto, ...(sessao !== undefined ? { sessaoId: idDaUrl(req, "sessao") } : {}) }));
});
/** A pagar aos motoboys (E29 parte 3, decisão 0073): as prestações fechadas e o devido de cada motoboy, só para o financeiro. */
export const verAPagarAosMotoboys = seguro(async (req) => {
  const { dias } = parametros(req, ["dias"]);
  return json(await aPagarAosMotoboys(obterBanco(), await ator(req), dias !== undefined ? { dias: /^[0-9]{1,3}$/.test(dias) ? Number(dias) : -1 } : {}));
});
/** A diferença em dinheiro de uma prestação do motoboy (E29 parte 3; revisão do PR 409, M1): quem cuida do financeiro. */
export const ajustarPrestacaoDoMotoboy = seguro(async (req) => json(await registrarAjusteDaPrestacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Diferença inválida."))));
export const verContasAReceber = seguro(async (req) => json(await contasAReceberDosFuncionarios(obterBanco(), await ator(req), parametros(req, ["mes"]))));
export const verExtratoParaOFinanceiro = seguro(async (req) => json(await extratoParaOFinanceiro(obterBanco(), await ator(req), { funcionarioId: idDaUrl(req, "id") })));
export const verAvisoDaContaDoFuncionario = seguro(async (req) => json(await verAvisoDaConta(obterBanco(), await ator(req))));
export const gravarAvisoDaContaDoFuncionario = seguro(async (req) => json(await mudarAvisoDaConta(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// ---------- sorveteria 60 Sabores: o fechamento do dia (E21 parte 3, decisão 0046) ----------
// Lançar = sorveteria.lancar (supervisor e gerência): a rota confere a permissão ANTES de ler o corpo (quem não pode
// nem tem o corpo lido) e o domínio confere de novo; os números de volta só para quem vê o faturamento. Nunca escreve no
// sistema da franquia.
export const verDiaDaSorveteria = seguro(async (req) => json(await telaDoDiaDaSorveteria(obterBanco(), await ator(req), parametros(req, ["dia"]))));
export const lancarODiaDaSorveteria = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "sorveteria.lancar", { tipo: "sorveteria_dia" });
  return json(await lancarDiaDaSorveteria(db, a, await corpoJsonLimitado(req, 4096, "Dados inválidos.")));
});
// ---------- convênio de almoço para empresas (E21 parte 4, S9, decisão 0047) ----------
export const verConvenios = seguro(async (req) => json(await listarConvenios(obterBanco(), await ator(req))));
export const gravarConvenio = seguro(async (req) => json(await salvarConvenio(obterBanco(), await ator(req), await corpoJsonLimitado(req, 8192, "Dados inválidos."))));
export const verUmConvenio = seguro(async (req) => json(await verConvenio(obterBanco(), await ator(req), { id: idDaUrl(req, "id") })));
export const gravarPessoaDoConvenio = seguro(async (req) => json(await salvarPessoaDoConvenio(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
/** A lista colada vai até 128 KB: a permissão é conferida ANTES de ler (Portão 3, A2); o domínio confere de novo, com a unidade. */
export const gravarPessoasDoConvenio = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "convenios.gerenciar", { tipo: "convenio" });
  return json(await acrescentarPessoasEmLote(db, a, await corpoJsonLimitado(req, 131072, "Lista grande demais.")));
});
export const verConveniosNoCaixa = seguro(async (req) => json(await conveniosNoCaixa(obterBanco(), await ator(req))));
export const aplicarConvenioNoCaixa = seguro(async (req) => json(await aplicarConvenio(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const verFaturasDasEmpresas = seguro(async (req) => json(await faturasDoMes(obterBanco(), await ator(req), parametros(req, ["mes"]))));
export const verExtratoDaFatura = seguro(async (req) => {
  const { mes, pagina } = parametros(req, ["mes", "pagina"]);
  return json(await extratoDaFatura(obterBanco(), await ator(req), { convenioId: idDaUrl(req, "convenio"), mes: mes ?? "", ...(pagina ? { pagina } : {}) }));
});
export const fecharFaturaDaEmpresa = seguro(async (req) => json(await fecharFatura(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const quitarFaturaDaEmpresa = seguro(async (req) => json(await quitarFatura(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const estornarQuitacaoDaFaturaDaEmpresa = seguro(async (req) => json(await estornarQuitacaoDaFatura(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
// Pedidos de vínculo da loja online com os convênios (E26 parte 2, decisão 0053): convenios.gerenciar aprova, recusa e desfaz.
export const verPedidosDeVinculo = seguro(async (req) => json(await pedidosDeVinculo(obterBanco(), await ator(req))));
export const decidirVinculoDoConvenio = seguro(async (req) => json(await decidirPedidoDeVinculo(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const desfazerVinculoDoConvenio = seguro(async (req) => json(await desfazerVinculo(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
