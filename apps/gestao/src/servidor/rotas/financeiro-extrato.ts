/**
 * Rotas do extrato do banco (E30 PR 13, decisão 0079): ver as importações, as linhas e baixar o arquivo com `financeiro.ver`;
 * importar, estornar uma importação e cadastrar o modelo de colunas do CSV com `financeiro.gerenciar`. A permissão é conferida no domínio antes de
 * qualquer outra coisa; o arquivo (até 5 MB, em base64) só é lido depois de conferir quem pede.
 */
import { EXTRATO_BYTES_MAXIMO, arquivoDoExtrato, cadastrarModeloDeExtrato, estornarImportacaoDoExtrato, exigir, importarExtrato, verExtratos, verLinhasDoExtrato } from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro } from "./base";

/** O corpo do envio: o arquivo em base64 (4 letras a cada 3 bytes) e os outros campos. */
const LIMITE_DO_EXTRATO = Math.ceil(EXTRATO_BYTES_MAXIMO / 3) * 4 + 16 * 1024;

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

export const verExtratosRota = seguro(async (req) => json(await verExtratos(obterBanco(), await ator(req), parametros(req, ["contaId"]))));
export const verLinhasDoExtratoRota = seguro(async (req) => json(await verLinhasDoExtrato(obterBanco(), await ator(req), parametros(req, ["contaId", "de", "ate", "importacaoId"]))));
/** O arquivo vem em base64: a permissão é conferida ANTES de ler o corpo; o domínio confere de novo, com a loja. */
export const importarExtratoRota = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "financeiro.gerenciar", { tipo: "fin_extrato_importacao" });
  const corpo = await corpoJsonLimitado(req, LIMITE_DO_EXTRATO, "Arquivo grande demais: o extrato vai até 5 MB. Baixe um período menor.");
  const r = await importarExtrato(db, a, corpo);
  return json(r, r.repetida ? 200 : 201);
});
/** Desfazer uma importação errada (M2 da revisão do PR 787): um registro novo, com motivo; nada se apaga. */
export const estornarImportacaoDoExtratoRota = seguro(async (req) => json(await estornarImportacaoDoExtrato(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const cadastrarModeloDeExtratoRota = seguro(async (req) => json(await cadastrarModeloDeExtrato(obterBanco(), await ator(req), await corpoJsonLimitado(req, 4096, "Dados inválidos.")), 201));
/** O arquivo original, só para baixar (nunca aberto dentro da gestão): sem o navegador adivinhar o tipo nem executar nada. */
export const baixarArquivoDoExtrato = seguro(async (req) => {
  const f = await arquivoDoExtrato(obterBanco(), await ator(req), new URL(req.url).searchParams.get("id"));
  const nome = f.nome.replace(/[^0-9A-Za-z._ -]/g, "_");
  return new Response(new Uint8Array(f.conteudo), {
    status: 200,
    headers: {
      "content-type": f.tipo,
      "content-length": String(f.conteudo.length),
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-disposition": `attachment; filename="${nome}"; filename*=UTF-8''${encodeURIComponent(f.nome)}`,
    },
  });
});
