/**
 * Peças HTTP das rotas do totem: resposta JSON sem cache e fora da busca e corpo pequeno (as mesmas da loja pública,
 * packages/dominio/src/rede-publica.ts), erro sem detalhe interno, origem do POST, o IP de quem pede (só atrás do nosso
 * proxy) e o cookie do aparelho. Nenhuma regra aqui: as regras ficam no domínio.
 */
import { COOKIE_DA_TV, COOKIE_DO_TOTEM, ErroDeRegra, json, STATUS_DO_ERRO } from "@erp/dominio";
import { enderecoDoLimite } from "@erp/dominio/limite-por-minuto";

export { corpoJson, json } from "@erp/dominio";

export function respostaDeErro(e: unknown): Response {
  if (e instanceof ErroDeRegra) return json({ erro: e.codigo, mensagem: e.message }, STATUS_DO_ERRO[e.codigo]);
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

/** O valor do cookie `nome` (nulo: sem cookie). */
function cookie(req: Request, nome: string): string | null {
  for (const parte of (req.headers.get("cookie") ?? "").split(";")) {
    const [n, ...valor] = parte.trim().split("=");
    if (n === nome) return valor.join("=") || null;
  }
  return null;
}

/** O token do aparelho, do cookie `__Host-erp_totem` (nulo: sem cookie). */
export const tokenDoTotem = (req: Request): string | null => cookie(req, COOKIE_DO_TOTEM);

/** O token da TV de retirada, do cookie `__Host-erp_tv` (decisão 0076; nulo: sem cookie). Nunca o do totem. */
export const tokenDaTv = (req: Request): string | null => cookie(req, COOKIE_DA_TV);

/**
 * O cookie do aparelho (T1a): `__Host-` (só HTTPS, sem domínio, caminho "/"), HttpOnly (a página não lê), SameSite=Strict.
 * Vale um ano: o totem pareado vale até ser revogado (o servidor recusa o token revogado na hora).
 */
export const cookieDoTotem = (token: string) => `${COOKIE_DO_TOTEM}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${365 * 24 * 60 * 60}`;

/** O cookie da TV (decisão 0076): as mesmas regras do cookie do totem, com outro nome. Vale um ano; revogada, vale nada na hora. */
export const cookieDaTv = (token: string) => `${COOKIE_DA_TV}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${365 * 24 * 60 * 60}`;
