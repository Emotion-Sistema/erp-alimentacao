/**
 * A rota do "Chamar atendente" (decisão 0066, H25; migração 0163). A regra fica no domínio (totem-chamado.ts); aqui só HTTP,
 * como as outras rotas do totem (rotas.ts):
 *   - começa por `exigirTotem` com o token do cookie `__Host-erp_totem` (revogado, inventado ou de outra unidade: recusado e
 *     registrado); sem cookie nenhum, o limite por IP (o mesmo das outras rotas, `limitarSemTotem`) vem ANTES do banco e da
 *     auditoria;
 *   - limite POR APARELHO, por minuto, em memória, e um fusível geral (todos os totens saem pelo mesmo IP). No banco: um
 *     chamado aberto por totem e um novo por minuto (a tela mostra "já chamamos");
 *   - origem conferida e corpo pequeno; resposta sem cache e fora da busca; erro sem detalhe interno.
 */
import type { Banco } from "@erp/banco";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { chamarAtendenteNoTotem, ErroDeRegra, exigirTotem, hashToken } from "@erp/dominio";
import { bancoDoTotem } from "./banco";
import type { ChamadoNaResposta } from "./formato";
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro, tokenDoTotem } from "./http";
import { limitarSemTotem, unidadeDoServidor } from "./rotas";

/** `{ "tela": "pagamento" }` e nada mais. */
const CORPO_MAXIMO = 256;
const FORA_DO_AR = "O totem está fora do ar agora. Peça no caixa, por favor.";

/**
 * Por minuto: o toque repetido responde "já chamamos" sem mandar outro aviso, mas também tem teto (o cliente aflito toca
 * várias vezes; 10 por minuto por aparelho dão folga). Quem chama sem o cookie do totem conta no MESMO limite por IP das outras
 * rotas do aparelho (`limitarSemTotem`, de rotas.ts).
 */
export const LIMITES_DO_CHAMADO = {
  chamar: { porChave: 10, todos: 1_200 },
} satisfies Record<string, { porChave: number; todos: number }>;
type Rota = keyof typeof LIMITES_DO_CHAMADO;
const limites = new Map<Rota, { porChave: LimitePorMinuto; todos: LimitePorMinuto }>();

let obterBanco: () => Banco | null = bancoDoTotem;
/** Os testes trocam o banco (e os limites recomeçam). */
export function usarBancoDoChamado(fn: () => Banco | null) {
  obterBanco = fn;
  limites.clear();
}

function limitar(rota: Rota, chave: string) {
  let l = limites.get(rota);
  if (!l) limites.set(rota, (l = { porChave: new LimitePorMinuto(LIMITES_DO_CHAMADO[rota].porChave), todos: new LimitePorMinuto(LIMITES_DO_CHAMADO[rota].todos) }));
  // Primeiro o do aparelho: quem passou do próprio não gasta o fusível de todos.
  if (!l.porChave.permitir(chave) || !l.todos.permitir("todos")) throw new ErroDeRegra("bloqueado", "Muitos toques seguidos. Espere um minuto e tente de novo.");
}

/**
 * POST /api/totem/chamar `{ "tela": "<tela em que o cliente está>" }`: avisa a equipe (H25). Responde
 * `{ situacao: "chamado" | "ja_chamado", chamadoEm }`.
 */
export async function chamar(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = obterBanco();
    if (!db) throw new ErroDeRegra("conflito", FORA_DO_AR);
    const unidade = unidadeDoServidor();
    const token = tokenDoTotem(req);
    if (!token) limitarSemTotem(req);
    const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
    limitar("chamar", `totem:${totem.id}`);
    const corpo = await corpoJson(req, CORPO_MAXIMO);
    const resposta: ChamadoNaResposta = { ...(await chamarAtendenteNoTotem(db, { id: totem.id, tokenResumo: hashToken(token!) }, corpo)), agora: new Date().toISOString() };
    return json(resposta);
  } catch (e) {
    return respostaDeErro(e);
  }
}
