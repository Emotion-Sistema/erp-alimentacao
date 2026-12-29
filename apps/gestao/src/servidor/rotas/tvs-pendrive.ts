/**
 * Rotas do vídeo das TVs de produtos pelo pendrive (E34, PR 1 no escopo novo; decisão 0080). O servidor só
 * entrega a lista dos produtos à venda (com o preço da loja de agora) e as fotos; o vídeo é feito no navegador. As duas
 * conferem `tvs.gerenciar` no domínio.
 */
import { fotoParaOPendrive, produtosParaOPendrive } from "@erp/dominio";
import { json } from "../http";
import { obterBanco, ator, seguro, seguroComId, respostaDeFoto, fotoQueNaoMuda } from "./base";

/** A lista muda com o estoque e o preço: sem cache (o json já sai sem guardar). */
export const verProdutosParaOPendrive = seguro(async (req) => json(await produtosParaOPendrive(obterBanco(), await ator(req))));

/** A foto de um número nunca muda (trocar a foto cria outro número): pode ficar no aparelho da pessoa. */
export const verFotoParaOPendrive = seguroComId(async (req, p) => {
  const f = await fotoParaOPendrive(obterBanco(), await ator(req), p.id);
  return respostaDeFoto(f.conteudo, f.tipo, fotoQueNaoMuda(f.sha256));
});
