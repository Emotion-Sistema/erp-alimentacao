/**
 * Rotas da biblioteca de mídia das TVs (E34, PR 1; decisão 0081). Toda rota confere `midia.editar` no domínio; as que recebem
 * arquivo conferem a permissão ANTES de ler o corpo (como a foto do produto). O vídeo vem em pedaços de 1 MB (o Caddy corta
 * pedidos acima de 12 MB). A tela entra no PR 6.
 */
import {
  alterarArquivoDaMidia,
  arquivoDaMidia,
  concluirVideoDaMidia,
  desistirDoEnvioDaMidia,
  enviarImagemDaMidia,
  enviarPedacoDaMidia,
  exigir,
  iniciarVideoDaMidia,
  listarMidia,
  miniaturaDaMidia,
  MIDIA_PEDACO_BYTES,
  tirarArquivoDaMidia,
} from "@erp/dominio";
import { corpoJsonLimitado, json } from "../http";
import { obterBanco, ator, seguro, seguroComId, respostaDeFoto, fotoQueNaoMuda, LIMITE_DA_FOTO } from "./base";

const corpoPequeno = async (req: Request) => (req.body ? corpoJsonLimitado(req, 1024, "Dados inválidos.") : {});
/** Um pedaço de 1 MB em base64 (cerca de 1,4 MB) e a folga do resto do JSON. */
const LIMITE_DO_PEDACO = Math.ceil(MIDIA_PEDACO_BYTES / 3) * 4 + 4 * 1024;
/** A miniatura do vídeo (até 1 MB, em base64). */
const LIMITE_DA_CONCLUSAO = Math.ceil((1024 * 1024) / 3) * 4 + 4 * 1024;
const alvo = { tipo: "midia_arquivo" } as const;

export const verMidia = seguro(async (req) => json(await listarMidia(obterBanco(), await ator(req))));

export const enviarImagemDaBiblioteca = seguro(async (req) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "midia.editar", alvo);
  const corpo = await corpoJsonLimitado(req, LIMITE_DA_FOTO, "Imagem grande demais: o máximo é 8 MB.");
  return json(await enviarImagemDaMidia(db, a, corpo), 201);
});

export const iniciarVideoDaBiblioteca = seguro(async (req) =>
  json(await iniciarVideoDaMidia(obterBanco(), await ator(req), await corpoJsonLimitado(req, 2048, "Dados inválidos.")), 201),
);

export const enviarPedacoDaBiblioteca = seguroComId(async (req, p) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "midia.editar", alvo);
  const corpo = await corpoJsonLimitado(req, LIMITE_DO_PEDACO, "Pedaço do vídeo grande demais.");
  return json(await enviarPedacoDaMidia(db, a, p.id, corpo));
});

export const concluirVideoDaBiblioteca = seguroComId(async (req, p) => {
  const db = obterBanco();
  const a = await ator(req);
  await exigir(db, a, "midia.editar", alvo);
  const corpo = req.body ? await corpoJsonLimitado(req, LIMITE_DA_CONCLUSAO, "Miniatura grande demais: o máximo é 1 MB.") : {};
  return json(await concluirVideoDaMidia(db, a, p.id, corpo));
});

export const desistirDoVideoDaBiblioteca = seguroComId(async (req, p) => json(await desistirDoEnvioDaMidia(obterBanco(), await ator(req), p.id, await corpoPequeno(req))));

export const alterarArquivoDaBiblioteca = seguroComId(async (req, p) => json(await alterarArquivoDaMidia(obterBanco(), await ator(req), p.id, await corpoPequeno(req))));

export const tirarArquivoDaBiblioteca = seguroComId(async (req, p) => json(await tirarArquivoDaMidia(obterBanco(), await ator(req), p.id, await corpoPequeno(req))));

/** A miniatura nunca muda (o arquivo não muda): pode ficar no aparelho da pessoa. */
export const verMiniaturaDaBiblioteca = seguroComId(async (req, p) => {
  const m = await miniaturaDaMidia(obterBanco(), await ator(req), p.id);
  return respostaDeFoto(m.conteudo, m.tipo, fotoQueNaoMuda(m.sha256));
});

/**
 * O arquivo inteiro, para ver na gestão: vai um pedaço por vez (sem montar os 50 MB na memória). Só o tipo dele, sem o
 * navegador adivinhar nem executar nada; o arquivo de um id nunca muda, então fica no aparelho da pessoa.
 */
export const verArquivoDaBiblioteca = seguroComId(async (req, p) => {
  const f = await arquivoDaMidia(obterBanco(), await ator(req), p.id);
  let ordem = 0;
  const corpo = new ReadableStream<Uint8Array>({
    async pull(controle) {
      if (ordem >= f.pedacos) return controle.close();
      try {
        controle.enqueue(new Uint8Array(await f.pedaco(ordem++)));
      } catch (e) {
        controle.error(e);
      }
    },
  });
  return new Response(corpo, {
    status: 200,
    headers: {
      "content-type": f.tipo,
      "content-length": String(f.bytes),
      ...fotoQueNaoMuda(f.sha256),
      "accept-ranges": "none",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-disposition": "inline",
    },
  });
});
