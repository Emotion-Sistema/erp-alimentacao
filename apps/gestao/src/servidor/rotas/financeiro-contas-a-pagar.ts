/**
 * Rotas das contas a pagar (E30 PR 2, decisão 0079): lançar, mudar, cancelar, anexar e conferir o boleto com
 * `financeiro.gerenciar`; ver, listar e baixar o anexo com `financeiro.ver`. A permissão é conferida no domínio antes de
 * qualquer outra coisa; o anexo (até 8 MB em base64) só é lido depois de conferir quem pede.
 */
import {
  anexarNaContaAPagar,
  arquivoDoComprovanteDaBaixa,
  estornarPagamentoDaConta,
  pagarContaAPagar,
  aprovarContaAPagar,
  arquivoDoAnexoDaConta,
  cancelarContaAPagar,
  conferirBoleto,
  exigir,
  lancarContaAPagar,
  listarContasAPagar,
  listarFaturasDoCartao,
  mudarContaAPagar,
  verContaAPagar,
} from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro, idDaUrl, LIMITE_DA_FOTO } from "./base";

/** Só os parâmetros que vieram (o domínio recusa o que sobrar). */
function parametros(req: Request, nomes: readonly string[]): Record<string, string> {
  const q = new URL(req.url).searchParams;
  const saida: Record<string, string> = {};
  for (const n of nomes) {
    const v = q.get(n);
    if (v !== null) saida[n] = v.slice(0, 20);
  }
  return saida;
}

export const verContasAPagar = seguro(async (req) => json(await listarContasAPagar(obterBanco(), await ator(req), parametros(req, ["situacao", "limite"]))));
/** As faturas do cartão de crédito da empresa (E30 PR 6b): `financeiro.ver`, conferido no domínio. */
export const verFaturasDoCartao = seguro(async (req) => json(await listarFaturasDoCartao(obterBanco(), await ator(req))));
export const verUmaContaAPagar = seguro(async (req) => json(await verContaAPagar(obterBanco(), await ator(req), { id: idDaUrl(req, "id") })));
export const lancarUmaContaAPagar = seguro(async (req) => json(await lancarContaAPagar(obterBanco(), await ator(req), await corpoJsonLimitado(req, 65536, "Dados inválidos.")), 201));
export const mudarUmaContaAPagar = seguro(async (req) => json(await mudarContaAPagar(obterBanco(), await ator(req), await corpoJsonLimitado(req, 65536, "Dados inválidos."))));
export const cancelarUmaContaAPagar = seguro(async (req) => json(await cancelarContaAPagar(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
/** Aprovar (E30 PR 3): só os sócios e o programador (P1: "Programador aprova"); o domínio e o banco conferem. */
export const aprovarUmaContaAPagar = seguro(async (req) => json(await aprovarContaAPagar(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const conferirUmBoleto = seguro(async (req) => json(await conferirBoleto(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
/** O arquivo vem em base64: a permissão é conferida ANTES de ler o corpo; o domínio confere de novo, com a loja. */
export const anexarNaContaAPagarRota = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "financeiro.gerenciar", { tipo: "fin_conta_pagar_anexo" });
  const corpo = await corpoJsonLimitado(req, LIMITE_DA_FOTO, "Arquivo grande demais: foto até 8 MB, PDF até 5 MB.");
  return json(await anexarNaContaAPagar(db, a, corpo), 201);
});
/** Um arquivo da conta (anexo ou comprovante), só para baixar (nunca aberto dentro da gestão): sem o navegador adivinhar o tipo nem executar nada. */
function respostaDeArquivo(f: { conteudo: Buffer; tipo: string; nome: string }): Response {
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
}
export const baixarAnexoDaContaAPagar = seguro(async (req) => respostaDeArquivo(await arquivoDoAnexoDaConta(obterBanco(), await ator(req), new URL(req.url).searchParams.get("id"))));
/** Pagar (E30 PR 4): o comprovante vem em base64; a permissão é conferida ANTES de ler o corpo; o domínio confere de novo. */
export const pagarUmaContaAPagar = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "financeiro.gerenciar", { tipo: "fin_conta_pagar_baixa" });
  const corpo = await corpoJsonLimitado(req, LIMITE_DA_FOTO, "Arquivo grande demais: foto até 8 MB, PDF até 5 MB.");
  return json(await pagarContaAPagar(db, a, corpo), 201);
});
export const estornarPagamentoDeUmaConta = seguro(async (req) => json(await estornarPagamentoDaConta(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const baixarComprovanteDoPagamento = seguro(async (req) => respostaDeArquivo(await arquivoDoComprovanteDaBaixa(obterBanco(), await ator(req), new URL(req.url).searchParams.get("id"))));
