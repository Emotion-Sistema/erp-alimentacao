/**
 * Peças HTTP das rotas do totem (as mesmas da loja pública, apps/loja/src/servidor/http.ts): resposta JSON sem cache e fora
 * da busca, erro sem detalhe interno, origem do POST, corpo pequeno, o IP de quem pede (só atrás do nosso proxy) e o cookie
 * do aparelho. Nenhuma regra aqui: as regras ficam no domínio.
 */
import { COOKIE_DO_TOTEM, ErroDeRegra } from "@erp/dominio";
import { enderecoDoLimite } from "@erp/dominio/limite-por-minuto";

const STATUS: Record<ErroDeRegra["codigo"], number> = {
  nao_autenticado: 401,
  sem_permissao: 403,
  dados_invalidos: 400,
  conflito: 409,
  nao_encontrado: 404,
  bloqueado: 429,
  segundo_fator: 401,
  confirmar_codigo: 401,
  trocar_senha: 409,
};

export function json(dados: unknown, status = 200, cabecalhos: HeadersInit = {}): Response {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", ...cabecalhos },
  });
}

export function respostaDeErro(e: unknown): Response {
  if (e instanceof ErroDeRegra) return json({ erro: e.codigo, mensagem: e.message }, STATUS[e.codigo]);
  console.error(JSON.stringify({ nivel: "erro", mensagem: (e as Error)?.message, pilha: (e as Error)?.stack }));
  return json({ erro: "interno", mensagem: "Algo deu errado. Chame o atendente, por favor." }, 500);
}

/**
 * O IP de quem pediu: só atrás do nosso proxy (que sobrescreve o cabeçalho) ele é confiável. IPv6 conta pela faixa /64, como
 * na loja: uma pessoa recebe a faixa inteira e, trocando de endereço, esgotaria sozinha as tentativas de pareamento de todos.
 */
export function ipDe(req: Request): string | null {
  if (process.env.CONFIAR_PROXY !== "1") return null;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  return ip ? enderecoDoLimite(ip) : null;
}

/** POST de outra origem é recusado; sem o cabeçalho Origin também (todo navegador atual manda num POST da página). */
export function conferirOrigem(req: Request) {
  const origem = req.headers.get("origin");
  if (!origem) throw new ErroDeRegra("sem_permissao", "Requisição sem origem recusada.");
  const host = URL.canParse(origem) ? new URL(origem).host : null;
  const pedido = req.headers.get("host") || new URL(req.url).host;
  if (!host || host.toLowerCase() !== pedido.toLowerCase()) throw new ErroDeRegra("sem_permissao", "Requisição de outra origem recusada.");
}

/** Lê o corpo JSON com teto de bytes (recusa antes de ler, pelo cabeçalho, e corta ao ler). */
export async function corpoJson(req: Request, maximo: number): Promise<unknown> {
  const GRANDE = "Pedido grande demais.";
  if (Number(req.headers.get("content-length") ?? 0) > maximo) throw new ErroDeRegra("dados_invalidos", GRANDE);
  const partes: Uint8Array[] = [];
  let bytes = 0;
  if (req.body) {
    const leitor = req.body.getReader();
    for (;;) {
      const { done, value } = await leitor.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maximo) {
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

/** O token do aparelho, do cookie `__Host-erp_totem` (nulo: sem cookie). */
export function tokenDoTotem(req: Request): string | null {
  for (const parte of (req.headers.get("cookie") ?? "").split(";")) {
    const [nome, ...valor] = parte.trim().split("=");
    if (nome === COOKIE_DO_TOTEM) return valor.join("=") || null;
  }
  return null;
}

/**
 * O cookie do aparelho (T1a): `__Host-` (só HTTPS, sem domínio, caminho "/"), HttpOnly (a página não lê), SameSite=Strict.
 * Vale um ano: o totem pareado vale até ser revogado (o servidor recusa o token revogado na hora).
 */
export const cookieDoTotem = (token: string) => `${COOKIE_DO_TOTEM}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${365 * 24 * 60 * 60}`;
