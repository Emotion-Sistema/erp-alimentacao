/**
 * O cliente HTTP do teste de carga (só o `fetch` do Node, sem ferramenta de fora) e as medidas de cada rota: tempo de
 * resposta (p50, p95, p99), situações HTTP, erros de rede e o que era esperado (429 no limite, 409 na falta de estoque).
 */

export type Medida = { tempos: number[]; situacoes: Map<number, number>; inesperados: Map<number, number>; amostrasDeErro: string[]; amostrasEsperadas: string[] };

export class Medidas {
  readonly rotas = new Map<string, Medida>();
  inicio = Date.now();
  fim = 0;

  anotar(rota: string, ms: number, status: number, esperado: boolean, detalhe?: string) {
    let m = this.rotas.get(rota);
    if (!m) this.rotas.set(rota, (m = { tempos: [], situacoes: new Map(), inesperados: new Map(), amostrasDeErro: [], amostrasEsperadas: [] }));
    m.tempos.push(ms);
    m.situacoes.set(status, (m.situacoes.get(status) ?? 0) + 1);
    if (!esperado) {
      m.inesperados.set(status, (m.inesperados.get(status) ?? 0) + 1);
      if (detalhe && m.amostrasDeErro.length < 3) m.amostrasDeErro.push(`${status}: ${detalhe.slice(0, 200)}`);
    } else if (status !== 200 && detalhe && m.amostrasEsperadas.length < 3 && !m.amostrasEsperadas.some((x) => x.startsWith(`${status}: ${detalhe.slice(0, 60)}`))) {
      // O 409 da falta de estoque, o 429 do limite: guarda o motivo (até 3 diferentes) para o relatório.
      m.amostrasEsperadas.push(`${status}: ${detalhe.slice(0, 200)}`);
    }
  }

  resumo(): ResumoDaRota[] {
    return [...this.rotas.entries()]
      .map(([rota, m]) => {
        const t = [...m.tempos].sort((a, b) => a - b);
        const total = t.length;
        const inesperados = [...m.inesperados.values()].reduce((a, b) => a + b, 0);
        return {
          rota,
          total,
          p50: pct(t, 50),
          p95: pct(t, 95),
          p99: pct(t, 99),
          max: t[t.length - 1] ?? 0,
          situacoes: Object.fromEntries([...m.situacoes.entries()].sort((a, b) => a[0] - b[0])),
          inesperados,
          taxaDeErro: total ? inesperados / total : 0,
          amostrasDeErro: m.amostrasDeErro,
          amostrasEsperadas: m.amostrasEsperadas,
        };
      })
      .sort((a, b) => a.rota.localeCompare(b.rota));
  }
}

export type ResumoDaRota = {
  rota: string;
  total: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
  situacoes: Record<string, number>;
  inesperados: number;
  taxaDeErro: number;
  amostrasDeErro: string[];
  amostrasEsperadas: string[];
};

function pct(ordenados: number[], p: number): number {
  if (!ordenados.length) return 0;
  const i = Math.min(ordenados.length - 1, Math.ceil((p / 100) * ordenados.length) - 1);
  return Math.round(ordenados[Math.max(0, i)]!);
}

/** Um aparelho: os cookies dele, o IP fictício (X-Forwarded-For, só vale com CONFIAR_PROXY=1) e a origem dos POST. */
export class Aparelho {
  private readonly cookies = new Map<string, string>();
  constructor(
    readonly base: string,
    readonly ip: string,
    readonly medidas: Medidas,
    readonly nome = "",
  ) {}

  cookie(nome: string, valor: string) {
    this.cookies.set(nome, valor);
  }
  temCookie(nome: string) {
    return this.cookies.has(nome);
  }

  /**
   * Uma requisição. `rota` é o rótulo das medidas (ex.: "gestao POST /api/pedidos/itens"). `esperados`: as situações que
   * não contam como erro (padrão: 200). Erro de rede conta como situação 0.
   */
  async pedir<T = unknown>(
    rota: string,
    caminho: string,
    opcoes: { metodo?: string; corpo?: unknown; esperados?: number[]; formulario?: FormData; texto?: boolean; cabecalhos?: Record<string, string> } = {},
  ): Promise<{ status: number; dados: T | null; texto: string }> {
    const metodo = opcoes.metodo ?? (opcoes.corpo !== undefined || opcoes.formulario ? "POST" : "GET");
    const h: Record<string, string> = { "x-forwarded-for": this.ip, "user-agent": `carga-portao3 ${this.nome}`.trim(), ...(opcoes.cabecalhos ?? {}) };
    if (this.cookies.size) h.cookie = [...this.cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
    if (metodo !== "GET") h.origin = this.base;
    let body: BodyInit | undefined;
    if (opcoes.formulario) body = opcoes.formulario;
    else if (opcoes.corpo !== undefined) {
      h["content-type"] = "application/json";
      body = typeof opcoes.corpo === "string" ? opcoes.corpo : JSON.stringify(opcoes.corpo);
    }
    const esperados = opcoes.esperados ?? [200];
    const t0 = performance.now();
    try {
      const r = await fetch(this.base + caminho, { method: metodo, headers: h, body, redirect: "manual", signal: AbortSignal.timeout(30_000) });
      const texto = await r.text();
      const ms = performance.now() - t0;
      for (const c of r.headers.getSetCookie()) {
        const [par] = c.split(";");
        const i = par!.indexOf("=");
        if (i > 0) {
          const nome = par!.slice(0, i).trim();
          const valor = par!.slice(i + 1).trim();
          if (valor) this.cookies.set(nome, valor);
          else this.cookies.delete(nome);
        }
      }
      this.medidas.anotar(rota, ms, r.status, esperados.includes(r.status), texto);
      let dados: T | null = null;
      if (!opcoes.texto && (r.headers.get("content-type") ?? "").includes("json")) {
        try {
          dados = JSON.parse(texto) as T;
        } catch {
          dados = null;
        }
      }
      return { status: r.status, dados, texto };
    } catch (e) {
      const ms = performance.now() - t0;
      this.medidas.anotar(rota, ms, 0, false, (e as Error).message);
      return { status: 0, dados: null, texto: "" };
    }
  }
}

/** IPs fictícios das faixas de documentação (RFC 5737) e de testes (RFC 2544): nunca de alguém. */
let ipSeq = 0;
export function ipFicticio(): string {
  const n = ipSeq++;
  const faixas = ["198.51.100", "203.0.113", "192.0.2"];
  if (n < 750) return `${faixas[Math.floor(n / 250)]}.${(n % 250) + 1}`;
  const m = n - 750;
  return `198.18.${Math.floor(m / 250) % 256}.${(m % 250) + 1}`;
}

export const esperar = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));
export const sorteio = (min: number, max: number) => min + Math.random() * (max - min);
export const umDe = <T>(lista: readonly T[]): T => lista[Math.floor(Math.random() * lista.length)]!;

/** Repete `fn` a cada `ms` (com um pouco de variação) até `ate` (Date.now()). Erros não param o laço. */
export async function emLaco(ate: () => number, ms: number, fn: () => Promise<unknown>, parar: () => boolean = () => false): Promise<void> {
  await esperar(sorteio(0, ms));
  while (Date.now() < ate() && !parar()) {
    const t0 = Date.now();
    try {
      await fn();
    } catch (e) {
      console.error(`laço: ${(e as Error).message}`);
    }
    await esperar(Math.max(0, ms * sorteio(0.85, 1.15) - (Date.now() - t0)));
  }
}

/** Chegadas num ritmo (por minuto), espalhadas como chegadas de gente (exponencial). */
export async function chegadas(porMinuto: number, ate: () => number, fn: (n: number) => Promise<unknown>): Promise<void> {
  const emAndamento: Promise<unknown>[] = [];
  let n = 0;
  while (Date.now() < ate()) {
    const k = n++;
    emAndamento.push(
      fn(k).catch((e) => {
        console.error(`chegada ${k}: ${(e as Error).message}`);
      }),
    );
    const media = 60_000 / porMinuto;
    await esperar(Math.min(media * 3, -Math.log(1 - Math.random()) * media));
  }
  await Promise.all(emAndamento);
}

export const chave = (prefixo: string) => `${prefixo}-${crypto.randomUUID()}`;
