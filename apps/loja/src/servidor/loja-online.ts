/**
 * API pública da loja online, parte 1 (E26, decisão 0051; RC-08; skill pagina-publica). Sem login. Toda regra fica no
 * domínio (loja-online.ts); aqui só HTTP:
 * - limite de requisições em toda rota: por IP (atrás do nosso proxy; IPv6 pela faixa /64) e por carrinho (a chave que
 *   o aparelho sorteia). O teto geral de cada rota é um FUSÍVEL bem alto, para o banco não cair num ataque grande: no
 *   uso normal ninguém chega perto dele (risco registrado na decisão 0051);
 * - origem conferida no POST (no "pagar", o cabeçalho Origin é obrigatório), corpo pequeno, resposta sem cache e fora
 *   da busca, erro sem detalhe interno;
 * - memória curta no servidor: o cardápio fica alguns segundos (o cálculo da disponibilidade é pesado) e a revisão
 *   também, pelo CONTEÚDO do carrinho (o mesmo carrinho revisado de novo, ou o mesmo corpo repetido com outra chave,
 *   não refaz a conta). O "pagar" nunca.
 * Nenhuma rota grava pedido: "pagar" é recusado até a E27.
 */
import { createHash } from "node:crypto";
import { banco, type Banco } from "@erp/banco";
import { cardapioOnline, chaveDoLimite, limitarRequisicoes, pedirOnline, revisarPedidoOnline, type CardapioOnline, type RevisaoDoPedidoOnline } from "@erp/dominio";
import { contaDoAparelho } from "./conta";
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro } from "./http";

/** Carrinho com 30 linhas, cada uma com escolhas e observação, cabe com folga. */
const CORPO_MAXIMO = 16 * 1024;
const ERRO_INTERNO = "Algo deu errado. Tente de novo daqui a pouco.";

/** Permite trocar o banco nos testes. */
let obterBanco: () => Banco = banco;
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
  cache = null;
  revisoes.clear();
}

/** Segundos do cardápio na memória (LOJA_CACHE_SEGUNDOS; 0 = sem memória, como nos testes de tela). */
const cacheMs = () => {
  const s = Number(process.env.LOJA_CACHE_SEGUNDOS ?? 5);
  return Number.isFinite(s) && s >= 0 ? Math.min(s, 60) * 1000 : 5000;
};
let cache: { em: number; dados: CardapioOnline } | null = null;
/** Revisões recentes pelo conteúdo do carrinho (sem a chave), com teto de entradas (proteção da memória). */
const revisoes = new Map<string, { em: number; dados: RevisaoDoPedidoOnline }>();
const REVISOES_GUARDADAS = 2000;
type Limites = { ip: number; carrinho: number; todos: number };

/**
 * Limites por minuto. Ler o cardápio a cada toque é barato; revisar faz a conta inteira; "pagar" quase nunca. O teto
 * geral ("todos") é um fusível contra ataque grande, dezenas de vezes acima do pico esperado (decisão 0051, H10).
 */
export const LIMITES = {
  cardapio: { ip: 120, carrinho: 0, todos: 60_000 },
  revisar: { ip: 60, carrinho: 40, todos: 30_000 },
  pedir: { ip: 10, carrinho: 10, todos: 6_000 },
} satisfies Record<string, Limites>;

async function limitar(db: Banco, rota: keyof typeof LIMITES, req: Request, chave: unknown) {
  const l = LIMITES[rota];
  const quem = ipDe(req);
  const doCarrinho = typeof chave === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(chave) ? chave : null;
  await limitarRequisicoes(db, [
    ...(quem ? [{ chave: chaveDoLimite(`loja:${rota}:ip`, quem), maximo: l.ip }] : []),
    ...(doCarrinho && l.carrinho ? [{ chave: chaveDoLimite(`loja:${rota}:car`, doCarrinho), maximo: l.carrinho }] : []),
    // Por último: quem passou do próprio limite (IP, carrinho) não gasta o fusível de todos.
    { chave: `loja:${rota}:todos`, maximo: l.todos },
  ]);
}

const chaveDoCorpo = (c: unknown) => (c && typeof c === "object" && "chave" in c ? (c as { chave: unknown }).chave : null);

export async function verCardapio(req: Request): Promise<Response> {
  try {
    const db = obterBanco();
    await limitar(db, "cardapio", req, null);
    const agora = Date.now();
    if (!cache || agora - cache.em >= cacheMs()) cache = { em: agora, dados: await cardapioOnline(db) };
    return json(cache.dados);
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

export async function revisar(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = obterBanco();
    const corpo = await corpoJson(req, CORPO_MAXIMO);
    const chave = chaveDoCorpo(corpo);
    await limitar(db, "revisar", req, chave);
    // A conta logada do aparelho (desconto de funcionário ou convênio). Entra na chave da memória: cada conta, a sua conta.
    const contaId = await contaDoAparelho(db, req);
    // O mesmo carrinho (sem a chave) revisado há poucos segundos: a mesma conta, com a chave de quem pediu agora.
    const conteudo = corpo && typeof corpo === "object" ? createHash("sha256").update(JSON.stringify({ ...corpo, chave: null, conta: contaId })).digest("base64url") : null;
    const agora = Date.now();
    const guardada = conteudo ? revisoes.get(conteudo) : undefined;
    if (guardada && agora - guardada.em < cacheMs() && typeof chave === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(chave)) return json({ ...guardada.dados, chave });
    const dados = await revisarPedidoOnline(db, corpo, { contaId });
    if (conteudo && cacheMs() > 0) {
      if (revisoes.size >= REVISOES_GUARDADAS) for (const [k, v] of revisoes) if (agora - v.em >= cacheMs() || revisoes.size >= REVISOES_GUARDADAS) revisoes.delete(k);
      revisoes.set(conteudo, { em: agora, dados });
    }
    return json(dados);
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

export async function pedir(req: Request): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    const corpo = await corpoJson(req, CORPO_MAXIMO);
    await limitar(db, "pedir", req, chaveDoCorpo(corpo));
    return await pedirOnline(corpo);
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}
