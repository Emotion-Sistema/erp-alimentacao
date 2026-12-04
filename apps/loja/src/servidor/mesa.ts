/**
 * API pública da comanda pela mesa (E13 parte 3; RC-20; decisão 0034). Sem login: o código do QR no
 * endereço e o segredo do celular num cookie HttpOnly. Toda regra fica no domínio (mesa-qr.ts); aqui só
 * HTTP: limite de requisições (por celular, por mesa e por IP), origem do POST, corpo pequeno, cookie
 * e erros sem detalhe interno.
 */
import { banco, type Banco } from "@erp/banco";
import {
  chamarPelaMesa,
  chaveDoLimite,
  encerrarPelaMesa,
  entrarNaMesa,
  ErroDeRegra,
  lancarPelaMesa,
  limitarRequisicoes,
  mudarPelaMesa,
  tirarPelaMesa,
  verMesaPublica,
} from "@erp/dominio";

const PREFIXO = process.env.NODE_ENV === "production" ? "__Host-" : "";
export const COOKIE_MESA = `${PREFIXO}erp_mesa`;
/** O celular sai sozinho depois de 12 h (a comanda fechada já derruba antes). */
const DURACAO_S = 12 * 60 * 60;
const CORPO_MAXIMO = 8 * 1024;

const STATUS: Record<ErroDeRegra["codigo"], number> = {
  nao_autenticado: 401,
  sem_permissao: 403,
  dados_invalidos: 400,
  conflito: 409,
  nao_encontrado: 404,
  bloqueado: 429,
  segundo_fator: 401,
  confirmar_codigo: 401,
};

/** Permite trocar o banco nos testes. */
let obterBanco: () => Banco = banco;
export function usarBanco(fn: () => Banco) {
  obterBanco = fn;
}

function json(dados: unknown, status = 200, cabecalhos: HeadersInit = {}): Response {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", ...cabecalhos },
  });
}

function respostaDeErro(e: unknown): Response {
  if (e instanceof ErroDeRegra) return json({ erro: e.codigo, mensagem: e.message }, STATUS[e.codigo]);
  console.error(JSON.stringify({ nivel: "erro", mensagem: (e as Error)?.message, pilha: (e as Error)?.stack }));
  return json({ erro: "interno", mensagem: "Algo deu errado. Tente de novo ou chame o atendente." }, 500);
}

function lerCookie(req: Request): string | null {
  for (const parte of (req.headers.get("cookie") ?? "").split(";")) {
    const [nome, ...valor] = parte.trim().split("=");
    if (nome === COOKIE_MESA) return valor.join("=") || null;
  }
  return null;
}

function ip(req: Request): string | null {
  // Só atrás do nosso proxy (que sobrescreve o cabeçalho) o IP do cliente é confiável.
  if (process.env.CONFIAR_PROXY !== "1") return null;
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
}

function conferirOrigem(req: Request) {
  const origem = req.headers.get("origin");
  if (!origem) return;
  const host = URL.canParse(origem) ? new URL(origem).host : null;
  const pedido = req.headers.get("host") || new URL(req.url).host;
  if (!host || host.toLowerCase() !== pedido.toLowerCase()) throw new ErroDeRegra("sem_permissao", "Requisição de outra origem recusada.");
}

async function corpo(req: Request): Promise<unknown> {
  // Recusa antes de ler (cabeçalho) e corta ao ler (quem mente no cabeçalho ou manda em pedaços).
  const GRANDE = "Pedido grande demais.";
  if (Number(req.headers.get("content-length") ?? 0) > CORPO_MAXIMO) throw new ErroDeRegra("dados_invalidos", GRANDE);
  const partes: Uint8Array[] = [];
  let bytes = 0;
  if (req.body) {
    const leitor = req.body.getReader();
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > CORPO_MAXIMO) {
        await leitor.cancel().catch(() => undefined);
        throw new ErroDeRegra("dados_invalidos", GRANDE);
      }
      partes.push(value);
    }
  }
  const texto = Buffer.concat(partes).toString("utf8");
  if (!texto) return {};
  try {
    return JSON.parse(texto);
  } catch {
    throw new ErroDeRegra("dados_invalidos", "Corpo da requisição inválido.");
  }
}

type Acao = (db: Banco, codigo: string, segredo: string | null, req: Request) => Promise<Response>;

/**
 * Embrulha cada rota: confere a origem do POST e o limite (por IP: uma rede de Wi-Fi tem várias
 * pessoas; por mesa; por celular) antes de qualquer regra.
 */
function rota(acao: Acao, limites: { ip: number; mesa: number; celular: number }) {
  return async (req: Request, { params }: { params: Promise<{ codigo: string }> }): Promise<Response> => {
    try {
      if (req.method !== "GET") conferirOrigem(req);
      const { codigo } = await params;
      const segredo = lerCookie(req);
      const db = obterBanco();
      const quem = ip(req);
      await limitarRequisicoes(db, [
        ...(quem ? [{ chave: chaveDoLimite("ip", quem), maximo: limites.ip }] : []),
        { chave: chaveDoLimite("mesa", codigo), maximo: limites.mesa },
        ...(segredo ? [{ chave: chaveDoLimite("cel", segredo), maximo: limites.celular }] : []),
      ]);
      return await acao(db, codigo, segredo, req);
    } catch (e) {
      return respostaDeErro(e);
    }
  };
}

// Leitura a cada 2 s por celular = 30/min; mesa cheia (30 celulares) = 900/min: o dobro de folga.
const LER = { ip: 1800, mesa: 1800, celular: 90 };
const MEXER = { ip: 300, mesa: 300, celular: 60 };

export const verMesa = rota(async (db, codigo, segredo) => json(await verMesaPublica(db, codigo, segredo)), LER);

export const entrar = rota(
  async (db, codigo, segredo, req) => {
    const r = await entrarNaMesa(db, codigo, await corpo(req), segredo);
    const seguro = process.env.NODE_ENV === "production" ? "; Secure" : "";
    return json({ numero: r.numero }, 200, { "set-cookie": `${COOKIE_MESA}=${r.segredo}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DURACAO_S}${seguro}` });
  },
  // Entrar cria uma linha no banco: bem menos vezes.
  { ip: 30, mesa: 30, celular: 10 },
);

export const lancar = rota(async (db, codigo, segredo, req) => json(await lancarPelaMesa(db, codigo, segredo, await corpo(req))), MEXER);
export const mudar = rota(async (db, codigo, segredo, req) => json(await mudarPelaMesa(db, codigo, segredo, await corpo(req))), MEXER);
export const tirar = rota(async (db, codigo, segredo, req) => json(await tirarPelaMesa(db, codigo, segredo, await corpo(req))), MEXER);
export const encerrei = rota(async (db, codigo, segredo) => json(await encerrarPelaMesa(db, codigo, segredo)), MEXER);
export const chamar = rota(async (db, codigo, segredo, req) => json(await chamarPelaMesa(db, codigo, segredo, await corpo(req))), { ip: 20, mesa: 20, celular: 10 });
