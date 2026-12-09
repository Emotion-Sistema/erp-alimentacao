/**
 * API pública da loja online, parte 1 (E26, decisão 0051; RC-08; skill pagina-publica). Sem login. Toda regra fica no
 * domínio (loja-online.ts); aqui só HTTP:
 * - limite de requisições em toda rota: por IP (atrás do nosso proxy), por carrinho (a chave que o aparelho sorteia) e
 *   um teto geral por rota, que protege o banco mesmo sem IP confiável;
 * - origem conferida no POST, corpo pequeno, resposta sem cache e fora da busca, erro sem detalhe interno;
 * - o cardápio fica alguns segundos na memória do servidor (o cálculo da disponibilidade é pesado); a revisão e o
 *   "pagar" nunca.
 * Nenhuma rota grava pedido: "pagar" é recusado até a E27.
 */
import { banco, type Banco } from "@erp/banco";
import { cardapioOnline, chaveDoLimite, limitarRequisicoes, pedirOnline, revisarPedidoOnline, type CardapioOnline } from "@erp/dominio";
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro } from "./http";

/** Carrinho com 30 linhas, cada uma com escolhas e observação, cabe com folga. */
const CORPO_MAXIMO = 16 * 1024;
const ERRO_INTERNO = "Algo deu errado. Tente de novo daqui a pouco.";

/** Permite trocar o banco nos testes. */
let obterBanco: () => Banco = banco;
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
  cache = null;
}

/** Segundos do cardápio na memória (LOJA_CACHE_SEGUNDOS; 0 = sem memória, como nos testes de tela). */
const cacheMs = () => {
  const s = Number(process.env.LOJA_CACHE_SEGUNDOS ?? 5);
  return Number.isFinite(s) && s >= 0 ? Math.min(s, 60) * 1000 : 5000;
};
let cache: { em: number; dados: CardapioOnline } | null = null;

type Limites = { ip: number; carrinho: number; todos: number };

/** Limites por minuto. Ler o cardápio a cada toque é barato; revisar faz a conta inteira; "pagar" quase nunca. */
export const LIMITES = {
  cardapio: { ip: 120, carrinho: 0, todos: 6000 },
  revisar: { ip: 60, carrinho: 40, todos: 3000 },
  pedir: { ip: 10, carrinho: 10, todos: 600 },
} satisfies Record<string, Limites>;

async function limitar(db: Banco, rota: keyof typeof LIMITES, req: Request, chave: unknown) {
  const l = LIMITES[rota];
  const quem = ipDe(req);
  const doCarrinho = typeof chave === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(chave) ? chave : null;
  await limitarRequisicoes(db, [
    { chave: `loja:${rota}:todos`, maximo: l.todos },
    ...(quem ? [{ chave: chaveDoLimite(`loja:${rota}:ip`, quem), maximo: l.ip }] : []),
    ...(doCarrinho && l.carrinho ? [{ chave: chaveDoLimite(`loja:${rota}:car`, doCarrinho), maximo: l.carrinho }] : []),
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
    await limitar(db, "revisar", req, chaveDoCorpo(corpo));
    return json(await revisarPedidoOnline(db, corpo));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

export async function pedir(req: Request): Promise<Response> {
  try {
    conferirOrigem(req);
    const db = obterBanco();
    const corpo = await corpoJson(req, CORPO_MAXIMO);
    await limitar(db, "pedir", req, chaveDoCorpo(corpo));
    return await pedirOnline(corpo);
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}
