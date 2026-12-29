/**
 * Peças HTTP das rotas públicas da loja (mesa pelo QR, RC-20; loja online, E26): resposta JSON sem cache e fora da
 * busca, erro sem detalhe interno, origem do POST, corpo pequeno e o IP de quem pede (só atrás do nosso proxy).
 * Nenhuma regra aqui: as regras ficam no domínio.
 */
import { ErroDeRegra, json, STATUS_DO_ERRO } from "@erp/dominio";
import { enderecoDoLimite } from "@erp/dominio/limite-por-minuto";

export { corpoJson, json } from "@erp/dominio";
export { blocoV6, enderecoDoLimite } from "@erp/dominio/limite-por-minuto";

/**
 * O que a tela pode receber além da mensagem: só um `motivo` desta lista (o próximo passo que a tela dá sozinha, sem
 * depender do texto). Os outros dados do erro (`dados`) nunca saem da loja pública.
 */
const MOTIVOS_PUBLICOS = new Set(["carrinho_encerrado"]);

export function respostaDeErro(e: unknown, mensagemInterna = "Algo deu errado. Tente de novo ou chame o atendente."): Response {
  if (e instanceof ErroDeRegra) {
    const motivo = typeof e.dados?.motivo === "string" && MOTIVOS_PUBLICOS.has(e.dados.motivo) ? e.dados.motivo : null;
    return json({ erro: e.codigo, mensagem: e.message, ...(motivo ? { motivo } : {}) }, STATUS_DO_ERRO[e.codigo]);
  }
  console.error(JSON.stringify({ nivel: "erro", mensagem: (e as Error)?.message, pilha: (e as Error)?.stack }));
  return json({ erro: "interno", mensagem: mensagemInterna }, 500);
}

/**
 * O endereço de quem pediu, para o limite de requisições. Só atrás do nosso proxy (que sobrescreve o cabeçalho) o IP
 * do cliente é confiável. IPv6 conta pela faixa /64: uma pessoa recebe a faixa inteira e trocaria de endereço a cada
 * pedido (a mesma conta do site, apps/site/app/_partes/limite.ts).
 */
export function ipDe(req: Request): string | null {
  if (process.env.CONFIAR_PROXY !== "1") return null;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  return ip ? enderecoDoLimite(ip) : null;
}

/**
 * O endereço de quem pediu com o IPv6 pela faixa /56 (Portão 3, parte A, B5): o teto por IP do envio do código. Uma casa
 * costuma receber a faixa /56 inteira (256 faixas /64); contar por /64 deixaria uma pessoa só passar 256 vezes do teto.
 */
export function ipLargoDe(req: Request): string | null {
  if (process.env.CONFIAR_PROXY !== "1") return null;
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
  return ip ? enderecoDoLimite(ip, 56) : null;
}

/**
 * POST de outra origem (outro site tentando usar o navegador do cliente) é recusado. `exigir`: sem o cabeçalho Origin
 * também é recusado; todas as rotas da loja passam `exigir` (G4, item 18: antes a mesa e o "revisar" aceitavam o POST sem
 * Origin). Todo navegador atual manda o Origin num POST feito pela página, e também o service worker da loja (o "Não quero
 * mais ofertas" da notificação). A loja não recebe webhook de provedor: o aviso do Pix chega à gestão.
 *
 * `Sec-Fetch-Site` (o navegador põe sozinho; a página não consegue mudar): qualquer valor diferente de "same-origin"
 * (outro site, outro subdomínio, "none") é recusado, com ou sem Origin. Sem Origin mas com "same-origin", o navegador disse
 * que é da própria loja: passa. Sem os dois, não é navegador atual: com `exigir`, recusado.
 */
export function conferirOrigem(req: Request, { exigir = false }: { exigir?: boolean } = {}) {
  const site = req.headers.get("sec-fetch-site");
  if (site !== null && site.trim().toLowerCase() !== "same-origin") throw new ErroDeRegra("sem_permissao", "Requisição de outra origem recusada.");
  const origem = req.headers.get("origin");
  if (!origem) {
    if (exigir && site === null) throw new ErroDeRegra("sem_permissao", "Requisição sem origem recusada.");
    return;
  }
  const host = URL.canParse(origem) ? new URL(origem).host : null;
  const pedido = req.headers.get("host") || new URL(req.url).host;
  if (!host || host.toLowerCase() !== pedido.toLowerCase()) throw new ErroDeRegra("sem_permissao", "Requisição de outra origem recusada.");
}

/** O valor do primeiro cookie com este nome exato (o valor pode ter "="); sem ele ou vazio, nulo. */
export function lerCookie(req: Request, cookie: string): string | null {
  for (const parte of (req.headers.get("cookie") ?? "").split(";")) {
    const [nome, ...valor] = parte.trim().split("=");
    if (nome === cookie) return valor.join("=") || null;
  }
  return null;
}
