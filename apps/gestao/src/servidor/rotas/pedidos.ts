/** Rotas dos pedidos: a comanda do atendente e a comanda pelo QR da mesa. */
import {
  abrirPedido,
  lancarItem,
  mudarItem,
  tirarItem,
  enviarRodada,
  desistirDoPedido,
  listarAlteracoes,
  acompanharEstimativas,
  cuidarDoCelular,
  gerarQrDaMesa,
  senhaParaImprimir,
} from "@erp/dominio";
import QRCode from "qrcode";
import { corpoJson, json } from "../http";
import { obterBanco, obterBancoDoEnvio, ator, seguro, idDaUrl, recusarOutroSite } from "./base";

// ---------- comanda do atendente (E13 parte 1, decisão 0034) ----------
// O domínio confere a permissão antes de ler o corpo. Toda ação que grava aceita uma chave (o aparelho
// repete a mesma chave se a internet cair) ou usa valores absolutos: o toque repetido vale uma vez.
export const abrirUmPedido = seguro(async (req) => json(await abrirPedido(obterBanco(), await ator(req), await corpoJson(req))));
export const lancarItemNoPedido = seguro(async (req) => json(await lancarItem(obterBanco(), await ator(req), await corpoJson(req))));
export const mudarItemDoPedido = seguro(async (req) => json(await mudarItem(obterBanco(), await ator(req), await corpoJson(req))));
export const tirarItemDoPedido = seguro(async (req) => json(await tirarItem(obterBanco(), await ator(req), await corpoJson(req))));
export const enviarParaAProducao = seguro(async (req) => {
  const r = await enviarRodada(obterBanco(), await ator(req), await corpoJson(req), { filaDoEnvio: obterBancoDoEnvio() });
  // O prometido ao cliente sai na hora (o worker também grava, se isto falhar).
  if (!r.repetido && r.tickets.length) await gravarPrometidoSemFalhar(r.rodadaId);
  return json(r);
});
async function gravarPrometidoSemFalhar(rodadaId: number) {
  try {
    await acompanharEstimativas(obterBanco(), { rodadaIds: [rodadaId], soPrometido: true });
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: "prometido da rodada depois do envio", detalhe: (e as Error)?.message }));
  }
}
// ---------- comanda pelo QR da mesa (E13 parte 3) ----------

/** Endereço da loja para o QR: ENDERECO_DA_LOJA ou, sem ele, o da gestão com "loja." / porta + 1. */
function enderecoDaLoja(req: Request): string {
  const fixo = process.env.ENDERECO_DA_LOJA;
  if (fixo && URL.canParse(fixo)) return new URL(fixo).origin;
  const u = new URL(req.url);
  const host = req.headers.get("host") ?? u.host;
  const [nome, porta] = host.split(":");
  const proto = req.headers.get("x-forwarded-proto") === "https" || u.protocol === "https:" ? "https:" : "http:";
  if (nome!.startsWith("gestao.")) return `${proto}//loja.${nome!.slice(7)}${porta ? `:${porta}` : ""}`;
  return `${proto}//${nome}${porta ? `:${Number(porta) + 1}` : ""}`;
}

// ---------- o papel da senha do balcão (plano da senha para todos, PR 9; decisão 0077) ----------

/**
 * GET /api/pedidos/senha?id=N: a senha, a hora, o tipo e o QR do "Acompanhe" para a página de impressão em 80 mm. Quem vê a
 * comanda pode (o domínio confere). Só lê (e grava a auditoria e, na primeira vez, o sal do link): vinda de outro site, recusa.
 * O link vai só dentro da imagem do QR; nunca em texto nem no registro.
 */
export const verSenhaParaImprimir = seguro(async (req) => {
  recusarOutroSite(req);
  const s = await senhaParaImprimir(obterBanco(), await ator(req), idDaUrl(req, "id"));
  const qrSvg = s.segredo ? await QRCode.toString(`${enderecoDaLoja(req)}/acompanhe/${s.segredo}`, { type: "svg", margin: 0, width: 240, errorCorrectionLevel: "M" }) : null;
  return json({ senha: s.senha, tipo: s.tipo, dia: s.dia, hora: s.hora, qrSvg });
});

export const gerarQrCodeDaMesa = seguro(async (req) => {
  const r = await gerarQrDaMesa(obterBanco(), await ator(req), await corpoJson(req));
  const link = `${enderecoDaLoja(req)}/mesa/${r.codigo}`;
  const qrSvg = await QRCode.toString(link, { type: "svg", margin: 2, width: 320, errorCorrectionLevel: "M" });
  return json({ mesa: r.mesa, nome: r.nome, link, qrSvg });
});
export const clienteVoltaAoCardapio = seguro(async (req) => json(await cuidarDoCelular(obterBanco(), await ator(req), "voltou", await corpoJson(req))));
export const chamadoAtendido = seguro(async (req) => json(await cuidarDoCelular(obterBanco(), await ator(req), "atendido", await corpoJson(req))));
export const tirarClienteDaMesa = seguro(async (req) => json(await cuidarDoCelular(obterBanco(), await ator(req), "removida", await corpoJson(req))));

/** Desistir da comanda que não mandou nada para a cozinha. */
export const desistirDaComanda = seguro(async (req) => json(await desistirDoPedido(obterBanco(), await ator(req), await corpoJson(req))));
/** Aba Alterações de pedidos (auditoria.ver): ?dias=7&motivo=lancado_errado. */
export const verAlteracoesDePedidos = seguro(async (req) => {
  const q = new URL(req.url).searchParams;
  const filtro: Record<string, string> = {};
  for (const k of ["dias", "motivo"]) {
    const v = q.get(k);
    if (v !== null) filtro[k] = v;
  }
  return json(await listarAlteracoes(obterBanco(), await ator(req), filtro));
});
