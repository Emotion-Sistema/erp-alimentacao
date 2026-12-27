/**
 * "Repetir o último pedido" (decisão 0066, PR T3b parte 2c): a rota do totem, em arquivo próprio, com os próprios limites (não no
 * `LIMITES` de rotas.ts). A regra fica no domínio (`packages/dominio/src/totem-repetir.ts`); aqui só HTTP, como as outras rotas do
 * totem:
 *   - a origem do POST conferida; sem o cookie do totem (não é totem), o limite por IP vem ANTES do banco, e é o mesmo das
 *     outras rotas (`limitarSemTotem`, de rotas.ts);
 *   - a porta: `exigirTotem` (o token do cookie `__Host-erp_totem`; revogado, inventado ou de outra unidade: recusado e
 *     registrado) e, logo depois, o limite por aparelho e o fusível de todos os totens (saem pelo mesmo IP);
 *   - a conta conectada e confirmada é conferida NO BANCO, pelo resumo do token do aparelho (o totem nunca diz de quem é a conta);
 *   - corpo pequeno (só `{}`), resposta sem cache, erro sem detalhe interno. A resposta não tem valor nenhum: o preço é o de
 *     hoje, no "Revisar".
 * O banco é o do papel `erp_totem` (o mesmo das outras rotas do totem).
 */
import type { Banco } from "@erp/banco";
import { ErroDeRegra, exigirTotem, hashToken, ultimoPedidoNoTotem } from "@erp/dominio";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { bancoDoTotem } from "./banco";
import type { RepeticaoNaResposta } from "./formato";
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro, tokenDoTotem } from "./http";
import { limitarSemTotem, unidadeDoServidor } from "./rotas";

/**
 * Por minuto, por aparelho. A tela pergunta ao abrir o cardápio com a conta confirmada e de novo ao tocar "Repetir". Sem cookie
 * (não é totem), o MESMO limite por IP das outras rotas (`limitarSemTotem`, de rotas.ts): um estranho não ganha outra cota.
 */
export const LIMITES_DO_REPETIR = {
  repetir: { porChave: 20, todos: 2_400 },
};
type Limite = keyof typeof LIMITES_DO_REPETIR;
const limites = new Map<Limite, { deCada: LimitePorMinuto; geral: LimitePorMinuto }>();

/** Primeiro o de cada um: quem passou do próprio não gasta o fusível de todos. */
function permitir(qual: Limite, chave: string): boolean {
  let x = limites.get(qual);
  if (!x) limites.set(qual, (x = { deCada: new LimitePorMinuto(LIMITES_DO_REPETIR[qual].porChave), geral: new LimitePorMinuto(LIMITES_DO_REPETIR[qual].todos) }));
  return x.deCada.permitir(chave) && x.geral.permitir("todos");
}
const MUITOS = "Muitos toques seguidos. Espere um minuto e tente de novo.";

let obterBanco: () => Banco | null = bancoDoTotem;
/** Os testes trocam o banco (e os limites recomeçam). */
export function usarBancoDoRepetir(fn: () => Banco | null) {
  obterBanco = fn;
  limites.clear();
}
/** Os testes recomeçam os limites. */
export function zerarLimitesDoRepetir() {
  limites.clear();
}

/** POST /api/totem/conta/repetir `{}`: os itens do último pedido pago da conta conectada e confirmada, conferidos agora. */
export async function contaRepetir(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const token = tokenDoTotem(req);
    // Sem cookie não é totem: conta por IP antes de tocar no banco, no MESMO limite das outras rotas do totem.
    if (!token) limitarSemTotem(req);
    const db = obterBanco();
    if (!db) throw new ErroDeRegra("conflito", "O totem está fora do ar agora. Peça no caixa, por favor.");
    // O aparelho (recusa e registra se não valer) e o limite dele.
    const unidade = unidadeDoServidor();
    const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
    if (!permitir("repetir", `totem:${totem.id}`)) throw new ErroDeRegra("bloqueado", MUITOS);
    await corpoJson(req, 256);
    const resposta: RepeticaoNaResposta = await ultimoPedidoNoTotem(db, { ...totem, tokenResumo: hashToken(token!) });
    return json(resposta);
  } catch (e) {
    return respostaDeErro(e);
  }
}
