/** Rotas de importar planilha. */
import { importarFichas, conferirPlanilha, exigir, gravarPlanilha, modeloDePlanilha } from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro, LIMITE_DO_PEDIDO, mensagemDoPedidoGrande } from "./base";

/** Confere a permissão ANTES de ler o arquivo (não lê 2 MB de quem não pode importar). */
async function pedidoDeImportacao(req: Request) {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "cadastros.gerenciar", { tipo: "importacao_planilha" });
  return { db, a, corpo: await corpoJsonLimitado(req, LIMITE_DO_PEDIDO, mensagemDoPedidoGrande) };
}
/** Passo 1: lê e confere; não grava nada. */
export const conferirImportacao = seguro(async (req) => {
  const { db, a, corpo } = await pedidoDeImportacao(req);
  return json(await conferirPlanilha(db, a, corpo));
});
/** Passo 2: grava tudo ou nada (a mesma chave não importa duas vezes). */
export const gravarImportacao = seguro(async (req) => {
  const { db, a, corpo } = await pedidoDeImportacao(req);
  const r = await gravarPlanilha(db, a, corpo);
  return json(r, r.repetida ? 200 : 201);
});
/** Fichas técnicas por planilha (E08): conferir (aplicar falso) ou gravar tudo de uma vez. */
export const importarFichasDaPlanilha = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "cadastros.gerenciar", { tipo: "importacao_fichas" });
  const corpo = await corpoJsonLimitado(req, LIMITE_DO_PEDIDO, mensagemDoPedidoGrande);
  return json(await importarFichas(db, a, corpo));
});
/** Modelo de planilha para baixar (?tipo=ingredientes|produtos&formato=xlsx|csv). */
export const baixarModeloDePlanilha = seguro(async (req) => {
  const u = new URL(req.url);
  const m = await modeloDePlanilha(obterBanco(), await ator(req), u.searchParams.get("tipo"), u.searchParams.get("formato"));
  return new Response(Buffer.from(m.bytes), {
    status: 200,
    headers: {
      "content-type": m.tipoDeConteudo,
      "content-disposition": `attachment; filename="${m.nome}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
});
