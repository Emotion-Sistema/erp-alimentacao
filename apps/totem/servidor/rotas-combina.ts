/**
 * A rota do "Combina com" do totem (A4; decisão 0066, H31 e H280 a H285; skill pagina-publica): GET /api/totem/combina/<produto>.
 * Toda regra fica no domínio (`totem-combina.ts`); aqui só HTTP:
 *   - o aparelho: como toda rota do totem, começa por `exigirTotem` (o token do cookie `__Host-erp_totem`). Sem cookie, o limite
 *     por IP vem ANTES (o MESMO de rotas.ts, `limitarSemTotem`, somando todas as rotas do aparelho) e não lê o banco;
 *   - o limite do "Combina com" fica AQUI (não no `LIMITES` de rotas.ts): por aparelho e um fusível geral (todos os totens saem
 *     pelo mesmo IP), em memória; passou, 429;
 *   - só GET, sem corpo: nada a conferir de origem;
 *   - a resposta leva só os ids das sugestões (nada de contagem nem dado de pedido), sem cache no caminho;
 *   - memórias (H282), sempre POR UNIDADE (a do totem do cookie): os mais pedidos juntos por 10 minutos (a consulta lê 30 dias
 *     de pedidos; uma leitura a cada 10 minutos por servidor), o que está à venda por 15 s (o mesmo cardápio que o totem relê; um
 *     produto que acabou sai em até 15 s, e a tela ainda tira o que não está à venda no cardápio dela) e a leitura vazia só 15 s.
 * O banco é o do papel `erp_totem` (o mesmo das outras rotas do totem).
 */
import { aVendaNoTotem, combinaComNoTotem, ErroDeRegra, exigirTotem, hashToken, maisPedidosJuntos, type ParaSugerir } from "@erp/dominio";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import type { Banco } from "@erp/banco";
import { bancoDoTotem } from "./banco";
import type { CombinaNaResposta } from "./formato";
import { ipDe, json as jsonSemTipo, respostaDeErro, tokenDoTotem } from "./http";
import { limitarSemTotem, unidadeDoServidor } from "./rotas";

/** A resposta no formato que a tela lê (formato.ts), como em rotas.ts: cada resposta diz o seu, e `pnpm tipos` confere. */
const json = <Formato = never>(dados: NoInfer<Formato>, status?: number, cabecalhos?: HeadersInit) => jsonSemTipo(dados, status, cabecalhos);

/** Por minuto: a tela pede uma vez a cada produto aberto (uma pessoa abre uns 10 produtos por pedido). */
export const LIMITES_DO_COMBINA = {
  combina: { porChave: 120, todos: 12_000 },
};
type Rota = keyof typeof LIMITES_DO_COMBINA;
const limites = new Map<Rota, { porChave: number; todos: number; deCada: LimitePorMinuto; geral: LimitePorMinuto }>();

/** true: pode seguir. Primeiro o de cada um: quem passou do próprio não gasta o fusível de todos. Limite mudado (testes): recomeça. */
function permitir(rota: Rota, chave: string): boolean {
  const l = LIMITES_DO_COMBINA[rota];
  let x = limites.get(rota);
  if (!x || x.porChave !== l.porChave || x.todos !== l.todos)
    limites.set(rota, (x = { ...l, deCada: new LimitePorMinuto(l.porChave), geral: new LimitePorMinuto(l.todos) }));
  return x.deCada.permitir(chave) && x.geral.permitir("todos");
}

/** H282: quanto tempo cada leitura vale guardada. */
export const JUNTOS_VALEM_MS = 10 * 60_000;
export const A_VENDA_VALE_MS = 15_000;
/**
 * Resposta vazia (unidade sem histórico ainda, ou a leitura que não achou nada) fica guardada só isto (revisão do PR 646, L3): os
 * primeiros pedidos da unidade passam a contar logo, sem esperar os 10 minutos.
 */
export const VAZIO_VALE_MS = 15_000;
type Guardado<T> = { em: number; valeMs: number; valor: Promise<T> };
/** Por unidade (todos os totens da unidade veem o mesmo histórico e o mesmo cardápio). */
const juntosPorUnidade = new Map<number, Guardado<Map<number, number[]>>>();
const aVendaPorUnidade = new Map<number, Guardado<ParaSugerir[]>>();

/**
 * Lê ou reaproveita a leitura guardada da unidade (a em andamento também); leitura que falhou não fica guardada; leitura vazia
 * (`vazio`) fica só VAZIO_VALE_MS.
 */
function guardado<T>(mapa: Map<number, Guardado<T>>, unidade: number, valeMs: number, ler: () => Promise<T>, vazio: (v: T) => boolean): Promise<T> {
  const agora = Date.now();
  const g = mapa.get(unidade);
  if (g && agora - g.em < g.valeMs) return g.valor;
  const valor = ler();
  const novo: Guardado<T> = { em: agora, valeMs, valor };
  mapa.set(unidade, novo);
  valor.then(
    (v) => {
      if (vazio(v)) novo.valeMs = Math.min(valeMs, VAZIO_VALE_MS);
    },
    () => {
      if (mapa.get(unidade) === novo) mapa.delete(unidade);
    },
  );
  return valor;
}

let obterBanco: () => Banco | null = bancoDoTotem;
/** Os testes trocam o banco (e esquecem o que estava guardado). */
export function usarBancoDoCombina(fn: () => Banco | null) {
  obterBanco = fn;
  juntosPorUnidade.clear();
  aVendaPorUnidade.clear();
  limites.clear();
}

const MUITOS = "Muitos toques seguidos. Espere um minuto e tente de novo.";
/** O id do produto no endereço: só dígitos (até o maior inteiro do banco); torto, 0 (nenhum produto). */
const idDoProduto = (texto: string) => (/^[1-9][0-9]{0,9}$/.test(texto) && Number(texto) <= 2_147_483_647 ? Number(texto) : 0);

/** GET /api/totem/combina/<produto>: até 3 sugestões para o produto aberto na tela (só ids). */
export async function combina(req: Request, produto: string): Promise<Response> {
  try {
    const token = tokenDoTotem(req);
    // 1. Sem cookie não é totem: conta por IP antes de tocar no banco, no limite de todas as rotas do aparelho (rotas.ts).
    if (!token) limitarSemTotem(req);
    const db = obterBanco();
    if (!db) throw new ErroDeRegra("conflito", "O totem está fora do ar agora. Peça no caixa, por favor.");
    // 2. O aparelho (recusa e registra se não valer) e o limite dele.
    const unidade = unidadeDoServidor();
    const totem = await exigirTotem(db, token, { ip: ipDe(req), ...(unidade !== undefined ? { unidadeId: unidade } : {}) });
    if (!permitir("combina", `totem:${totem.id}`)) return json<{ erro: string; mensagem: string }>({ erro: "bloqueado", mensagem: MUITOS }, 429, { "retry-after": "60" });
    // 3. O id torto não lê nada: nenhuma sugestão.
    const id = idDoProduto(produto);
    const agora = () => new Date().toISOString();
    if (!id) return json<CombinaNaResposta>({ ids: [], agora: agora() });
    const tokenResumo = hashToken(token!);
    const [aVenda, juntos] = await Promise.all([
      guardado(aVendaPorUnidade, totem.unidadeId, A_VENDA_VALE_MS, () => aVendaNoTotem(db, totem.unidadeId), (v) => v.length === 0),
      guardado(juntosPorUnidade, totem.unidadeId, JUNTOS_VALEM_MS, () => maisPedidosJuntos(db, tokenResumo), (v) => v.size === 0),
    ]);
    const ids = await combinaComNoTotem(db, { unidadeId: totem.unidadeId, tokenResumo }, id, { aVenda, juntos });
    return json<CombinaNaResposta>({ ids, agora: agora() });
  } catch (e) {
    return respostaDeErro(e);
  }
}
