/**
 * API pública da conta do cliente (E26 parte 2, decisão 0053; RC-21; skill pagina-publica). Toda regra fica no domínio
 * (cliente-conta.ts); aqui só HTTP:
 * - o aparelho logado guarda um segredo num cookie HttpOnly, SameSite=Lax (no servidor, só o resumo);
 * - todo POST exige o cabeçalho Origin da própria loja (o cookie não serve a outro site);
 * - limite de requisições por IP (atrás do nosso proxy; IPv6 pela faixa /64), por e-mail (pedir código e entrar), por
 *   conta e um fusível geral;
 * - resposta sem cache, fora da busca e sem detalhe técnico; nenhum dado de outra pessoa.
 */
import { createHash } from "node:crypto";
import { banco, type Banco } from "@erp/banco";
import {
  apagarContaDoCliente,
  chaveDoLimite,
  contaDaSessao,
  desligarContaDoConvenio,
  desligarContaDoFuncionario,
  enviadorDoAmbiente,
  entrarComCodigo,
  ErroDeRegra,
  guardarNaContaDoCliente,
  ligarContaAoConvenio,
  ligarContaAoFuncionario,
  limitarRequisicoes,
  mudarDadosDoCliente,
  pedirCodigoDeEntrada,
  SESSAO_DIAS,
  sairDaContaDoCliente,
  sairDeTodosOsAparelhos,
  verContaDoCliente,
  type EnviadorDeCodigo,
} from "@erp/dominio";
import { conferirOrigem, corpoJson, ipDe, json, respostaDeErro } from "./http";

const PREFIXO = process.env.NODE_ENV === "production" ? "__Host-" : "";
export const COOKIE_CLIENTE = `${PREFIXO}erp_cliente`;
const CORPO_MAXIMO = 20 * 1024;
const ERRO_INTERNO = "Algo deu errado. Tente de novo daqui a pouco.";

let obterBanco: () => Banco = banco;
let obterEnviador: () => EnviadorDeCodigo | null = () => enviadorDoAmbiente().enviador;
/** Permite trocar o banco e o envio do código nos testes. */
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
}
export function usarEnviador(fn: () => EnviadorDeCodigo | null) {
  obterEnviador = fn;
}

export function lerCookieDoCliente(req: Request): string | null {
  for (const parte of (req.headers.get("cookie") ?? "").split(";")) {
    const [nome, ...valor] = parte.trim().split("=");
    if (nome === COOKIE_CLIENTE) return valor.join("=") || null;
  }
  return null;
}

const seguro = () => (process.env.NODE_ENV === "production" ? "; Secure" : "");
const cookieDaSessao = (segredo: string) => `${COOKIE_CLIENTE}=${segredo}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSAO_DIAS * 24 * 60 * 60}${seguro()}`;
const cookieApagado = () => `${COOKIE_CLIENTE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${seguro()}`;
const resumoDoEmail = (c: unknown) => {
  const e = c && typeof c === "object" && "email" in c && typeof (c as { email: unknown }).email === "string" ? (c as { email: string }).email.trim().toLowerCase() : null;
  return e ? createHash("sha256").update(e).digest("base64url").slice(0, 22) : null;
};

/** Limites por minuto de cada ação (hipótese H6 da decisão 0053). O fusível geral protege o banco num ataque grande. */
export const LIMITES_DA_CONTA = {
  ver: { ip: 120, conta: 120, email: 0, todos: 60_000 },
  codigo: { ip: 10, conta: 0, email: 3, todos: 3_000 },
  entrar: { ip: 30, conta: 0, email: 10, todos: 6_000 },
  mexer: { ip: 60, conta: 60, email: 0, todos: 20_000 },
  ligar: { ip: 10, conta: 10, email: 0, todos: 2_000 },
} as const;
type Grupo = keyof typeof LIMITES_DA_CONTA;

async function limitar(db: Banco, grupo: Grupo, req: Request, ctx: { segredo: string | null; corpo?: unknown }) {
  const l = LIMITES_DA_CONTA[grupo];
  const ip = ipDe(req);
  const email = l.email ? resumoDoEmail(ctx.corpo) : null;
  await limitarRequisicoes(db, [
    { chave: `cliente:${grupo}:todos`, maximo: l.todos },
    ...(ip ? [{ chave: chaveDoLimite(`cliente:${grupo}:ip`, ip), maximo: l.ip }] : []),
    ...(email ? [{ chave: `cliente:${grupo}:em:${email}`, maximo: l.email }] : []),
    ...(ctx.segredo && l.conta ? [{ chave: chaveDoLimite(`cliente:${grupo}:conta`, ctx.segredo), maximo: l.conta }] : []),
  ]);
}

/** GET /api/loja/conta: a conta deste aparelho (ou nula) e se dá para entrar (há envio de código ligado). */
export async function verConta(req: Request): Promise<Response> {
  try {
    const db = obterBanco();
    const segredo = lerCookieDoCliente(req);
    await limitar(db, "ver", req, { segredo });
    const enviador = obterEnviador();
    const conta = await verContaDoCliente(db, segredo);
    // Cookie que não vale mais (saiu de todos, apagou, venceu): o navegador esquece.
    return json({ conta, entrarDisponivel: !!enviador, simulacao: !!enviador?.simulacao }, 200, segredo && !conta ? { "set-cookie": cookieApagado() } : {});
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

const ACOES = ["codigo", "entrar", "dados", "guardar", "sair", "sair-de-todos", "apagar", "funcionario", "funcionario-desligar", "convenio", "convenio-desligar"] as const;
type AcaoDaConta = (typeof ACOES)[number];
const GRUPO: Record<AcaoDaConta, Grupo> = {
  codigo: "codigo",
  entrar: "entrar",
  dados: "mexer",
  guardar: "mexer",
  sair: "mexer",
  "sair-de-todos": "mexer",
  apagar: "mexer",
  funcionario: "ligar",
  "funcionario-desligar": "mexer",
  convenio: "ligar",
  "convenio-desligar": "mexer",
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
      case "codigo":
        return json(await pedirCodigoDeEntrada(db, corpo, obterEnviador()));
      case "entrar": {
        const r = await entrarComCodigo(db, corpo);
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
        return json(await ligarContaAoConvenio(db, segredo, corpo));
      case "convenio-desligar":
        return json(await desligarContaDoConvenio(db, segredo));
    }
  } catch (e) {
    return respostaDeErro(e, ERRO_INTERNO);
  }
}

/** A conta logada deste aparelho, para a revisão do pedido (desconto). Nulo: convidado. */
export async function contaDoAparelho(db: Banco, req: Request): Promise<number | null> {
  return (await contaDaSessao(db, lerCookieDoCliente(req)))?.contaId ?? null;
}
