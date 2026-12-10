/**
 * Medição própria do site (E25.7, decisão 0056; migração 0073), no servidor. Cada anotação só soma 1 numa contagem na
 * memória (caminho + origem ou alvo); a cada minuto o site grava as SOMAS no banco pela função site_contar, com o papel
 * de gravação do site. Nada de IP, endereço de origem, aparelho ou identificador: nem na memória, nem no banco.
 *
 * Limites: no máximo MAXIMO_DE_CONTAGENS contagens diferentes por minuto (endereço inventado não enche a memória); o banco
 * ainda descarta caminho que não é página do site. Banco fora: as somas daquele minuto se perdem (é medição, não
 * registro de ninguém) e fica uma linha no registro.
 */
import { poolDeGravacaoDoSite } from "./orcamento";
import type { Anotacao } from "./medicao-comum";

export const MAXIMO_DE_CONTAGENS = 2000;
/** A cada quanto o site grava as somas (padrão 60 s; os testes de tela usam 2 s). */
const aCadaMs = () => Math.max(1, Number(process.env.MEDICAO_A_CADA_SEGUNDOS ?? 60) || 60) * 1000;

type Contagem = { tipo: "visita" | "clique"; caminho: string; origem: string; alvo: string; n: number };
const g = globalThis as unknown as { __medicao?: { contagens: Map<string, Contagem>; relogio: ReturnType<typeof setInterval> | null; erroEm: number } };
const estado = (g.__medicao ??= { contagens: new Map(), relogio: null, erroEm: 0 });

function registrar(mensagem: string, erro: unknown) {
  if (Date.now() - estado.erroEm < 60_000) return;
  estado.erroEm = Date.now();
  console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem, erro: erro instanceof Error ? erro.message : String(erro) }));
}

/** Soma 1 na contagem (e liga o relógio que grava a cada minuto). Devolve false se a memória do minuto encheu. */
export function anotar(a: Anotacao): boolean {
  const origem = a.tipo === "visita" ? a.origem : "";
  const alvo = a.tipo === "clique" ? a.alvo : "";
  const chave = `${a.tipo}|${a.caminho}|${origem}|${alvo}`;
  const atual = estado.contagens.get(chave);
  if (atual) atual.n++;
  else {
    if (estado.contagens.size >= MAXIMO_DE_CONTAGENS) return false;
    estado.contagens.set(chave, { tipo: a.tipo, caminho: a.caminho, origem, alvo, n: 1 });
  }
  if (!estado.relogio) {
    estado.relogio = setInterval(() => void descarregar(), aCadaMs());
    estado.relogio.unref?.();
  }
  return true;
}

/** Grava as somas do minuto (em lotes de 500). Devolve quantas contagens o banco aceitou. */
export async function descarregar(): Promise<number> {
  if (!estado.contagens.size) return 0;
  const lote = [...estado.contagens.values()];
  estado.contagens = new Map();
  const p = poolDeGravacaoDoSite();
  if (!p) return 0;
  let aceitas = 0;
  try {
    const c = await p.connect();
    try {
      if (process.env.NODE_ENV === "production") {
        const quem = (await c.query<{ u: string }>("SELECT current_user AS u")).rows[0]?.u;
        if (quem !== "erp_site_orcamento") throw new Error("a medição só grava com o papel erp_site_orcamento");
      }
      for (let i = 0; i < lote.length; i += 500) {
        const r = await c.query<{ n: number }>("SELECT site_contar($1::jsonb) AS n", [JSON.stringify(lote.slice(i, i + 500))]);
        aceitas += r.rows[0]?.n ?? 0;
      }
    } finally {
      c.release();
    }
  } catch (e) {
    registrar("medição do site não gravou as somas do minuto", e);
  }
  return aceitas;
}

/** Só para teste: quantas contagens estão na memória. */
export const contagensNaMemoria = () => estado.contagens.size;
