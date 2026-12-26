/** Rotas da loja online e do site: preços, regras e área de entrega, contas ligadas, pedidos de empresas e o painel do site. */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  arquivoDaFotoDoSite,
  cancelarAgendamentoDoSite,
  catalogoDoSite,
  escolherAlmocoDoDia,
  fotoDaEquipe,
  registrarAutorizacaoDaEquipe,
  retirarAutorizacaoDaEquipe,
  salvarModeloDaAutorizacao,
  verEquipeDoSite,
  verMedicaoDoSite,
  verAlmocoDaSemana,
  conferirVersaoDoSite,
  criarPaginaDoSite,
  criarPreviaDoSite,
  devolverPedidoDoSite,
  enviarFotoDoSite,
  listarFotosDoSite,
  listarPaginasDoSite,
  pedirPublicacaoDoSite,
  publicarVersaoDoSite,
  restaurarVersaoDoSite,
  salvarRascunhoDoSite,
  tirarPaginaDoSiteDoAr,
  verPaginaDoSite,
  verLojaOnline,
  salvarConfigDaLojaOnline,
  salvarPagarNaEntrega,
  salvarBairroDaLojaOnline,
  ErroDeRegra,
  exigir,
  mudarPrecoNoSite,
  verPrecosNoSite,
  listarOrcamentos,
  mudarSituacaoDoOrcamento,
  verOrcamento,
  gerarMeuCodigoDaLoja,
  situacaoDoMeuCodigoDaLoja,
  decidirPagarNaEntrega,
  liberarPagarNaEntrega,
  paraDecidirDoPagarNaEntrega,
  suspensoesDoPagarNaEntrega,
} from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro, respostaDeFoto, fotoQueNaoMuda, LIMITE_DA_FOTO } from "./base";

// ---------- "Ligar minha conta da loja online" (decisão 0061; loja_online.ligar_minha_conta) ----------
/** GET: se há código aberto (até quando; o código não aparece de novo) e se a conta da loja já está ligada. */
export const verMeuCodigoDaLoja = seguro(async (req) => json(await situacaoDoMeuCodigoDaLoja(obterBanco(), await ator(req))));
/** POST (corpo vazio): gera o código da própria pessoa; o anterior acaba. Sem cache, como toda resposta (o código aparece uma vez). */
export const gerarCodigoDaLoja = seguro(async (req) =>
  json(await gerarMeuCodigoDaLoja(obterBanco(), await ator(req), await corpoJsonLimitado(req, 256, "Dados inválidos."))),
);
// ---------- site: preço por página (E25.2, decisão 0040 item 4) ----------
export const verPrecosDoSite = seguro(async (req) => json(await verPrecosNoSite(obterBanco(), await ator(req))));
export const mudarPrecoDoSite = seguro(async (req) => json(await mudarPrecoNoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
// ---------- loja online (E26 parte 1, decisão 0051): regras e área de entrega (delivery.configurar) ----------
export const verLojaOnlineNaGestao = seguro(async (req) => json(await verLojaOnline(obterBanco(), await ator(req))));
export const gravarRegrasDaLojaOnline = seguro(async (req) => json(await salvarConfigDaLojaOnline(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
// Pagar na entrega (E29 parte 5, decisão 0073, H60): só os sócios e o programador ligam e mudam os limites.
// As contas suspensas do pagar na entrega (revisão do PR 414, M2): só os sócios veem e liberam, com o motivo.
export const verSuspensoesDoPagarNaEntrega = seguro(async (req) => json(await suspensoesDoPagarNaEntrega(obterBanco(), await ator(req))));
export const liberarOPagarNaEntrega = seguro(async (req) => json(await liberarPagarNaEntrega(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Liberação inválida."))));
// O Não entregue com "Outro motivo" (H79): os sócios decidem se suspendem a conta e o telefone.
export const verParaDecidirDoPagarNaEntrega = seguro(async (req) => json(await paraDecidirDoPagarNaEntrega(obterBanco(), await ator(req))));
export const decidirOPagarNaEntrega = seguro(async (req) => json(await decidirPagarNaEntrega(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Decisão inválida."))));
export const gravarPagarNaEntrega = seguro(async (req) => json(await salvarPagarNaEntrega(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const gravarBairroDaLojaOnline = seguro(async (req) => json(await salvarBairroDaLojaOnline(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
// ---------- Para empresas: pedidos de orçamento do site (E25.3, RC-07 §3.3) ----------
export const verOrcamentosDeEmpresas = seguro(async (req) => json(await listarOrcamentos(obterBanco(), await ator(req), { situacao: new URL(req.url).searchParams.get("situacao") ?? "todos" })));
export const verOrcamentoDeEmpresa = seguro(async (req) => json(await verOrcamento(obterBanco(), await ator(req), { id: new URL(req.url).searchParams.get("id") ?? "" })));
export const mudarSituacaoDeOrcamento = seguro(async (req) => json(await mudarSituacaoDoOrcamento(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
// ---------- painel do site, o CMS base (E25.4, decisão 0052; migração 0069) ----------
// Ler e gravar rascunho: site.editar. Publicar, agendar, tirar do ar, cancelar e devolver: site.publicar (no domínio).
const chaveDaUrl = (req: Request) => (new URL(req.url).searchParams.get("chave") ?? "").slice(0, 80);
/** Uma página de conteúdo cabe em 200 mil letras (o domínio confere de novo); o resto do corpo é pouco. */
const LIMITE_DO_RASCUNHO = 300 * 1024;
export const verPaginasDoSite = seguro(async (req) => json(await listarPaginasDoSite(obterBanco(), await ator(req))));
export const criarPaginaNoSite = seguro(async (req) => json(await criarPaginaDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos.")), 201));
export const verUmaPaginaDoSite = seguro(async (req) => json(await verPaginaDoSite(obterBanco(), await ator(req), { chave: chaveDaUrl(req) })));
export const salvarRascunhoNoSite = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  // Permissão antes de ler o corpo (o conteúdo de uma página pode ser grande).
  await exigir(db, a, "site.editar", { tipo: "site_pagina" });
  return json(await salvarRascunhoDoSite(db, a, await corpoJsonLimitado(req, LIMITE_DO_RASCUNHO, "Conteúdo grande demais para uma página.")));
});
export const restaurarVersaoNoSite = seguro(async (req) => json(await restaurarVersaoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const conferirVersaoNoSite = seguro(async (req) => json(await conferirVersaoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const pedirPublicacaoNoSite = seguro(async (req) => json(await pedirPublicacaoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const devolverPedidoNoSite = seguro(async (req) => json(await devolverPedidoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));
export const publicarVersaoNoSite = seguro(async (req) => json(await publicarVersaoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const tirarPaginaDoAr = seguro(async (req) => json(await tirarPaginaDoSiteDoAr(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const cancelarAgendamentoNoSite = seguro(async (req) => json(await cancelarAgendamentoDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));

// E25.5 (decisão 0054): as categorias e os produtos que o site mostra (para escolher no editor) e o almoço da semana.
export const verCatalogoDoSite = seguro(async (req) => json(await catalogoDoSite(obterBanco(), await ator(req))));
export const verAlmocoDoSite = seguro(async (req) => json(await verAlmocoDaSemana(obterBanco(), await ator(req))));
export const escolherAlmocoNoSite = seguro(async (req) => json(await escolherAlmocoDoDia(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos."))));

// E25.7 (decisão 0056): as visitas do site (medição própria, só contagens) no período pedido (7, 30 ou 90 dias).
export const verVisitasDoSite = seguro(async (req) => {
  const d = new URL(req.url).searchParams.get("dias");
  return json(await verMedicaoDoSite(obterBanco(), await ator(req), { dias: d && /^[0-9]{1,3}$/.test(d) ? Number(d) : d === null ? undefined : -1 }));
});

// E25.6 (decisão 0055): equipe no site, com a autorização de imagem de cada pessoa. Tudo com `equipe.site` (no domínio);
// a permissão é conferida ANTES de ler o corpo (a foto vem junto, até 8 MB em base64).
export const verEquipeNoSite = seguro(async (req) => json(await verEquipeDoSite(obterBanco(), await ator(req))));
export const registrarAutorizacaoNoSite = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "equipe.site", { tipo: "equipe_autorizacao" });
  return json(await registrarAutorizacaoDaEquipe(db, a, await corpoJsonLimitado(req, LIMITE_DA_FOTO, "Foto grande demais: o máximo é 8 MB.")), 201);
});
export const retirarAutorizacaoNoSite = seguro(async (req) => json(await retirarAutorizacaoDaEquipe(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const salvarModeloDaAutorizacaoNoSite = seguro(async (req) => json(await salvarModeloDaAutorizacao(obterBanco(), await ator(req), await corpoJsonLimitado(req, 40 * 1024, "Texto grande demais."))));
/** Miniatura de um cartão da equipe (só para quem cuida da equipe no site; nunca em cache compartilhado). */
export const verFotoDaEquipe = seguro(async (req) => {
  const conteudo = await fotoDaEquipe(obterBanco(), await ator(req), new URL(req.url).searchParams.get("codigo"));
  return respostaDeFoto(conteudo, "image/webp", { "cache-control": "private, no-store" });
});

/** Endereço do site para o link da prévia: ENDERECO_DO_SITE ou, sem ele, o da gestão com "site." / porta + 2. */
function enderecoDoSite(req: Request): string {
  const fixo = process.env.ENDERECO_DO_SITE;
  if (fixo && URL.canParse(fixo)) return new URL(fixo).origin;
  const u = new URL(req.url);
  const host = req.headers.get("host") ?? u.host;
  const [nome, porta] = host.split(":");
  const proto = req.headers.get("x-forwarded-proto") === "https" || u.protocol === "https:" ? "https:" : "http:";
  if (nome!.startsWith("gestao.")) return `${proto}//site.${nome!.slice(7)}${porta ? `:${porta}` : ""}`;
  return `${proto}//${nome}${porta ? `:${Number(porta) + 2}` : ""}`;
}
/** Link da prévia (30 minutos), já com o endereço do site. */
export const criarPreviaNoSite = seguro(async (req) => {
  const r = await criarPreviaDoSite(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."));
  return json({ url: `${enderecoDoSite(req)}${r.caminho}`, expiraEm: r.expiraEm });
});

export const verFotosDoSite = seguro(async (req) => json(await listarFotosDoSite(obterBanco(), await ator(req))));
/** Foto nova para a biblioteca: a permissão é conferida ANTES de ler o arquivo (até 8 MB em base64). */
export const enviarFotoNoSite = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "site.editar", { tipo: "site_foto" });
  return json(await enviarFotoDoSite(db, a, await corpoJsonLimitado(req, LIMITE_DA_FOTO, "Foto grande demais: o máximo é 8 MB.")), 201);
});

/** A pasta das fotos que vieram com o site (apps/site/public/fotos), achada a partir da raiz do repositório. */
function pastaDasFotosDaCasa(): string | null {
  let d = process.cwd();
  for (let i = 0; i < 6; i++) {
    const p = join(d, "apps", "site", "public", "fotos");
    if (existsSync(p)) return p;
    d = dirname(d);
  }
  return null;
}
/** O arquivo de uma foto da biblioteca (para a miniatura no painel). A foto de um código nunca muda. */
export const verFotoDoSite = seguro(async (req) => {
  const f = await arquivoDaFotoDoSite(obterBanco(), await ator(req), new URL(req.url).searchParams.get("codigo"));
  let conteudo = f.conteudo;
  if (!conteudo && f.arquivo) {
    const pasta = pastaDasFotosDaCasa();
    // O nome vem do banco e o banco só aceita letras minúsculas, números e "-" (sem barra nem ponto).
    conteudo = pasta && /^[a-z0-9-]+$/.test(f.arquivo) ? await readFile(join(pasta, `${f.arquivo}.webp`)).catch(() => null) : null;
  }
  if (!conteudo) throw new ErroDeRegra("nao_encontrado", "Foto não encontrada.");
  return respostaDeFoto(conteudo, "image/webp", fotoQueNaoMuda(f.codigo));
});
