/**
 * Medição própria do site (E25.7, decisão 0056; migração 0073), no servidor. Cada anotação só soma 1 numa contagem na
 * memória (caminho + origem ou alvo); a cada minuto o site grava as SOMAS no banco pela função site_contar, com o papel
 * de gravação do site. Nada de IP, endereço de origem, aparelho ou identificador: nem na memória, nem no banco.
 *
 * Limites: só entra na memória caminho que é página do site agora (caminhosMedidos: as fixas, as livres no ar, as
 * categorias e os produtos da vitrine), então endereço inventado nem ocupa as MAXIMO_DE_CONTAGENS vagas do minuto; o
 * banco confere de novo. Cada contagem leva o DIA em que a visita aconteceu (fuso da loja): a soma gravada logo depois
 * da meia-noite cai no dia certo. Banco fora: as somas daquele minuto se perdem (é medição, não registro de ninguém) e
 * fica uma linha no registro.
 */
import type { ConteudoLido } from "./conteudo-do-site";
import { PAGINAS_FIXAS_MEDIDAS, type Anotacao } from "./medicao-comum";
import { poolDeGravacaoDoSite } from "./orcamento";
import type { Vitrine } from "./vitrine";

export const MAXIMO_DE_CONTAGENS = 2000;
/** A cada quanto o site grava as somas (padrão 60 s; os testes de tela usam 2 s). */
const aCadaMs = () => Math.max(1, Number(process.env.MEDICAO_A_CADA_SEGUNDOS ?? 60) || 60) * 1000;

type Contagem = { tipo: "visita" | "clique"; caminho: string; origem: string; alvo: string; n: number; dia: string };
const g = globalThis as unknown as {
  __medicao?: { contagens: Map<string, Contagem>; relogio: ReturnType<typeof setInterval> | null; erroEm: number; paginas: { de: string; caminhos: Set<string> } | null };
};
const estado = (g.__medicao ??= { contagens: new Map(), relogio: null, erroEm: 0, paginas: null });

/**
 * As páginas que o site tem agora (o mesmo que o banco aceita): as fixas, as livres no ar (do painel) e as categorias e
 * os produtos da vitrine. Refeito só quando uma das duas leituras muda.
 */
export function caminhosMedidos(lido: ConteudoLido | null, vitrine: Vitrine | null): Set<string> {
  const de = `${lido?.lidaEm ?? 0}-${vitrine?.lidaEm ?? 0}`;
  if (estado.paginas?.de === de) return estado.paginas.caminhos;
  const caminhos = new Set<string>(PAGINAS_FIXAS_MEDIDAS);
  for (const p of lido?.paginas.values() ?? []) if (p.endereco) caminhos.add(p.endereco);
  for (const c of vitrine?.categorias ?? []) caminhos.add(`/cardapio/${c.slug}`);
  for (const p of vitrine?.produtos ?? []) caminhos.add(`/cardapio/${p.categoria}/${p.slug}`);
  estado.paginas = { de, caminhos };
  return caminhos;
}

function registrar(mensagem: string, erro: unknown) {
  if (Date.now() - estado.erroEm < 60_000) return;
  estado.erroEm = Date.now();
  console.error(JSON.stringify({ processo: "site", nivel: "erro", mensagem, erro: erro instanceof Error ? erro.message : String(erro) }));
}

/**
 * Soma 1 na contagem do dia (`dia`: "AAAA-MM-DD", o de agora no fuso da loja) e liga o relógio que grava a cada minuto.
 * Devolve false se a memória do minuto encheu.
 */
export function anotar(a: Anotacao, dia: string): boolean {
  const origem = a.tipo === "visita" ? a.origem : "";
  const alvo = a.tipo === "clique" ? a.alvo : "";
  const chave = `${dia}|${a.tipo}|${a.caminho}|${origem}|${alvo}`;
  const atual = estado.contagens.get(chave);
  if (atual) atual.n++;
  else {
    if (estado.contagens.size >= MAXIMO_DE_CONTAGENS) return false;
    estado.contagens.set(chave, { tipo: a.tipo, caminho: a.caminho, origem, alvo, n: 1, dia });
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
