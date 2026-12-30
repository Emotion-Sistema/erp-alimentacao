/**
 * API pública da comanda pela mesa (E13 parte 3; RC-20; decisão 0034). Sem login: o código do QR no
 * endereço e o segredo do celular num cookie HttpOnly. Toda regra fica no domínio (mesa-qr.ts); aqui só
 * HTTP: limite de requisições (por celular, por IP e por mesa, um contador para cada grupo de rota), origem do
 * POST, corpo pequeno, cookie, erros sem detalhe interno e o cardápio da unidade guardado alguns segundos.
 *
 * O Clube E-MOTION na mesa (decisão 0072, parte 5e): o cookie da conta do cliente (o mesmo da loja online, `erp_cliente`)
 * também vai para o domínio: com a conta logada, o celular fica ligado ao Clube (desconto, pontos, troca e alergias).
 */
import { type Banco } from "@erp/banco";
import { bancoDaLoja } from "./banco";
import {
  cardapioDaUnidade,
  erroDoQrInvalido,
  situacaoNaMesa,
  chamarPelaMesa,
  ligarClubePelaMesa,
  paraOutraPessoaPelaMesa,
  presenteDoClubePelaMesa,
  trocarPontosPelaMesa,
  chaveDoLimite,
  encerrarPelaMesa,
  entrarNaMesa,
  estadoDaMesaPublica,
  exigirFormatoDoQr,
  lancarPelaMesa,
  limitarRequisicoes,
  mudarPelaMesa,
  tirarPelaMesa,
  retratoDaComanda,
  verMesaPublica,
  type CardapioDaMesa,
  type ComandaDaMesa,
  type RetratoDaComanda,
  type ItemDoCardapio,
} from "@erp/dominio";
import { lerCookieDoCliente } from "./conta";
import { conferirOrigem, corpoJson, ipDe, json, lerCookie, respostaDeErro } from "./http";
import { cacheMs, MemoriaCurta } from "./memoria-curta";

const PREFIXO = process.env.NODE_ENV === "production" ? "__Host-" : "";
export const COOKIE_MESA = `${PREFIXO}erp_mesa`;
/** O celular sai sozinho depois de 12 h (a comanda fechada já derruba antes). */
const DURACAO_S = 12 * 60 * 60;
const CORPO_MAXIMO = 8 * 1024;

/** Permite trocar o banco nos testes. */
let obterBanco: () => Banco = bancoDaLoja;
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
  cardapios.limpar();
  comandas.limpar();
}

/**
 * O cardápio da unidade na memória (Portão 3, gargalo G2; decisão 0034): a página da mesa lê a cada 2 s em cada celular,
 * e calcular o cardápio com a disponibilidade (RC-09) a cada leitura levou a leitura a p95 12,6 s no 5x da hipótese. O
 * mesmo prazo e a mesma variável da loja online (LOJA_CACHE_SEGUNDOS, padrão 5 s; 0 = sem memória, como nos testes de
 * tela): a página pode mostrar por até esse tempo um item que acabou de esgotar, mas lançar e enviar conferem a venda de
 * novo no banco, na transação. Um por unidade (poucas); quem chega enquanto o cálculo anda espera o mesmo cálculo.
 */
const cardapios = new MemoriaCurta<number, ItemDoCardapio[]>();
// A página da mesa marca cada adicional uma vez (revisão do PR 758).
let calcularCardapio: CardapioDaMesa = (db, unidadeId) => cardapioDaUnidade(db, unidadeId, "loja", { cadaAdicionalUmaVez: true });
/** Os testes trocam o cálculo (por exemplo, por um que conta quantas vezes calculou). */
export function usarCalculoDoCardapio(fn: CardapioDaMesa) {
  calcularCardapio = fn;
  cardapios.limpar();
}
const cardapioGuardado: CardapioDaMesa = (db, unidadeId) => cardapios.ler(unidadeId, () => calcularCardapio(db, unidadeId));

/**
 * A comanda montada na memória (Portão 3, G2 no 5x; medido em 28/12/2026): com o cardápio já guardado, cada leitura de 2 s
 * de cada celular ainda montava a comanda inteira (~20 das ~38 consultas da leitura, metade do tempo), e ela é a MESMA
 * para todos os celulares da comanda. No 5x da hipótese (12 celulares por comanda) as 10 conexões da loja enchiam disso.
 * Uma por comanda, por até COMANDA_MS (e nunca mais que LOJA_CACHE_SEGUNDOS: 0 = sem memória, como nos testes de tela).
 * Guarda o RETRATO da comanda (`retratoDaComanda`: a comanda, a conta do caixa, os prêmios, numa foto só do banco), lido só
 * depois de conferir que o celular está na comanda; o que é só do celular (quem é, a prévia e o Clube dele) é lido na hora.
 * Toque deste celular (marcar, mudar, tirar, confirmar, chamar, o Clube) esquece o retrato da mesa, e a leitura logo depois
 * já mostra o que ele fez. Enviar, lançar ou tirar pelo atendente muda a versão da comanda, e a leitura seguinte já lê um
 * retrato novo; o resto (a etapa na cozinha, um cancelamento, o caixa) aparece em até 2 s a mais.
 */
export const COMANDA_MS = 2_000;
const comandas = new MemoriaCurta<number, RetratoDaComanda>(() => Math.min(cacheMs(), COMANDA_MS));
/** A última comanda lida de cada mesa (pelo código do QR): o toque do celular sabe qual comanda esquecer. */
const comandaDaMesa = new Map<string, number>();
type MontagemDoRetrato = (db: Banco, pedidoId: number) => Promise<RetratoDaComanda>;
let montarAComanda: MontagemDoRetrato = (db, pedidoId) => retratoDaComanda(db, pedidoId);
/** Os testes trocam a montagem (por exemplo, por uma que conta quantas vezes montou). */
export function usarMontagemDaComanda(fn: MontagemDoRetrato) {
  montarAComanda = fn;
  comandas.limpar();
}
const comandaGuardada =
  (codigo: string): ComandaDaMesa =>
  (db, pedidoId, fresco) => {
    if (comandaDaMesa.size >= 1_000) comandaDaMesa.clear();
    comandaDaMesa.set(codigo, pedidoId);
    return comandas.ler(pedidoId, () => montarAComanda(db, pedidoId), fresco);
  };
function esquecerComandaDaMesa(codigo: string) {
  const pedidoId = comandaDaMesa.get(codigo);
  if (pedidoId !== undefined) comandas.esquecer(pedidoId);
}

const corpo = (req: Request) => corpoJson(req, CORPO_MAXIMO);
const ip = ipDe;

type Acao = (db: Banco, codigo: string, segredo: string | null, req: Request) => Promise<Response>;

/**
 * Limites por minuto, um contador para cada grupo de rota (Portão 3, gargalo G1, decisão 0034): antes todas as rotas
 * somavam no mesmo contador, e a leitura a cada 2 s gastava o limite do "Chamar o atendente" (em ~20 s) e o do entrar da
 * mesa (em 1 minuto). Hipóteses (carga de 25/12/2026): 47 lugares, ~26 celulares no almoço cheio, a página lê a cada 2 s
 * (30 por minuto por celular), ~4 comandas novas no pior minuto; a rede Wi-Fi da loja pode pôr o salão inteiro num IP só.
 * "Mesa" conta só os celulares com sessão valendo nela, salvo no entrar (todos) e sem IP conhecido (todos): ver
 * MESA_CONTA_TODOS abaixo.
 *
 * A mesa acima do IP em todo grupo (revisão do PR 464, B4): o IP é conferido antes da mesa e quem passa dele para ali, então
 * num minuto um IP sozinho conta na mesa no máximo o limite do IP, por mais vezes que tenha entrado (cada entrada é um
 * celular novo, com o próprio limite de celular). Antes, chamar era 20 por IP e 20 por mesa: quem entrava 2 vezes
 * (2 × 10 chamados) fechava o "Chamar o atendente" da mesa. Agora a mesa é o dobro do IP (ler, marcar, chamar): um IP
 * sozinho nunca fecha a mesa. Dois IPs no máximo já bastam (no chamar e no marcar, 2 × o IP = exatamente o máximo da
 * mesa, e o pedido seguinte de qualquer um é barrado): fechar a mesa exige 2 redes diferentes e várias entradas na mesa,
 * que o atendente vê na lista como "Cliente N". Fica aceito como risco que sobra (decisão 0034). No ler: 20 entradas × 90
 * = 1800 e a comanda cheia (30 celulares) × 90 = 2700, os dois abaixo dos 3600 do IP e dos 7200 da mesa.
 */
export const LIMITES_DA_MESA = {
  // 30 leituras por minuto por celular; 90 = a página aberta em até 3 abas. Por IP: o salão inteiro no Wi-Fi da loja
  // (26 × 30 = 780 no 1x) e folga até ~4,5x. Por mesa: o dobro do IP (uma leitura agora é barata: cardápio na memória).
  ler: { celular: 90, ip: 3600, mesa: 7200, todos: 60_000 },
  // Entrar cria uma linha no banco. Por celular: 10 tentativas (nome recusado, toque repetido). Por IP: ~4 comandas
  // novas × 2 a 3 celulares no pior minuto, no mesmo Wi-Fi (até 12), com folga: 20. Por mesa: 30 (a mesa cheia e quem
  // tenta de novo). O IP TEM que ficar abaixo da mesa: no entrar a mesa conta todos, e um IP sozinho não pode fechá-la.
  entrar: { celular: 10, ip: 20, mesa: 30, todos: 3_000 },
  // Marcar, mudar, tirar, "Encerrei" e o Clube: um toque por segundo por celular; por IP 300; por mesa, o dobro.
  marcar: { celular: 60, ip: 300, mesa: 600, todos: 30_000 },
  // Chamar o atendente: toque raro (o domínio ainda junta os repetidos em um aviso por motivo até alguém tocar "Atendi").
  // 10 por celular, 20 por IP; por mesa, o dobro.
  chamar: { celular: 10, ip: 20, mesa: 40, todos: 3_000 },
  // "todos" (Portão 3, parte A, B1): o fusível geral de cada grupo, somando todas as mesas de todas as lojas, contado por
  // último (como o `loja:<rota>:todos` da loja online). Contra um ataque espalhado por muitas redes, que nenhum limite por
  // IP pega. Hipótese H-B1 da decisão 0034: dezenas de vezes acima do pico de uma loja cheia (ler 780, entrar ~12,
  // marcar ~30 e chamar ~5 por minuto no 1x da carga de 25/12/2026); disparar exige 17 redes no ler, 100 no marcar e 150
  // no entrar e no chamar.
} satisfies Record<string, { celular: number; ip: number; mesa: number; todos: number }>;
type GrupoDaRota = keyof typeof LIMITES_DA_MESA;

/**
 * O código do QR que não vale (não existe ou foi trocado) conta num contador só dele (G4, item 17; risco B1 da decisão 0034,
 * hipótese H-G4-1), e não no limite do grupo: um celular no Wi-Fi da loja que insiste num QR velho ou inventado não gasta mais
 * o entrar (20 por IP) do salão inteiro. Por IP, 600 por minuto: a página com um QR velho continua perguntando a cada 2 s
 * (30 por minuto), então cabem 20 celulares assim na mesma rede (uma mesa cheia cujo QR foi trocado com a página aberta).
 * "todos" é o fusível geral dele, como o de cada grupo. Não é teto de quem tem o código certo: um IP barrado aqui ainda
 * entra, lê e chama na mesa de verdade.
 */
export const LIMITES_DO_QR_INVALIDO = { ip: 600, todos: 30_000 };

/**
 * O contador da mesa inteira só conta quem está nela (revisão do PR 464, M2): pedido sem sessão valendo nesta mesa (sem
 * cookie, cookie inventado, de outra mesa ou de comanda fechada) conta só por celular e por IP. Exceções:
 * - entrar: ainda não há sessão, então a mesa conta todos; por isso lá o limite por IP (20) é menor que o da mesa (30), e
 *   um IP sozinho não fecha a entrada da mesa;
 * - sem IP conhecido (fora do nosso proxy, CONFIAR_PROXY diferente de 1: só desenvolvimento e testes), a mesa conta todos,
 *   como antes, para o pedido sem sessão nunca ficar sem limite nenhum.
 */
const MESA_CONTA_TODOS: ReadonlySet<GrupoDaRota> = new Set(["entrar"]);

/** Só nos testes: um relógio fixo para a janela do minuto do limite (sem ele, o relógio do banco). */
let relogioDoLimite: () => Date | undefined = () => undefined;
export function usarRelogioDoLimite(fn: () => Date | undefined) {
  relogioDoLimite = fn;
}

/**
 * Embrulha cada rota: confere a origem do POST e o limite do grupo antes de qualquer regra. Quem passou de um limite para
 * ali e não gasta o contador seguinte, como a loja online faz com o teto geral.
 * - Código do QR que não vale (não existe ou foi trocado): só o contador do QR inválido (LIMITES_DO_QR_INVALIDO) e 404.
 * - Celular com sessão valendo nesta mesa: celular, IP e mesa, nessa ordem (o celular abusado não gasta o IP do Wi-Fi da
 *   loja). Ele NÃO passa pelo fusível geral (revisão do PR 486, M2): já tem o próprio limite e o teto de 30 por comanda, e
 *   um ataque espalhado que esgote o fusível não para a página de quem está sentado.
 * - Sem sessão valendo (sem cookie, cookie inventado, de outra mesa ou comanda fechada): IP antes do celular (revisão do PR 486, B1),
 *   para o IP barrado não gravar a linha do celular inventado; depois a mesa (só no entrar ou sem IP) e o fusível geral.
 * Conferir a sessão vem antes dos limites: é uma leitura pelo índice, mais barata que as gravações dos contadores.
 */
function rota(acao: Acao, grupo: GrupoDaRota) {
  const limites = LIMITES_DA_MESA[grupo];
  return async (req: Request, { params }: { params: Promise<{ codigo: string }> }): Promise<Response> => {
    try {
      if (req.method !== "GET") conferirOrigem(req, { exigir: true });
      const { codigo } = await params;
      // Código fora do formato: 404 sem tocar no banco (B1), nem no contador do limite.
      exigirFormatoDoQr(codigo);
      const segredo = lerCookie(req, COOKIE_MESA);
      const db = obterBanco();
      const quem = ip(req);
      const agora = relogioDoLimite();
      const situacao = await situacaoNaMesa(db, codigo, segredo);
      if (situacao === "qr_invalido") {
        // O código que não vale (G4, item 17): o contador dele, por IP e o fusível; nunca o limite do grupo nem o da mesa.
        const porIp = quem ? [{ chave: chaveDoLimite("mesa:invalido:ip", quem), maximo: LIMITES_DO_QR_INVALIDO.ip }] : [];
        await limitarRequisicoes(db, [...porIp, { chave: "mesa:invalido:todos", maximo: LIMITES_DO_QR_INVALIDO.todos }], agora);
        throw erroDoQrInvalido();
      }
      const naMesa = situacao === "na_mesa";
      const doCelular = segredo ? [{ chave: chaveDoLimite(`mesa:${grupo}:cel`, segredo), maximo: limites.celular }] : [];
      const doIp = quem ? [{ chave: chaveDoLimite(`mesa:${grupo}:ip`, quem), maximo: limites.ip }] : [];
      await limitarRequisicoes(db, naMesa ? [...doCelular, ...doIp] : [...doIp, ...doCelular], agora);
      if (MESA_CONTA_TODOS.has(grupo) || !quem || naMesa)
        await limitarRequisicoes(db, [{ chave: chaveDoLimite(`mesa:${grupo}:mesa`, codigo), maximo: limites.mesa }], agora);
      // Por último, o fusível geral do grupo (B1), só para quem não está na mesa (M2 da revisão do PR 486).
      if (!naMesa) await limitarRequisicoes(db, [{ chave: `mesa:${grupo}:todos`, maximo: limites.todos }], agora);
      try {
        return await acao(db, codigo, segredo, req);
      } finally {
        // Toque do celular (tudo menos ler): a próxima leitura monta a comanda de novo, com o que ele acabou de fazer.
        if (grupo !== "ler") esquecerComandaDaMesa(codigo);
      }
    } catch (e) {
      return respostaDeErro(e);
    }
  };
}

/**
 * A leitura da mesa. `?cardapio=0`: a leitura leve, sem o cardápio (Portão 3, G2 no 5x): a página pergunta assim a cada 2 s
 * e pede o cardápio inteiro (sem o parâmetro) ao abrir e a cada 30 s. Sem o parâmetro, a resposta de sempre (uma página
 * antiga aberta no celular continua funcionando). Os dois contam no mesmo limite ("ler").
 */
export const verMesa = rota(async (db, codigo, segredo, req) => {
  const conta = lerCookieDoCliente(req);
  const comanda = comandaGuardada(codigo);
  if (new URL(req.url).searchParams.get("cardapio") === "0") return json(await estadoDaMesaPublica(db, codigo, segredo, conta, { comanda }));
  return json(await verMesaPublica(db, codigo, segredo, conta, { cardapio: cardapioGuardado, comanda }));
}, "ler");

export const entrar = rota(
  async (db, codigo, segredo, req) => {
    const r = await entrarNaMesa(db, codigo, await corpo(req), segredo, lerCookieDoCliente(req), relogioDoLimite());
    const seguro = process.env.NODE_ENV === "production" ? "; Secure" : "";
    return json({ numero: r.numero, ...(r.clube ? { clube: r.clube } : {}) }, 200, { "set-cookie": `${COOKIE_MESA}=${r.segredo}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DURACAO_S}${seguro}` });
  },
  "entrar",
);

export const lancar = rota(async (db, codigo, segredo, req) => json(await lancarPelaMesa(db, codigo, segredo, await corpo(req))), "marcar");
export const mudar = rota(async (db, codigo, segredo, req) => json(await mudarPelaMesa(db, codigo, segredo, await corpo(req))), "marcar");
export const tirar = rota(async (db, codigo, segredo, req) => json(await tirarPelaMesa(db, codigo, segredo, await corpo(req))), "marcar");
export const encerrei = rota(async (db, codigo, segredo) => json(await encerrarPelaMesa(db, codigo, segredo)), "marcar");
export const chamar = rota(async (db, codigo, segredo, req) => json(await chamarPelaMesa(db, codigo, segredo, await corpo(req))), "chamar");

/** O Clube E-MOTION na mesa (parte 5e da 0072): ligar o celular à conta logada, trocar pontos por prêmio, "para outra pessoa". */
type AcaoDoClube = (db: Banco, codigo: string, segredo: string | null, req: Request) => Promise<unknown>;
const ACOES_DO_CLUBE: Record<"ligar" | "trocar" | "para-outra" | "presente", AcaoDoClube> = {
  ligar: (db, codigo, segredo, req) => ligarClubePelaMesa(db, codigo, segredo, lerCookieDoCliente(req)),
  trocar: async (db, codigo, segredo, req) => trocarPontosPelaMesa(db, codigo, segredo, lerCookieDoCliente(req), await corpo(req)),
  "para-outra": async (db, codigo, segredo, req) => paraOutraPessoaPelaMesa(db, codigo, segredo, lerCookieDoCliente(req), await corpo(req)),
  // H198: o presente de desconto em produto pelo celular da mesa (escolher ou "Não usar").
  presente: async (db, codigo, segredo, req) => presenteDoClubePelaMesa(db, codigo, segredo, lerCookieDoCliente(req), await corpo(req)),
};

const agirNoClube = (acao: keyof typeof ACOES_DO_CLUBE) => rota(async (db, codigo, segredo, req) => json(await ACOES_DO_CLUBE[acao](db, codigo, segredo, req)), "marcar");
export const clubeLigar = agirNoClube("ligar");
export const clubeTrocar = agirNoClube("trocar");
export const clubeParaOutra = agirNoClube("para-outra");
export const clubePresente = agirNoClube("presente");
