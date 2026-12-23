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
 * Pagamento online (E27, decisão 0057): "pagar" grava o pedido aguardando pagamento com a reserva e gera o Pix pelo
 * provedor do AMBIENTE (nunca o que a tela diz). Só a confirmação autenticada do provedor (rota de aviso do Pix, na
 * gestão) libera o pedido. O link de acompanhamento só lê; o "Simular pagamento (teste)" só existe com o simulador.
 * Acompanhamento (E28, decisão 0068): o link tem limite por IP, por CÓDIGO (um link vazado não vira martelo no banco) e o
 * fusível geral. A fila da unidade (pesada: todos os itens das telas) fica alguns segundos na memória e serve todos os
 * links ao mesmo tempo; a leitura em andamento também é dividida (cem links que perguntam juntos fazem uma leitura só).
 */
import { createHash } from "node:crypto";
import { type Banco } from "@erp/banco";
import { bancoDaLoja } from "./banco";
import {
  cardapioOnline,
  chaveDoLimite,
  chavePublicaDoWebPush,
  contaDaSessao,
  avisosLigadosNoAparelho,
  inscreverParaAvisos,
  pararAvisos,
  FORMATO_DO_SEGREDO,
  fotoDoCardapioOnline,
  lerCenario,
  LINK_NAO_ENCONTRADO,
  limitarRequisicoes,
  pagarPedidoOnline,
  pedirDeNovoPeloLink,
  provedorCartaoDoAmbiente,
  provedorPixDoAmbiente,
  simulacaoPedeCodigo,
  revisarPedidoOnline,
  simularPagamentoOnline,
  verPedidoOnline,
  type CardapioOnline,
  type Cenario,
  type ProvedorCartao,
  type ProvedorPix,
  type RevisaoDoPedidoOnline,
} from "@erp/dominio";
import { contaDoAparelho, lerCookieDoCliente } from "./conta";
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro } from "./http";

/** Carrinho com 30 linhas, cada uma com escolhas e observação, cabe com folga. */
const CORPO_MAXIMO = 16 * 1024;
const PAGAMENTO_INDISPONIVEL = "O pagamento online não está disponível agora.";
const ERRO_INTERNO = "Algo deu errado. Tente de novo daqui a pouco.";

/** Permite trocar o banco nos testes. */
let obterBanco: () => Banco = bancoDaLoja;
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
  cache = null;
  revisoes.clear();
  cenarios.clear();
}
/** O provedor Pix do ambiente (pela configuração do servidor; nulo: sem pagamento online). Os testes trocam. */
let obterPix: (db: Banco) => ProvedorPix | null = (db) => provedorPixDoAmbiente(db).provedor;
export function usarPix(fn: (db: Banco) => ProvedorPix | null) {
  obterPix = fn;
  cache = null;
  revisoes.clear();
}
/** O provedor de cartão do ambiente (E27 parte 2, decisão 0058; nulo: só Pix). Os testes trocam. */
let obterCartao: (db: Banco) => ProvedorCartao | null = (db) => provedorCartaoDoAmbiente(db).provedor;
export function usarCartao(fn: (db: Banco) => ProvedorCartao | null) {
  obterCartao = fn;
  cache = null;
  revisoes.clear();
}
/**
 * O que o servidor sabe do pagamento no ambiente. O Pix é a forma de sempre (sem Pix, nada de pagamento online); o cartão
 * entra quando há provedor de cartão (hoje só o simulador, que a própria loja sabe preencher com o formulário fictício).
 */
const noAmbiente = (pix: ProvedorPix | null, cartao: ProvedorCartao | null = null) => ({
  pagamentoNoAmbiente: pix !== null,
  simulacao: pix?.simulacao === true,
  formas: pix ? (cartao?.simulacao ? (["pix", "cartao"] as ("pix" | "cartao")[]) : (["pix"] as ("pix" | "cartao")[])) : [],
  cartaoPedeCodigo: cartao?.simulacao === true && simulacaoPedeCodigo(),
});

/** Segundos do cardápio na memória (LOJA_CACHE_SEGUNDOS; 0 = sem memória, como nos testes de tela). */
const cacheMs = () => {
  const s = Number(process.env.LOJA_CACHE_SEGUNDOS ?? 5);
  return Number.isFinite(s) && s >= 0 ? Math.min(s, 60) * 1000 : 5000;
};
let cache: { em: number; dados: CardapioOnline } | null = null;
/** Revisões recentes pelo conteúdo do carrinho (sem a chave), com teto de entradas (proteção da memória). */
const revisoes = new Map<string, { em: number; dados: RevisaoDoPedidoOnline }>();
const REVISOES_GUARDADAS = 2000;
type Limites = { ip: number; carrinho: number; todos: number; link?: number };
/** A fila de cada unidade guardada (a leitura em andamento também: quem chega junto espera a mesma). */
const cenarios = new Map<number, { em: number; dados: Promise<Cenario> }>();

/**
 * Limites por minuto. Ler o cardápio a cada toque é barato; revisar faz a conta inteira; "pagar" quase nunca. O teto
 * geral ("todos") é um fusível contra ataque grande, dezenas de vezes acima do pico esperado (decisão 0051, H10).
 */
export const LIMITES = {
  cardapio: { ip: 120, carrinho: 0, todos: 60_000 },
  // As fotos do cardápio (ideia 27): uma por produto com foto, cada uma só na primeira vez (depois o aparelho guarda).
  // Por IP: cinco cardápios cheios por minuto, com folga para uma rede de celular que junta muitos clientes num IP só.
  foto: { ip: 600, carrinho: 0, todos: 120_000 },
  revisar: { ip: 60, carrinho: 40, todos: 30_000 },
  pedir: { ip: 10, carrinho: 10, todos: 6_000 },
  // O link de acompanhamento se atualiza a cada poucos segundos (até 20 por minuto por aparelho, enquanto paga). Por
  // código: o mesmo link aberto em uns 3 aparelhos (decisão 0068, H8); por IP: uma casa ou um escritório com vários pedidos.
  pedido: { ip: 120, carrinho: 0, link: 60, todos: 60_000 },
  // "Pedir de novo" pelo link (E28 parte 2, decisão 0070): um toque de vez em quando, mas faz a revisão inteira (preço e
  // disponibilidade de cada item). Por código: 10 por minuto; por IP: 30.
  pedirDeNovo: { ip: 30, carrinho: 0, link: 10, todos: 6_000 },
  simular: { ip: 10, carrinho: 0, todos: 600 },
  // Avisos no celular (E28 parte 3, decisão 0071): ligar e parar são toques raros. Por código: 10 por minuto (uns 3
  // aparelhos, cada um tentando de novo); por IP: 20. A chave pública é lida uma vez por página.
  avisos: { ip: 20, carrinho: 0, link: 10, todos: 3_000 },
  chaveDosAvisos: { ip: 120, carrinho: 0, todos: 60_000 },
  // "Os avisos estão ligados aqui?" (revisão do PR 363, rodada 2, item 7): uma vez a cada página aberta com os avisos
  // ligados. Separado do ligar e parar (abrir a página várias vezes não tira o "Avisar no celular").
  conferirAvisos: { ip: 60, carrinho: 0, link: 30, todos: 30_000 },
} satisfies Record<string, Limites>;

async function limitar(db: Banco, rota: keyof typeof LIMITES, req: Request, chave: unknown, link: string | null = null) {
  const l: Limites = LIMITES[rota];
  const quem = ipDe(req);
  const doCarrinho = typeof chave === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(chave) ? chave : null;
  await limitarRequisicoes(db, [
    ...(quem ? [{ chave: chaveDoLimite(`loja:${rota}:ip`, quem), maximo: l.ip }] : []),
    ...(doCarrinho && l.carrinho ? [{ chave: chaveDoLimite(`loja:${rota}:car`, doCarrinho), maximo: l.carrinho }] : []),
    // O código do link (só no formato certo; no banco, só um resumo dele, nunca o código).
    ...(link && l.link && FORMATO_DO_SEGREDO.test(link) ? [{ chave: chaveDoLimite(`loja:${rota}:link`, link), maximo: l.link }] : []),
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
    if (!cache || agora - cache.em >= cacheMs()) cache = { em: agora, dados: await cardapioOnline(db, noAmbiente(obterPix(db), obterCartao(db))) };
    return json(cache.dados);
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

const FOTO_NAO_ENCONTRADA = "Foto não encontrada.";

/**
 * GET /api/loja/foto/<produto>?v=<versão>: a foto do produto no cardápio (ideia 27; decisão 0051 H13 revista). Só a que o
 * site também pode mostrar (a visão loja_foto, que lê a vitrine_foto do site: foto ativa de produto ativo de categoria
 * ativa). Id torto, produto sem foto, foto tirada ou trocada, produto desativado: a mesma resposta 404. Com a versão
 * certa, o aparelho guarda para sempre (a foto nova tem outra versão); sem ela ou com outra, manda para o endereço certo,
 * como o site. O arquivo é o WebP já refeito pelo servidor na gravação (sem dados da câmera, decisão 0022).
 */
export async function verFoto(req: Request, produto: string): Promise<Response> {
  try {
    const db = obterBanco();
    await limitar(db, "foto", req, null);
    const f = await fotoDoCardapioOnline(db, produto);
    if (!f) return json({ erro: "nao_encontrado", mensagem: FOTO_NAO_ENCONTRADA }, 404);
    if (new URL(req.url).searchParams.get("v") !== f.versao)
      // Relativo: vale atrás do proxy (Caddy). O id já foi conferido (só dígitos).
      return new Response(null, { status: 308, headers: { location: `/api/loja/foto/${produto}?v=${f.versao}`, "cache-control": "no-store" } });
    const etag = `"${f.versao}"`;
    const cabecalhos = {
      etag,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    };
    if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: cabecalhos });
    return new Response(new Uint8Array(f.conteudo), {
      headers: { ...cabecalhos, "content-type": "image/webp", "content-length": String(f.conteudo.length), "content-disposition": "inline" },
    });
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
    const dados = await revisarPedidoOnline(db, corpo, { contaId, ...noAmbiente(obterPix(db)) });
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
    // Sem o IP de quem pede (CONFIAR_PROXY=1 faltando atrás do proxy), o teto por IP some e o teto por telefone se contorna
    // com números inventados: em produção, o "Pagar" fica indisponível e o log diz por quê (sem dado pessoal).
    const ip = ipDe(req);
    if (!ip && process.env.NODE_ENV === "production") {
      console.error(JSON.stringify({ nivel: "erro", mensagem: "pagar recusado: sem o IP de quem pede (confira CONFIAR_PROXY=1 na loja)" }));
      return json({ erro: "conflito", mensagem: PAGAMENTO_INDISPONIVEL }, 409);
    }
    // O provedor e a conta vêm do servidor (ambiente e cookie do aparelho); o valor é recalculado no domínio.
    // Cartão: o corpo traz só o token do provedor; o domínio recusa um número de cartão sem gravar nem escrever em log.
    return json(await pagarPedidoOnline(db, corpo, { contaId: await contaDoAparelho(db, req), ip }, obterPix(db), obterCartao(db)));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/** A fila da unidade, guardada por alguns segundos (`fresco`: lê agora e guarda). Leitura que falhou não fica guardada. */
function cenarioGuardado(db: Banco) {
  return (unidadeId: number, fresco: boolean): Promise<Cenario> => {
    const agora = Date.now();
    const g = cenarios.get(unidadeId);
    if (!fresco && g && agora - g.em < cacheMs()) return g.dados;
    const dados = lerCenario(db, unidadeId);
    if (cacheMs() > 0) {
      cenarios.set(unidadeId, { em: agora, dados });
      dados.catch(() => {
        if (cenarios.get(unidadeId)?.dados === dados) cenarios.delete(unidadeId);
      });
    }
    return dados;
  };
}

/** A resposta de "não achei" é UMA só: código errado, de outro formato, vencido ou da conta apagada (decisão 0068). */
export const PEDIDO_NAO_ENCONTRADO = LINK_NAO_ENCONTRADO;

/** GET /api/loja/pedido/<segredo>: o pedido pelo link de acompanhamento (só leitura). Sem o segredo certo: 404. */
export async function verPedido(req: Request, segredo: string): Promise<Response> {
  try {
    const db = obterBanco();
    await limitar(db, "pedido", req, null, segredo);
    const pix = obterPix(db);
    // A conta logada deste aparelho (pelo cookie): só a conta dona de um pedido da conta vê rua e número (decisão 0068).
    const p = await verPedidoOnline(db, segredo, { simulacao: pix?.simulacao === true, cenario: cenarioGuardado(db), contaId: await contaDoAparelho(db, req) });
    return p ? json(p) : json({ erro: "nao_encontrado", mensagem: PEDIDO_NAO_ENCONTRADO }, 404);
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/**
 * GET /api/loja/pedido/<segredo>/pedir-de-novo: os itens do pedido conferidos agora (E28 parte 2, decisão 0070). Só
 * leitura. Sem o segredo certo, ou vencido: a mesma resposta 404 do link. No pedido da conta, a observação dos itens só
 * vai para a conta dona (o cookie deste aparelho).
 */
export async function pedirDeNovo(req: Request, segredo: string): Promise<Response> {
  try {
    const db = obterBanco();
    await limitar(db, "pedirDeNovo", req, null, segredo);
    // A conta logada deste aparelho (pelo cookie): no pedido da conta, a observação dos itens só vai para a conta dona.
    const p = await pedirDeNovoPeloLink(db, segredo, { contaId: await contaDoAparelho(db, req) });
    return p ? json(p) : json({ erro: "nao_encontrado", mensagem: PEDIDO_NAO_ENCONTRADO }, 404);
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/** POST /api/loja/pedido/<segredo>/simular: só com o provedor de simulação (homologação e treino; nunca em produção). */
export async function simularPagamento(req: Request, segredo: string): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    await limitar(db, "simular", req, null);
    // Na homologação, o código de teste vem no corpo (nunca na URL, que fica no histórico).
    const corpo = await corpoJson(req, 1024).catch(() => null);
    const codigo = corpo && typeof corpo === "object" && "codigo" in corpo ? (corpo as { codigo: unknown }).codigo : null;
    return json(await simularPagamentoOnline(db, segredo, obterPix(db), codigo, undefined, await contaDoAparelho(db, req)));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

// ---------------------------------------------------------------- avisos no celular (E28 parte 3, decisão 0071)

/** O corpo da inscrição do navegador (endereço de até 1 KB e duas chaves) cabe com folga. */
const CORPO_DOS_AVISOS = 4 * 1024;
/** A chave pública do Web Push (a única que a loja recebe; a privada fica só no worker). Os testes trocam. */
let obterChavePublica: () => string | null = () => chavePublicaDoWebPush();
export function usarChavePublica(fn: () => string | null) {
  obterChavePublica = fn;
}

/** GET /api/loja/avisos: a chave pública do Web Push (nula: avisos desligados neste servidor; o botão não aparece). */
export async function verChaveDosAvisos(req: Request): Promise<Response> {
  try {
    await limitar(obterBanco(), "chaveDosAvisos", req, null);
    return json({ chave: obterChavePublica() });
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/**
 * POST /api/loja/pedido/<segredo>/avisos: liga os avisos deste aparelho (o corpo é a inscrição do navegador). Só depois do
 * toque do cliente (a página nunca pede sozinha). Link errado ou vencido: a mesma resposta 404 do link.
 */
export async function inscreverAvisos(req: Request, segredo: string): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    await limitar(db, "avisos", req, null, segredo);
    if (!obterChavePublica()) return json({ erro: "conflito", mensagem: "Os avisos no celular não estão disponíveis agora." }, 409);
    const corpo = await corpoJson(req, CORPO_DOS_AVISOS);
    // A conta logada deste aparelho (pelo cookie): no pedido da conta, só a dona liga os avisos, e eles saem com a sessão.
    const sessao = await contaDaSessao(db, lerCookieDoCliente(req));
    return json(await inscreverParaAvisos(db, segredo, corpo, { contaId: sessao?.contaId ?? null, sessaoId: sessao?.sessaoId ?? null }));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/**
 * POST /api/loja/pedido/<segredo>/avisos/conferir: os avisos deste aparelho (o corpo traz o endereço da inscrição de agora
 * do navegador) estão ligados para este pedido? Só `{ ligados: true|false }`.
 */
export async function conferirAvisosDoAparelho(req: Request, segredo: string): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    await limitar(db, "conferirAvisos", req, null, segredo);
    return json(await avisosLigadosNoAparelho(db, segredo, await corpoJson(req, CORPO_DOS_AVISOS)));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/** POST /api/loja/pedido/<segredo>/avisos/parar: desliga os avisos deste aparelho (o corpo traz o endereço da inscrição). */
export async function pararAvisosDoAparelho(req: Request, segredo: string): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    await limitar(db, "avisos", req, null, segredo);
    return json(await pararAvisos(db, segredo, await corpoJson(req, CORPO_DOS_AVISOS)));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}
