/**
 * Peças HTTP das rotas públicas da loja (mesa pelo QR, RC-20; loja online, E26): resposta JSON sem cache e fora da
 * busca, erro sem detalhe interno, origem do POST, corpo pequeno e o IP de quem pede (só atrás do nosso proxy).
 * Nenhuma regra aqui: as regras ficam no domínio.
 */
import { ErroDeRegra } from "@erp/dominio";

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

/**
 * O que a tela pode receber além da mensagem: só um `motivo` desta lista (o próximo passo que a tela dá sozinha, sem
 * depender do texto). Os outros dados do erro (`dados`) nunca saem da loja pública.
 */
const MOTIVOS_PUBLICOS = new Set(["carrinho_encerrado"]);

export function respostaDeErro(e: unknown, mensagemInterna = "Algo deu errado. Tente de novo ou chame o atendente."): Response {
  if (e instanceof ErroDeRegra) {
    const motivo = typeof e.dados?.motivo === "string" && MOTIVOS_PUBLICOS.has(e.dados.motivo) ? e.dados.motivo : null;
    return json({ erro: e.codigo, mensagem: e.message, ...(motivo ? { motivo } : {}) }, STATUS[e.codigo]);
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

/** IPv4 como veio; IPv4 escrito como IPv6 ("::ffff:203.0.113.9") conta como o IPv4; IPv6 pela faixa /64 (ou /56). */
export function enderecoDoLimite(ip: string, faixa: 64 | 56 = 64): string {
  const mapeado = /^(?:0{0,4}:){0,5}:?ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip.trim());
  if (mapeado) return mapeado[1]!;
  return ip.includes(":") ? blocoV6(ip, faixa) : ip;
}

/** Os 4 primeiros grupos (/64) de um IPv6, já expandindo o "::"; com 56, o 4º grupo fica só com os 2 primeiros dígitos. */
export function blocoV6(ip: string, faixa: 64 | 56 = 64): string {
  const [esq = "", dir] = ip.toLowerCase().split("::");
  const a = esq ? esq.split(":") : [];
  const b = dir !== undefined && dir !== "" ? dir.split(":") : [];
  const meio = dir !== undefined ? Array(Math.max(0, 8 - a.length - b.length)).fill("0") : [];
  const g = [...a, ...meio, ...b].slice(0, 4);
  if (faixa === 56) g[3] = `${(g[3] ?? "0").padStart(4, "0").slice(0, 2)}00`;
  return g.map((x) => x.replace(/^0+(?=.)/, "")).join(":") + `::/${faixa}`;
}

/**
 * POST de outra origem (outro site tentando usar o navegador do cliente) é recusado. `exigir`: sem o cabeçalho Origin
 * também é recusado (o "pagar" da loja online, que na E27 cria pedido e cobrança; todo navegador atual manda o Origin
 * num POST feito pela página).
 */
export function conferirOrigem(req: Request, { exigir = false }: { exigir?: boolean } = {}) {
  const origem = req.headers.get("origin");
  if (!origem) {
    if (exigir) throw new ErroDeRegra("sem_permissao", "Requisição sem origem recusada.");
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

/** Lê o corpo JSON com teto de bytes: recusa antes de ler (cabeçalho) e corta ao ler (quem mente ou manda em pedaços). */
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
