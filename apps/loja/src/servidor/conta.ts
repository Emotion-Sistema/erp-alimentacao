/**
 * API pública da conta do cliente (E26 parte 2, decisão 0053; RC-21; skill pagina-publica). Toda regra fica no domínio
 * (cliente-conta.ts); aqui só HTTP:
 * - o aparelho logado guarda um segredo num cookie HttpOnly, SameSite=Lax (no servidor, só o resumo);
 * - todo POST exige o cabeçalho Origin da própria loja (o cookie não serve a outro site);
 * - limite de requisições por IP (atrás do nosso proxy; IPv6 pela faixa /64), por e-mail (pedir código e entrar), por
 *   aparelho (o segredo do cookie) e um fusível geral, contado POR ÚLTIMO (quem já passou do próprio limite não gasta o
 *   dos outros);
 * - resposta sem cache, fora da busca e sem detalhe técnico; nenhum dado de outra pessoa.
 */
import { type Banco } from "@erp/banco";
import { bancoDaLoja } from "./banco";
import {
  apagarContaDoCliente,
  autorizarNoCelular,
  buscadorDoAmbiente,
  buscarCepDaConta,
  chaveDoLimite,
  chavePublicaDoWebPush,
  codigoDoClubeParaComanda,
  conectarContaAoTotem,
  confirmacaoDoTotemNoCelular,
  copiaDosDadosDaConta,
  contaDaSessao,
  desligarContaDoConvenio,
  desconectarDoTotemPeloCelular,
  desligarContaDoFuncionario,
  enviadorDoAmbiente,
  entrarComCodigo,
  entrarNoClube,
  ErroDeRegra,
  guardarNaContaDoCliente,
  ligarContaAoConvenio,
  ligarOfertasNoAparelho,
  ofertasLigadasNoAparelho,
  pararOfertasNoAparelho,
  ligarContaAoFuncionario,
  linkDoPedidoDaConta,
  limitarRequisicoes,
  mudarAlergiasDoClube,
  mudarDadosDoCliente,
  mudarEnderecoDoClube,
  mudarOfertasDoClube,
  pedirCodigoDeEntrada,
  pedirCortesiaDeAniversario,
  pedirDeNovoNaConta,
  pedirSobremesaNaConta,
  comTetosDoEnvio,
  previaDoTotemNoCelular,
  resumoCurtoDoEmail,
  SESSAO_DIAS,
  sairDaContaDoCliente,
  sairDeTodosOsAparelhos,
  sairDoClube,
  totemDoCelular,
  verContaDoCliente,
  type BuscadorDeCep,
  type EnviadorDeCodigo,
} from "@erp/dominio";
import { conferirOrigem, corpoJson, ipDe, ipLargoDe, json, lerCookie, respostaDeErro } from "./http";

const PREFIXO = process.env.NODE_ENV === "production" ? "__Host-" : "";
export const COOKIE_CLIENTE = `${PREFIXO}erp_cliente`;
const CORPO_MAXIMO = 20 * 1024;
const ERRO_INTERNO = "Algo deu errado. Tente de novo daqui a pouco.";

let obterBanco: () => Banco = bancoDaLoja;
let obterEnviador: () => EnviadorDeCodigo | null = () => enviadorDoAmbiente().enviador;
let obterBuscador: () => BuscadorDeCep | null = () => buscadorDoAmbiente().buscador;
/** Permite trocar o banco, o envio do código e a busca do CEP nos testes. */
export function usarBuscadorDeCep(fn: () => BuscadorDeCep | null) {
  obterBuscador = fn;
}
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
}
export function usarEnviador(fn: () => EnviadorDeCodigo | null) {
  obterEnviador = fn;
}

/** O aparelho que pediu o código de entrada (segredo curto; no banco, só o resumo junto do código). */
export const COOKIE_DO_CODIGO = `${PREFIXO}erp_cliente_codigo`;

export const lerCookieDoCliente = (req: Request) => lerCookie(req, COOKIE_CLIENTE);

const seguro = () => (process.env.NODE_ENV === "production" ? "; Secure" : "");
const cookieDoCodigo = (aparelho: string) => `${COOKIE_DO_CODIGO}=${aparelho}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${24 * 60 * 60}${seguro()}`;
const cookieDaSessao = (segredo: string) => `${COOKIE_CLIENTE}=${segredo}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSAO_DIAS * 24 * 60 * 60}${seguro()}`;
const cookieApagado = () => `${COOKIE_CLIENTE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${seguro()}`;
/** O resumo do e-mail do corpo (o mesmo que a exclusão da conta apaga dos limites). */
const resumoDoEmail = (c: unknown) =>
  c && typeof c === "object" && "email" in c && typeof (c as { email: unknown }).email === "string" ? resumoCurtoDoEmail((c as { email: string }).email) : null;

/**
 * Limites por minuto de cada ação (hipótese H6 da decisão 0053): por IP, por e-mail e por APARELHO (o segredo do
 * cookie). O fusível geral ("todos") protege o banco num ataque grande e é contado por último. O convênio faz a busca
 * lenta (scrypt): o fusível dele é bem menor. Os tetos por hora e por dia ficam no domínio (limite_tentativa).
 */
export const LIMITES_DA_CONTA = {
  ver: { ip: 120, aparelho: 120, email: 0, todos: 60_000 },
  // O código (Portão 3, parte A, B5): sem fusível na rota (todos: 0). Os tetos de todos e da rede (IPv6 por /56) contam só
  // quando o e-mail vai sair de fato, por 10 minutos: `comTetosDoEnvio` (cliente-codigo-tetos.ts). Aqui ficam os por minuto
  // de cada IP e de cada e-mail, que só barram a própria origem.
  codigo: { ip: 10, aparelho: 0, email: 3, todos: 0 },
  entrar: { ip: 30, aparelho: 0, email: 10, todos: 6_000 },
  mexer: { ip: 60, aparelho: 60, email: 0, todos: 20_000 },
  funcionario: { ip: 10, aparelho: 10, email: 0, todos: 600 },
  convenio: { ip: 10, aparelho: 10, email: 0, todos: 120 },
  // "Pedir de novo" de um pedido da conta (E28 parte 2, decisão 0070): a revisão inteira de cada item.
  pedirDeNovo: { ip: 30, aparelho: 30, email: 0, todos: 6_000 },
  // Clube E-MOTION (decisão 0072, H21): entrar no Clube (os tetos por conta e por IP, por 10 minutos e por dia, ficam no
  // domínio, contados antes de conferir o CPF) e a busca do CEP (que pergunta a um serviço de fora: fusível baixo).
  clube: { ip: 10, aparelho: 10, email: 0, todos: 600 },
  cep: { ip: 30, aparelho: 30, email: 0, todos: 1_200 },
  // A cópia dos dados (H24 da 0072): um toque raro e pesado (lê tudo da conta). Os tetos por conta (hora e dia) ficam no domínio.
  copia: { ip: 5, aparelho: 5, email: 0, todos: 300 },
  // As ofertas do Clube neste celular (decisão 0072, parte 6b): ligar e parar são toques raros; conferir, uma vez por página
  // aberta. Os 5 aparelhos por conta, no banco.
  ofertasNoCelular: { ip: 20, aparelho: 20, email: 0, todos: 3_000 },
  conferirOfertas: { ip: 60, aparelho: 60, email: 0, todos: 30_000 },
  // A conta do app no totem (migração 0124, PR T3b): a prévia "Conectar ao Totem X?", conectar e desconectar são toques raros
  // (os tetos por conta e por IP, por hora, ficam no domínio); ver a conexão, uma vez por página aberta e a cada poucos
  // segundos enquanto conectado.
  totem: { ip: 20, aparelho: 20, email: 0, todos: 3_000 },
  totemVer: { ip: 60, aparelho: 60, email: 0, todos: 30_000 },
} as const;
type Grupo = keyof typeof LIMITES_DA_CONTA;


async function limitar(db: Banco, grupo: Grupo, req: Request, ctx: { segredo: string | null; corpo?: unknown }) {
  const l = LIMITES_DA_CONTA[grupo];
  const ip = ipDe(req);
  const email = l.email ? resumoDoEmail(ctx.corpo) : null;
  await limitarRequisicoes(db, [
    ...(ip ? [{ chave: chaveDoLimite(`cliente:${grupo}:ip`, ip), maximo: l.ip }] : []),
    ...(email ? [{ chave: `cliente:${grupo}:em:${email}`, maximo: l.email }] : []),
    ...(ctx.segredo && l.aparelho ? [{ chave: chaveDoLimite(`cliente:${grupo}:aparelho`, ctx.segredo), maximo: l.aparelho }] : []),
    // Por último: quem passou do próprio limite não gasta o fusível de todos. Sem fusível (0): o do código fica no envio.
    ...(l.todos ? [{ chave: `cliente:${grupo}:todos`, maximo: l.todos }] : []),
  ]);
}

/** GET /api/loja/conta: a conta deste aparelho (ou nula) e se dá para entrar (há envio de código ligado). */
export async function verConta(req: Request): Promise<Response> {
  try {
    const db = obterBanco();
    const segredo = lerCookieDoCliente(req);
    await limitar(db, "ver", req, { segredo });
    const enviador = obterEnviador();
    const conta = await verContaDoCliente(db, segredo, { buscaDeCep: !!obterBuscador() });
    // Cookie que não vale mais (saiu de todos, apagou, venceu): o navegador esquece.
    return json({ conta, entrarDisponivel: !!enviador, simulacao: !!enviador?.simulacao }, 200, segredo && !conta ? { "set-cookie": cookieApagado() } : {});
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/** As ações que existem e o limite de cada uma: ação nova entra aqui (o `switch` de agirNaConta cobra o resto). */
const GRUPO = {
  codigo: "codigo",
  entrar: "entrar",
  dados: "mexer",
  guardar: "mexer",
  sair: "mexer",
  "sair-de-todos": "mexer",
  apagar: "mexer",
  funcionario: "funcionario",
  "funcionario-desligar": "mexer",
  convenio: "convenio",
  "convenio-desligar": "mexer",
  // Um link novo para um pedido da conta (E28, decisão 0068).
  acompanhar: "mexer",
  // Os itens de um pedido da conta, conferidos agora (E28 parte 2, decisão 0070).
  "pedir-de-novo": "pedirDeNovo",
  // Clube E-MOTION (decisão 0072).
  "clube-entrar": "clube",
  "clube-endereco": "mexer",
  "clube-alergias": "mexer",
  "clube-ofertas": "mexer",
  "clube-sair": "mexer",
  // A cortesia de aniversário pedida (H73 da 0072): uma por ano por conta (o banco confere).
  "clube-cortesia": "mexer",
  cep: "cep",
  // "Baixar uma cópia dos meus dados" (H24 da 0072): só a própria conta, com o CPF completo.
  copia: "copia",
  // "Receber ofertas neste celular" (decisão 0072, parte 6b): o corpo é a inscrição do navegador (ou só o endereço dela).
  "clube-ofertas-ligar": "ofertasNoCelular",
  "clube-ofertas-parar": "ofertasNoCelular",
  "clube-ofertas-conferir": "conferirOfertas",
  // O código do Clube para a comanda (parte 5b da 0072): 6 números, 5 minutos, uso único; 10 por hora por conta no domínio.
  "clube-codigo": "mexer",
  // A conta do app no totem (PR T3b): o código do QR vale 2 minutos, uma vez, só para aquele totem.
  "totem-previa": "totem",
  "totem-conectar": "totem",
  "totem-ver": "totemVer",
  "totem-sair": "totem",
  // O desconto e a troca no totem (PR T3b parte 2b): "Usar" com os 2 dígitos que o totem mostra (3 erros encerram, no banco).
  "totem-autorizar": "totem",
  // A sobremesa guardada de um pedido do totem da conta (PR T2c, H20): "Pode preparar a sobremesa" (uma vez; quem manda é o
  // worker, a loja só pede e espera alguns segundos para mostrar a previsão).
  sobremesa: "totem",
} as const satisfies Record<string, Grupo>;
type AcaoDaConta = keyof typeof GRUPO;
/** Só as chaves escritas acima: palavra interna da linguagem ("toString") não é ação. */
const ehAcao = (acao: string): acao is AcaoDaConta => Object.hasOwn(GRUPO, acao);

/** POST /api/loja/conta/<ação>. */
export async function agirNaConta(req: Request, { params }: { params: Promise<{ acao: string }> }): Promise<Response> {
  try {
    const { acao } = await params;
    if (!ehAcao(acao)) throw new ErroDeRegra("nao_encontrado", "Não encontrado.");
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    const segredo = lerCookieDoCliente(req);
    const corpo = await corpoJson(req, CORPO_MAXIMO);
    await limitar(db, GRUPO[acao], req, { segredo, corpo });
    switch (acao) {
      case "codigo": {
        // O aparelho que pediu o código ganha um cookie curto: digitar o código nele tem um limite só seu (decisão 0053).
        // Os tetos do envio (B5) só contam quando o e-mail sai: depois de validar o corpo e dos tetos de cada e-mail.
        const base = obterEnviador();
        const enviador = base ? comTetosDoEnvio(db, base, ipLargoDe(req)) : null;
        const { aparelho, ...resposta } = await pedirCodigoDeEntrada(db, corpo, enviador, lerCookie(req, COOKIE_DO_CODIGO));
        return json(resposta, 200, { "set-cookie": cookieDoCodigo(aparelho) });
      }
      case "entrar": {
        const r = await entrarComCodigo(db, corpo, { ip: ipDe(req), aparelho: lerCookie(req, COOKIE_DO_CODIGO) }, segredo);
        if (!r.entrou) return json(r);
        return json({ entrou: true, criada: r.criada }, 200, { "set-cookie": cookieDaSessao(r.segredo) });
      }
      case "dados":
        return json(await mudarDadosDoCliente(db, segredo, corpo));
      case "guardar":
        return json(await guardarNaContaDoCliente(db, segredo, corpo));
      case "sair":
        return json(await sairDaContaDoCliente(db, segredo), 200, { "set-cookie": cookieApagado() });
      case "sair-de-todos":
        return json(await sairDeTodosOsAparelhos(db, segredo), 200, { "set-cookie": cookieApagado() });
      case "apagar":
        return json(await apagarContaDoCliente(db, segredo, corpo), 200, { "set-cookie": cookieApagado() });
      case "funcionario":
        return json(await ligarContaAoFuncionario(db, segredo, corpo, { ip: ipDe(req) }));
      case "funcionario-desligar":
        return json(await desligarContaDoFuncionario(db, segredo));
      case "convenio":
        return json(await ligarContaAoConvenio(db, segredo, corpo, { ip: ipDe(req) }));
      case "convenio-desligar":
        return json(await desligarContaDoConvenio(db, segredo));
      case "acompanhar":
        return json(await linkDoPedidoDaConta(db, segredo, corpo));
      case "pedir-de-novo":
        return json(await pedirDeNovoNaConta(db, segredo, corpo));
      // O Clube volta como a própria pessoa vê (CPF só mascarado; nunca o resumo nem o cifrado).
      case "clube-entrar":
        return json(await entrarNoClube(db, segredo, corpo, { ip: ipDe(req) }));
      case "clube-endereco":
        return json(await mudarEnderecoDoClube(db, segredo, corpo));
      case "clube-alergias":
        return json(await mudarAlergiasDoClube(db, segredo, corpo));
      case "clube-ofertas":
        return json(await mudarOfertasDoClube(db, segredo, corpo));
      case "clube-sair":
        return json(await sairDoClube(db, segredo, corpo));
      case "clube-cortesia":
        return json(await pedirCortesiaDeAniversario(db, segredo, corpo));
      case "clube-ofertas-ligar":
        if (!chavePublicaDoWebPush()) throw new ErroDeRegra("conflito", "Os avisos no celular não estão disponíveis agora.");
        return json(await ligarOfertasNoAparelho(db, segredo, corpo));
      case "clube-ofertas-parar":
        return json(await pararOfertasNoAparelho(db, segredo, corpo));
      case "clube-ofertas-conferir":
        return json(await ofertasLigadasNoAparelho(db, segredo, corpo));
      case "cep":
        return json(await buscarCepDaConta(db, segredo, corpo, obterBuscador()));
      case "clube-codigo":
        return json(await codigoDoClubeParaComanda(db, segredo, corpo));
      // A conta do app no totem (PR T3b): o totem só recebe o primeiro nome e os pontos (H15).
      case "totem-previa":
        return json(await previaDoTotemNoCelular(db, segredo, corpo));
      case "totem-conectar":
        return json(await conectarContaAoTotem(db, segredo, corpo, { ip: ipDe(req) }));
      // Com a conexão, a confirmação que o totem pediu (o desconto e a troca; nunca os 2 dígitos; PR T3b parte 2b).
      case "totem-ver":
        return json({ conexao: await totemDoCelular(db, segredo), confirmacao: await confirmacaoDoTotemNoCelular(db, segredo) });
      case "totem-autorizar":
        return json(await autorizarNoCelular(db, segredo, corpo));
      case "totem-sair":
        return json(await desconectarDoTotemPeloCelular(db, segredo));
      case "sobremesa":
        return json(await pedirSobremesaNaConta(db, segredo, corpo));
      case "copia":
        return json(await copiaDosDadosDaConta(db, segredo, corpo), 200, { "content-disposition": 'attachment; filename="meus-dados-emotion.json"' });
    }
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/** A conta logada deste aparelho, para a revisão do pedido (desconto). Nulo: convidado. */
export async function contaDoAparelho(db: Banco, req: Request): Promise<number | null> {
  return (await contaDaSessao(db, lerCookieDoCliente(req)))?.contaId ?? null;
}
