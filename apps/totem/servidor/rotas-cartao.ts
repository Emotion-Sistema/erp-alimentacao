/**
 * As rotas do cartão na maquininha ao lado do totem (Totem T5-2c; decisão 0066, H297 a H304; o motor é o da T5-2a, totem-cartao.ts).
 * Toda regra fica no domínio; aqui só HTTP, como as outras rotas do totem (rotas.ts):
 *   - começa por `exigirTotem` com o token do cookie `__Host-erp_totem` (revogado, inventado ou de outra unidade: recusado e
 *     registrado); sem cookie nenhum, o limite por IP (o mesmo das outras rotas, `limitarSemTotem`) vem ANTES do banco e da
 *     auditoria;
 *   - limite POR APARELHO, por minuto, em memória, e um fusível geral (todos os totens saem pelo mesmo IP), nos limites daqui
 *     (não no `LIMITES` de rotas.ts). No "Pagar", os limites do aparelho também ficam no banco (H40), os mesmos do Pix;
 *   - origem conferida e corpo pequeno no POST; resposta sem cache e fora da busca; erro sem detalhe interno;
 *   - o banco pelo papel `erp_totem`; a maquininha pelo provedor do AMBIENTE (cartao.ts), nunca o que a tela diz.
 * A confirmação do pagamento NÃO passa por aqui: só pela consulta ao provedor (o aviso autenticado na gestão só acorda, H240) e
 * pela conferência do worker. A tela só lê a situação; "conferir" e "sem confirmação" nunca liberam (H242).
 */
import type { Banco } from "@erp/banco";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { cancelarCartaoNoTotem, ErroDeRegra, exigirTotem, hashToken, pagarComCartaoNoTotem, situacaoDoCartaoNoTotem } from "@erp/dominio";
import { bancoDoTotem } from "./banco";
import { provedorDoCartao } from "./cartao";
import type { CartaoNaResposta, CobrancaDoCartaoNaResposta } from "./formato";
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro, tokenDoTotem } from "./http";
import { limitarSemTotem, unidadeDoServidor } from "./rotas";

/** O mesmo teto do "Pagar" do Pix: um pedido com 30 linhas, cada uma com escolhas e observação, cabe com folga. */
const CORPO_MAXIMO = 16 * 1024;
const FORA_DO_AR = "O totem está fora do ar agora. Peça no caixa, por favor.";

/**
 * Por minuto, por aparelho, e o fusível de todos os totens somados. O "Pagar" como o do Pix; a tela do cartão pergunta a situação a
 * cada 2 s (30 por minuto); o cancelar é um toque (ou a tela que sai), com folga para a maquininha que não deixou cancelar.
 */
export const LIMITES_DO_CARTAO = {
  pagar: { porChave: 10, todos: 1_200 },
  situacao: { porChave: 60, todos: 12_000 },
  cancelar: { porChave: 20, todos: 2_400 },
} satisfies Record<string, { porChave: number; todos: number }>;
type Rota = keyof typeof LIMITES_DO_CARTAO;
const limites = new Map<Rota, { porChave: LimitePorMinuto; todos: LimitePorMinuto }>();

let obterBanco: () => Banco | null = bancoDoTotem;
/** Os testes trocam o banco (e os limites recomeçam). */
export function usarBancoDoCartao(fn: () => Banco | null) {
  obterBanco = fn;
  limites.clear();
}

function limitar(rota: Rota, chave: string) {
  let l = limites.get(rota);
  if (!l) limites.set(rota, (l = { porChave: new LimitePorMinuto(LIMITES_DO_CARTAO[rota].porChave), todos: new LimitePorMinuto(LIMITES_DO_CARTAO[rota].todos) }));
  // Primeiro o do aparelho: quem passou do próprio não gasta o fusível de todos.
  if (!l.porChave.permitir(chave) || !l.todos.permitir("todos")) throw new ErroDeRegra("bloqueado", "Muitos toques seguidos. Espere um minuto e tente de novo.");
}

const idDaRota = (texto: string) => (/^[1-9][0-9]{0,9}$/.test(texto) ? Number(texto) : 0);
const comHora = <T extends object>(dados: T) => ({ ...dados, agora: new Date().toISOString() });

/**
 * POST /api/totem/cartao/pagar: o mesmo corpo do "Pagar" do Pix (modo, itens, nome, chave, total visto, conta, prêmios). Grava o
 * pedido com a reserva e manda o valor à maquininha ligada a ESTE totem. A mesma chave devolve a mesma cobrança.
 */
export async function pagarComCartao(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = obterBanco();
    if (!db) throw new ErroDeRegra("conflito", FORA_DO_AR);
    const unidade = unidadeDoServidor();
    const token = tokenDoTotem(req);
    if (!token) limitarSemTotem(req);
    const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
    limitar("pagar", `totem:${totem.id}`);
    const corpo = await corpoJson(req, CORPO_MAXIMO);
    const resposta: CobrancaDoCartaoNaResposta = comHora(await pagarComCartaoNoTotem(db, { ...totem, tokenResumo: hashToken(token!) }, corpo, provedorDoCartao(db)));
    return json(resposta);
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** GET /api/totem/cartao/[id]: a situação do pagamento no cartão (só lê; só o provedor confirma). */
export async function situacaoDoCartao(req: Request, id: string): Promise<Response> {
  try {
    const db = obterBanco();
    if (!db) throw new ErroDeRegra("conflito", FORA_DO_AR);
    const unidade = unidadeDoServidor();
    const token = tokenDoTotem(req);
    if (!token) limitarSemTotem(req);
    const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
    limitar("situacao", `totem:${totem.id}`);
    const resposta: CartaoNaResposta = comHora(await situacaoDoCartaoNoTotem(db, { ...totem, tokenResumo: hashToken(token!) }, idDaRota(id)));
    return json(resposta);
  } catch (e) {
    return respostaDeErro(e);
  }
}

/**
 * POST /api/totem/cartao/[id]/cancelar: pede o cancelamento à maquininha e decide pela consulta logo depois (H243). Não valeu (o
 * cliente está pagando nela, já aprovou ou ela não respondeu): 409 com a frase, e o pagamento continua esperando.
 */
export async function cancelarCartao(req: Request, id: string): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = obterBanco();
    if (!db) throw new ErroDeRegra("conflito", FORA_DO_AR);
    const unidade = unidadeDoServidor();
    const token = tokenDoTotem(req);
    if (!token) limitarSemTotem(req);
    const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
    limitar("cancelar", `totem:${totem.id}`);
    await corpoJson(req, 256);
    const resposta: CartaoNaResposta = comHora(await cancelarCartaoNoTotem(db, { ...totem, tokenResumo: hashToken(token!) }, idDaRota(id), provedorDoCartao(db)));
    return json(resposta);
  } catch (e) {
    return respostaDeErro(e);
  }
}
