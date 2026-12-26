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
  buscadorDoAmbiente,
  buscarCepDaConta,
  chaveDoLimite,
  chavePublicaDoWebPush,
  codigoDoClubeParaComanda,
  conectarContaAoTotem,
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
  reservarTentativa,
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
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro } from "./http";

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

function lerCookie(req: Request, cookie: string): string | null {
  for (const parte of (req.headers.get("cookie") ?? "").split(";")) {
    const [nome, ...valor] = parte.trim().split("=");
    if (nome === cookie) return valor.join("=") || null;
  }
  return null;
}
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
  // O fusível do código (Portão 3, parte A, B5): 120 por minuto (antes 3.000) e, por hora, LIMITES_POR_HORA abaixo.
  codigo: { ip: 10, aparelho: 0, email: 3, todos: 120 },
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

/**
 * Tetos por HORA (tabela `limite_tentativa`, no relógio do banco), contados depois dos do minuto (Portão 3, parte A, B5).
 * Só o "mandar código", que envia e-mail: com o fusível só por minuto (3.000), muitas redes faziam a loja mandar até cerca
 * de 4 milhões de e-mails por dia para endereços quaisquer (custo e reputação do domínio). Hipótese H-B5 da decisão 0053:
 * no pior caso esperado, ~20 códigos por minuto e ~200 por hora (todas as lojas, numa campanha de ofertas); folga de 3 a 6
 * vezes. Com isso o máximo é 600 e-mails por hora (14.400 por dia). Por IP, 30 por hora (o Wi-Fi da loja com muita gente
 * entrando). Barrar a entrada por código de todos por uma hora exige 20 redes; quem já entrou continua (a sessão dura
 * SESSAO_DIAS dias) e o pedido sem conta não usa código.
 */
export const LIMITES_POR_HORA: Partial<Record<Grupo, { ip: number; todos: number }>> = {
  codigo: { ip: 30, todos: 600 },
};
const MUITOS_CODIGOS_AGORA = "Muitos códigos pedidos agora. Espere alguns minutos e tente de novo, ou peça sem conta.";

async function limitar(db: Banco, grupo: Grupo, req: Request, ctx: { segredo: string | null; corpo?: unknown }) {
  const l = LIMITES_DA_CONTA[grupo];
  const ip = ipDe(req);
  const email = l.email ? resumoDoEmail(ctx.corpo) : null;
  await limitarRequisicoes(db, [
    ...(ip ? [{ chave: chaveDoLimite(`cliente:${grupo}:ip`, ip), maximo: l.ip }] : []),
    ...(email ? [{ chave: `cliente:${grupo}:em:${email}`, maximo: l.email }] : []),
    ...(ctx.segredo && l.aparelho ? [{ chave: chaveDoLimite(`cliente:${grupo}:aparelho`, ctx.segredo), maximo: l.aparelho }] : []),
    // Por último: quem passou do próprio limite não gasta o fusível de todos.
    { chave: `cliente:${grupo}:todos`, maximo: l.todos },
  ]);
  // Depois do minuto, os tetos por hora (B5): o do IP antes do de todos (quem passou do próprio não gasta o geral).
  const h = LIMITES_POR_HORA[grupo];
  if (
    h &&
    !(await reservarTentativa(db, [
      ...(ip ? [{ chave: chaveDoLimite(`cliente:${grupo}:ip-hora`, ip), maximo: h.ip, janela: "hora" as const }] : []),
      { chave: `cliente:${grupo}:todos-hora`, maximo: h.todos, janela: "hora" as const },
    ]))
  )
    throw new ErroDeRegra("bloqueado", MUITOS_CODIGOS_AGORA);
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

const ACOES = [
  "codigo", "entrar", "dados", "guardar", "sair", "sair-de-todos", "apagar", "funcionario", "funcionario-desligar", "convenio",
  "convenio-desligar", "acompanhar", "pedir-de-novo", "clube-entrar", "clube-endereco", "clube-alergias", "clube-ofertas",
  "clube-sair", "clube-cortesia", "clube-codigo", "cep", "copia", "clube-ofertas-ligar", "clube-ofertas-parar", "clube-ofertas-conferir",
  "totem-previa", "totem-conectar", "totem-ver", "totem-sair",
] as const;
type AcaoDaConta = (typeof ACOES)[number];
const GRUPO: Record<AcaoDaConta, Grupo> = {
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
};

/** POST /api/loja/conta/<ação>. */
export async function agirNaConta(req: Request, { params }: { params: Promise<{ acao: string }> }): Promise<Response> {
  try {
    const { acao } = await params;
    if (!(ACOES as readonly string[]).includes(acao)) throw new ErroDeRegra("nao_encontrado", "Não encontrado.");
    const a = acao as AcaoDaConta;
    conferirOrigem(req, { exigir: true });
    const db = obterBanco();
    const segredo = lerCookieDoCliente(req);
    const corpo = await corpoJson(req, CORPO_MAXIMO);
    await limitar(db, GRUPO[a], req, { segredo, corpo });
    switch (a) {
      case "codigo": {
        // O aparelho que pediu o código ganha um cookie curto: digitar o código nele tem um limite só seu (decisão 0053).
        const { aparelho, ...resposta } = await pedirCodigoDeEntrada(db, corpo, obterEnviador(), lerCookie(req, COOKIE_DO_CODIGO));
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
      case "totem-ver":
        return json({ conexao: await totemDoCelular(db, segredo) });
      case "totem-sair":
        return json(await desconectarDoTotemPeloCelular(db, segredo));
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
