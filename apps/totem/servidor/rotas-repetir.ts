/**
 * "Repetir o último pedido" (decisão 0066, PR T3b parte 2c): a rota do totem, em arquivo próprio, com o próprio limite. A regra
 * fica no domínio (`packages/dominio/src/totem-repetir.ts`); aqui só HTTP, como as outras rotas do totem (rotas.ts):
 *   - começa por `exigirTotem` (o cookie `__Host-erp_totem`; sem cookie, o limite por IP vem antes do banco);
 *   - a conta conectada e confirmada é conferida NO BANCO, pelo token do aparelho (o totem nunca diz de quem é a conta);
 *   - limite por aparelho e o fusível de todos os totens; origem conferida e corpo pequeno (só `{}`); resposta sem cache.
 * A resposta não tem valor nenhum: o preço é o de hoje, no "Revisar".
 */
import { ErroDeRegra, ultimoPedidoNoTotem } from "@erp/dominio";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { conferirOrigem, corpoJson, json, respostaDeErro } from "./http";
import { banco, totemDoCookie } from "./rotas";

/**
 * A tela pergunta ao abrir o cardápio com a conta confirmada e de novo ao tocar "Repetir": poucas por minuto. O fusível conta
 * todos os totens somados (saem pelo mesmo IP).
 */
export const LIMITES_DO_REPETIR = { porChave: 20, todos: 2_400 };
let limite = { porChave: new LimitePorMinuto(LIMITES_DO_REPETIR.porChave), todos: new LimitePorMinuto(LIMITES_DO_REPETIR.todos) };
/** Os testes começam do zero. */
export function zerarLimitesDoRepetir() {
  limite = { porChave: new LimitePorMinuto(LIMITES_DO_REPETIR.porChave), todos: new LimitePorMinuto(LIMITES_DO_REPETIR.todos) };
}

/** POST /api/totem/conta/repetir `{}`: os itens do último pedido pago da conta conectada e confirmada, conferidos agora. */
export async function contaRepetir(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = banco();
    const totem = await totemDoCookie(req, db);
    // Primeiro o do aparelho: quem passou do próprio não gasta o fusível de todos.
    if (!limite.porChave.permitir(`totem:${totem.id}`) || !limite.todos.permitir("todos"))
      throw new ErroDeRegra("bloqueado", "Muitos toques seguidos. Espere um minuto e tente de novo.");
    await corpoJson(req, 256);
    return json(await ultimoPedidoNoTotem(db, totem));
  } catch (e) {
    return respostaDeErro(e);
  }
}
