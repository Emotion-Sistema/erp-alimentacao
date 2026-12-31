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
 * gestão, ou a consulta do worker) libera o pedido; a loja não confirma nada, nem no cartão nem no "Simular pagamento"
 * (Portão 3, M2): ela pede a conferência ao worker e espera a resposta. O link de acompanhamento só lê; o "Simular pagamento (teste)" só existe com o simulador.
 * Acompanhamento (E28, decisão 0068): o link tem limite por IP, por CÓDIGO (um link vazado não vira martelo no banco) e o
 * fusível geral. A fila da unidade (pesada: todos os itens das telas) fica alguns segundos na memória e serve todos os
 * links ao mesmo tempo; a leitura em andamento também é dividida (cem links que perguntam juntos fazem uma leitura só).
 */
import { createHash } from "node:crypto";
import { type Banco } from "@erp/banco";
import { LimitePorMinuto } from "@erp/dominio/limite-por-minuto";
import { MemoriaDeFotos } from "@erp/dominio/memoria-de-fotos";
import { bancoDaLoja, bancoDasFotosDaLoja, bancoDoEnvioDaLoja } from "./banco";
import {
  ACOMPANHE_NAO_ENCONTRADO,
  acompanhePublico,
  ligarAvisoDaSenha,
  pararAvisoDaSenha,
  cardapioOnline,
  chaveDoLimite,
  chavePublicaDoWebPush,
  contaDaSessao,
  avisosLigadosNoAparelho,
  descadastrarOfertas,
  inscreverParaAvisos,
  pararAvisos,
  FORMATO_DO_SEGREDO,
  fotoDoCardapioOnline,
  fotosDoCardapioOnline,
  idDaFotoNaLoja,
  lerCenario,
  LINK_NAO_ENCONTRADO,
  limitarRequisicoes,
  pagarPedidoOnline,
  pedidoEDoCarrinho,
  pedirDeNovoPeloLink,
  provedorCartaoDoAmbiente,
  provedorPixDoAmbiente,
  simulacaoPedeCodigo,
  revisarPedidoOnline,
  simularPagamentoOnline,
  verPedidoOnline,
  type CardapioOnline,
  type ConferenciaPedida,
  type Cenario,
  type ProvedorCartao,
  type ProvedorPix,
  type RevisaoDoPedidoOnline,
  type VersaoDaFotoNaLoja,
} from "@erp/dominio";
import { contaDoAparelho, lerCookieDoCliente } from "./conta";
import { conferirOrigem, corpoJson, ipDe, ipLargoDe, json, respostaDeErro } from "./http";
import { cacheMs, MemoriaCurta } from "./memoria-curta";

/** Carrinho com 30 linhas, cada uma com escolhas e observação, cabe com folga. */
const CORPO_MAXIMO = 16 * 1024;
const PAGAMENTO_INDISPONIVEL = "O pagamento online não está disponível agora.";
const ERRO_INTERNO = "Algo deu errado. Tente de novo daqui a pouco.";

/** Permite trocar o banco nos testes. */
let obterBanco: () => Banco = bancoDaLoja;
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
  cardapio.limpar();
  revisoes.clear();
  cenarios.limpar();
  usarBancoDasFotos(fn);
  obterBancoDoEnvio = fn;
}
/**
 * A fila própria do envio (plano G3, PR 2): só a transação do "Pagar" passa por ela. `usarBanco` troca junto (o mesmo
 * banco); os testes trocam à parte, por exemplo por uma fila de 1 conexão já ocupada.
 */
let obterBancoDoEnvio: () => Banco = bancoDoEnvioDaLoja;
export function usarBancoDoEnvio(fn: () => Banco) {
  obterBancoDoEnvio = fn;
}
/** A fila própria das fotos (1 conexão; os testes trocam, por exemplo por uma que conta as consultas). */
let obterBancoDasFotos: () => Banco = bancoDasFotosDaLoja;
export function usarBancoDasFotos(fn: () => Banco) {
  obterBancoDasFotos = fn;
  esquecerFotos();
}
/** O provedor Pix do ambiente (pela configuração do servidor; nulo: sem pagamento online). Os testes trocam. */
let obterPix: (db: Banco) => ProvedorPix | null = (db) => provedorPixDoAmbiente(db).provedor;
export function usarPix(fn: (db: Banco) => ProvedorPix | null) {
  obterPix = fn;
  cardapio.limpar();
  revisoes.clear();
}
/** O provedor de cartão do ambiente (E27 parte 2, decisão 0058; nulo: só Pix). Os testes trocam. */
let obterCartao: (db: Banco) => ProvedorCartao | null = (db) => provedorCartaoDoAmbiente(db).provedor;
export function usarCartao(fn: (db: Banco) => ProvedorCartao | null) {
  obterCartao = fn;
  cardapio.limpar();
  revisoes.clear();
}
/**
 * Quem faz o papel do worker na conferência pedida pelo cartão e pelo "Simular pagamento" (Portão 3, M2). Na loja de
 * verdade, ninguém: a loja pede a conferência e espera o worker responder (a loja nunca confirma pagamento). Só os testes
 * trocam (pela conexão do papel do worker).
 */
let obterConferencia: () => ConferenciaPedida | undefined = () => undefined;
export function usarConferencia(fn: (() => ConferenciaPedida | undefined) | null) {
  obterConferencia = fn ?? (() => undefined);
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

/** O cardápio guardado (o mesmo para todos): quem chega quando a memória vence espera o mesmo cálculo. */
const cardapio = new MemoriaCurta<"todos", CardapioOnline>();
/** Revisões recentes pelo conteúdo do carrinho (sem a chave), com teto de entradas (proteção da memória). */
const revisoes = new Map<string, { em: number; dados: RevisaoDoPedidoOnline }>();
const REVISOES_GUARDADAS = 2000;
type Limites = { ip: number; carrinho: number; todos: number; link?: number };
/** A fila de cada unidade guardada (a leitura em andamento também: quem chega junto espera a mesma). */
const cenarios = new MemoriaCurta<number, Cenario>();

/**
 * Limites por minuto. Ler o cardápio a cada toque é barato; revisar faz a conta inteira; "pagar" quase nunca. O teto
 * geral ("todos") é um fusível contra ataque grande, dezenas de vezes acima do pico esperado (decisão 0051, H10).
 */
export const LIMITES = {
  cardapio: { ip: 120, carrinho: 0, todos: 60_000 },
  // As fotos do cardápio (ideia 27; revisão do PR 394): contadas na MEMÓRIA do processo, como o site (sem gravar no banco a
  // cada foto). Por IP: cinco cardápios cheios por minuto, com folga para uma rede de celular que junta muitos clientes num
  // IP só. Teto geral: 100 por segundo, o que a fila de 1 conexão das fotos aguenta mesmo se nenhuma estivesse na memória
  // (cada leitura leva poucos milissegundos); no uso normal quase todas saem da memória do servidor ou do aparelho.
  foto: { ip: 600, carrinho: 0, todos: 6_000 },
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
  // "Este pedido é o do meu carrinho?": uma vez por abertura do pedido confirmado.
  carrinhoDoPedido: { ip: 60, carrinho: 0, link: 30, todos: 30_000 },
  // O "Acompanhe" público sem conta (decisão 0076): a página pergunta a cada 10 s (15 s no Pronto) e para no Entregue; aba
  // escondida não pergunta. Por código: 30 por minuto (o mesmo link aberto em uns 5 aparelhos, ou o QR lido várias vezes),
  // contado só quando o pedido é achado (o segredo inventado não cria contador). Por IP: 600 (IPv6 pela faixa /56), porque o
  // Wi-Fi da loja (e a rede do celular) junta muitos clientes num IP só: uns 100 aparelhos acompanhando juntos. O segredo tem
  // 256 bits: o limite não é contra adivinhar (impossível), é para o banco não virar alvo.
  acompanhe: { ip: 600, carrinho: 0, link: 30, todos: 60_000 },
  // O aviso "Senha 047 pronta" pelo Acompanhe (plano da senha, PR 10): ligar e parar são toques raros, como os avisos do link do
  // pedido. Por código: 10 por minuto (uns 3 aparelhos tentando de novo); por IP: 20.
  acompanheAvisos: { ip: 20, carrinho: 0, link: 10, todos: 3_000 },
  // "Não quero mais ofertas" na notificação do Clube (decisão 0072, parte 6b): um toque raro, sem login (o código do aviso).
  pararOfertas: { ip: 30, carrinho: 0, todos: 3_000 },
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
    return json(await cardapio.ler("todos", async () => cardapioOnline(db, noAmbiente(obterPix(db), obterCartao(db)))));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

const FOTO_NAO_ENCONTRADA = "Foto não encontrada.";
const MUITAS_FOTOS = "Muitos toques seguidos. Espere um minuto e tente de novo.";

// ---------------------------------------------------------------- fotos do cardápio (ideia 27; revisão do PR 394)
// Como o site (apps/site/app/_partes/vitrine.ts): o limite em memória, a lista das versões guardada alguns segundos, o arquivo
// guardado na memória pela versão (MemoriaDeFotos, a mesma conta do site) e a leitura do banco na fila própria de 1 conexão.

/** O arquivo de cada foto (produto e versão), até 32 MB; passou, sai a usada há mais tempo. */
const memoriaDasFotos = new MemoriaDeFotos();
/** A versão da foto de cada produto (a visão loja_foto), guardada pelo mesmo tempo do cardápio (a leitura em andamento também). */
const versoes = new MemoriaCurta<"todas", Map<number, VersaoDaFotoNaLoja>>();
/** Os contadores das fotos (refeitos se o limite mudar, como nos testes). */
let limitesDasFotos: { ip: number; todos: number; porIp: LimitePorMinuto; geral: LimitePorMinuto } | null = null;

function esquecerFotos() {
  memoriaDasFotos.limpar();
  versoes.limpar();
  limitesDasFotos = null;
}

/** O limite das fotos, em memória: por IP (atrás do nosso proxy) e, por último, o teto geral (quem passou do próprio não gasta o geral). */
function fotoPodeSeguir(req: Request): boolean {
  const l = LIMITES.foto;
  if (!limitesDasFotos || limitesDasFotos.ip !== l.ip || limitesDasFotos.todos !== l.todos)
    limitesDasFotos = { ip: l.ip, todos: l.todos, porIp: new LimitePorMinuto(l.ip), geral: new LimitePorMinuto(l.todos) };
  const quem = ipDe(req);
  if (quem && !limitesDasFotos.porIp.permitir(quem)) return false;
  return limitesDasFotos.geral.permitir("todos");
}

const versoesDasFotos = () => versoes.ler("todas", () => fotosDoCardapioOnline(obterBancoDasFotos()));

const fotoNaoEncontrada = () => json({ erro: "nao_encontrado", mensagem: FOTO_NAO_ENCONTRADA }, 404);

/**
 * GET /api/loja/foto/<produto>?v=<versão>: a foto do produto no cardápio (ideia 27; decisão 0051 H13 revista). Só a que a
 * visão loja_foto mostra (a foto ativa de um produto que o site mostra, ligada pelo id). Na ordem:
 * 1. o limite (em memória), antes de qualquer leitura do banco: passou, 429;
 * 2. o id (só dígitos): torto, 404 sem ler o banco;
 * 3. a versão que vale agora (lista guardada alguns segundos): produto sem foto, foto tirada, produto desativado, 404;
 *    versão errada ou faltando, 308 para o endereço certo, como o site; o aparelho que já tem a foto, 304;
 * 4. o arquivo, da memória ou do banco (fila de 1 conexão), e guardado pela versão.
 * Com a versão certa, o aparelho guarda para sempre (a foto nova tem outra versão). O arquivo é o WebP já refeito pelo
 * servidor na gravação (sem dados da câmera, decisão 0022). Foto tirada ou trocada some em até alguns segundos (o tempo
 * da lista guardada, LOJA_CACHE_SEGUNDOS, como o cardápio).
 */
export async function verFoto(req: Request, produto: string): Promise<Response> {
  try {
    if (!fotoPodeSeguir(req)) return json({ erro: "bloqueado", mensagem: MUITAS_FOTOS }, 429, { "retry-after": "60" });
    const id = idDaFotoNaLoja(produto);
    if (id === null) return fotoNaoEncontrada();
    const foto = (await versoesDasFotos()).get(id);
    if (!foto) return fotoNaoEncontrada();
    if (new URL(req.url).searchParams.get("v") !== foto.versao)
      // Relativo: vale atrás do proxy (Caddy). O id já foi conferido (só dígitos).
      return new Response(null, { status: 308, headers: { location: `/api/loja/foto/${id}?v=${foto.versao}`, "cache-control": "no-store" } });
    const etag = `"${foto.versao}"`;
    const cabecalhos = {
      etag,
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; sandbox",
    };
    if (req.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers: cabecalhos });
    const chave = `${id}:${foto.versao}`;
    let conteudo = memoriaDasFotos.pegar(chave);
    if (!conteudo) {
      const f = await fotoDoCardapioOnline(obterBancoDasFotos(), id);
      // Trocada ou tirada entre as duas leituras: nunca o arquivo de outra versão com a etiqueta desta.
      if (!f || f.versao !== foto.versao) return fotoNaoEncontrada();
      memoriaDasFotos.guardar(chave, f.conteudo);
      conteudo = f.conteudo;
    }
    return new Response(new Uint8Array(conteudo), {
      headers: { ...cabecalhos, "content-type": "image/webp", "content-length": String(conteudo.length), "content-disposition": "inline" },
    });
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

export async function revisar(req: Request): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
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
    // O segredo da sessão: o telefone da conta, para a suspensão do pagar na entrega pelo resumo (migração 0143).
    const segredoDaConta = contaId ? lerCookieDoCliente(req) : null;
    const dados = await revisarPedidoOnline(db, corpo, { contaId, segredoDaConta: typeof segredoDaConta === "string" ? segredoDaConta : null, ...noAmbiente(obterPix(db)) });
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
    // O segredo da sessão vai junto: os dados pessoais da conta (nome, telefone, alergia) só saem do banco por ele (Portão 3, M1).
    const segredoDaConta = lerCookieDoCliente(req);
    return json(
      await pagarPedidoOnline(
        db,
        corpo,
        {
          contaId: await contaDoAparelho(db, req),
          segredoDaConta: typeof segredoDaConta === "string" ? segredoDaConta : null,
          ip,
          conferencia: obterConferencia(),
          filaDoEnvio: obterBancoDoEnvio(),
        },
        obterPix(db),
        obterCartao(db),
      ),
    );
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/** A fila da unidade, guardada por alguns segundos (`fresco`: lê agora e guarda). */
const cenarioGuardado = (db: Banco) => (unidadeId: number, fresco: boolean) => cenarios.ler(unidadeId, () => lerCenario(db, unidadeId), fresco);

/** A resposta de "não achei" é UMA só: código errado, de outro formato, vencido ou da conta apagada (decisão 0068). */
export const PEDIDO_NAO_ENCONTRADO = LINK_NAO_ENCONTRADO;

/**
 * GET /api/loja/acompanhe/<segredo>: o "Acompanhe" público sem conta (decisão 0076). Só leitura; só a senha, a situação, a
 * posição e a previsão. Errado, vencido ou inexistente: a MESMA resposta 404 (o mesmo corpo).
 */
export async function verAcompanhe(req: Request, segredo: string): Promise<Response> {
  try {
    const db = obterBanco();
    const l = LIMITES.acompanhe;
    // Por IP pela faixa larga (IPv6 por /56: uma casa recebe a /56 inteira) e o fusível de todos, antes de procurar.
    const quem = ipLargoDe(req);
    await limitarRequisicoes(db, [
      ...(quem ? [{ chave: chaveDoLimite("loja:acompanhe:ip", quem), maximo: l.ip }] : []),
      { chave: "loja:acompanhe:todos", maximo: l.todos },
    ]);
    // Por segredo, só depois de achar o pedido (no banco, só um resumo do segredo).
    const p = await acompanhePublico(db, segredo, {
      cenario: cenarioGuardado(db),
      aoAchar: () => limitarRequisicoes(db, [{ chave: chaveDoLimite("loja:acompanhe:link", segredo), maximo: l.link }]),
    });
    return p ? json(p) : json({ erro: "nao_encontrado", mensagem: ACOMPANHE_NAO_ENCONTRADO }, 404);
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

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
 * POST /api/loja/pedido/<segredo>/carrinho (`{ carrinhos }`, resumos das chaves): qual dos carrinhos deste aparelho virou este
 * pedido (faxina, defeito 3). Só leitura; link que não vale: 404.
 */
export async function carrinhoDoPedido(req: Request, segredo: string): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    await limitar(db, "carrinhoDoPedido", req, null, segredo);
    const r = await pedidoEDoCarrinho(db, segredo, await corpoJson(req, 2_000));
    return r ? json(r) : json({ erro: "nao_encontrado", mensagem: PEDIDO_NAO_ENCONTRADO }, 404);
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
    // A loja só paga no banco simulado e PEDE a conferência: quem confirma é o worker (Portão 3, M2).
    return json(await simularPagamentoOnline(db, segredo, obterPix(db), codigo, undefined, await contaDoAparelho(db, req), { conferencia: obterConferencia() }));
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
    const cookie = lerCookieDoCliente(req);
    const sessao = await contaDaSessao(db, cookie);
    return json(
      await inscreverParaAvisos(db, segredo, corpo, {
        contaId: sessao?.contaId ?? null,
        sessaoId: sessao?.sessaoId ?? null,
        segredo: sessao && typeof cookie === "string" ? cookie : null,
      }),
    );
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

/**
 * POST /api/loja/acompanhe/<segredo>/avisos: liga o aviso "Senha 047 pronta" deste aparelho (o corpo é a inscrição do
 * navegador), só depois do toque do cliente (plano da senha, PR 10). Link errado ou vencido: a mesma resposta 404 do Acompanhe.
 */
export async function ligarAvisoDoAcompanhe(req: Request, segredo: string): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    await limitar(db, "acompanheAvisos", req, null, segredo);
    if (!obterChavePublica()) return json({ erro: "conflito", mensagem: "Os avisos no celular não estão disponíveis agora." }, 409);
    return json(await ligarAvisoDaSenha(db, segredo, await corpoJson(req, CORPO_DOS_AVISOS)));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/** POST /api/loja/acompanhe/<segredo>/avisos/parar: desliga o aviso da senha deste aparelho (o corpo traz o endereço). */
export async function pararAvisoDoAcompanhe(req: Request, segredo: string): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    await limitar(db, "acompanheAvisos", req, null, segredo);
    return json(await pararAvisoDaSenha(db, segredo, await corpoJson(req, CORPO_DOS_AVISOS)));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/**
 * POST /api/loja/ofertas/parar (`{ codigo }`): o "Não quero mais ofertas" da notificação do Clube (decisão 0072, parte 6b,
 * H134). Sem login: o código que veio cifrado no aviso é a chave. Desliga as ofertas da conta e todos os aparelhos dela. A
 * resposta é sempre a mesma (`{ ok: true }`), com o código certo, errado ou vencido.
 */
export async function pararOfertasPeloAviso(req: Request): Promise<Response> {
  try {
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    await limitar(db, "pararOfertas", req, null);
    return json(await descadastrarOfertas(db, await corpoJson(req, 1024)));
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}
