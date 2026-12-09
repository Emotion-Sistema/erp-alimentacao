/**
 * O site de uma visita (E25.4): os Dados da casa e as páginas do painel, com as marcas ({nome}, {lugares}...) já
 * trocadas, e o endereço de cada foto. Montado a cada visita a partir da leitura guardada na memória
 * (conteudo-do-site.ts); na prévia, a página do link entra no lugar da publicada.
 */
import { FOTOS_DA_CASA, GERAL_INICIAL } from "@erp/dominio/site-cms-inicial";
import { MODELOS, trocarMarcas, type ConteudoDe, type FotoUsada, type Modelo } from "@erp/dominio/site-cms";
import { GUARDA_DOS_DADOS_DO_ORCAMENTO, LUGARES_NO_SALAO, PRAZOS_DE_ANTECEDENCIA } from "../conteudo";
import { lerConteudoDoSite, lerPrevia, type ConteudoLido, type FotoLida, type PaginaLida } from "./conteudo-do-site";

export type FotoNaPagina = { src: string; alt: string; largura: number; altura: number; posicao?: string };

export type Site = {
  geral: ConteudoDe<"geral">;
  /** A página do painel já com as marcas trocadas; nula se não está no ar (ou o banco nunca respondeu). */
  pagina<M extends Modelo>(chave: string, modelo: M): ConteudoDe<M> | null;
  /** O endereço e o tamanho da foto escolhida. */
  foto(f: FotoUsada): FotoNaPagina;
  /** Troca as marcas de um texto que ainda está no código (conteudo.ts). */
  marcas(texto: string): string;
  links: { whatsapp: string; mapa: string; instagram: string; email: string };
  /** As páginas livres no ar (para o mapa do site). */
  livres: { endereco: string; titulo: string }[];
  /** Prévia: o link e a chave da página do rascunho. */
  previa: { token: string; chave: string; modelo: Modelo; endereco: string | null } | null;
  /** O banco já respondeu alguma vez (falso: aviso de fora do ar nas páginas). */
  lido: boolean;
};

const DA_CASA = new Map<string, string>(FOTOS_DA_CASA.map((f) => [f.codigo, f.arquivo]));

/** Troca as marcas em todos os textos de um conteúdo (menos nos códigos das fotos). */
function trocarEmTudo<T>(v: T, valores: Record<string, string | number>): T {
  if (typeof v === "string") return trocarMarcas(v, valores) as T;
  if (Array.isArray(v)) return v.map((x) => trocarEmTudo(x, valores)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "codigo" ? x : trocarEmTudo(x, valores)])) as T;
  return v;
}

function montar(lido: ConteudoLido | null, previa: { token: string; pagina: PaginaLida; fotos: Map<string, FotoLida> } | null): Site {
  const paginas = new Map(lido?.paginas ?? []);
  if (previa) paginas.set(previa.pagina.chave, previa.pagina);
  const geralCru = (paginas.get("geral")?.modelo === "geral" ? paginas.get("geral")!.conteudo : GERAL_INICIAL) as ConteudoDe<"geral">;
  const valores: Record<string, string | number> = {
    nome: geralCru.nome,
    cidade: geralCru.endereco.cidade,
    bairro: geralCru.endereco.bairro,
    rua: geralCru.endereco.rua,
    estado: geralCru.endereco.estado,
    ano: geralCru.ano,
    lugares: LUGARES_NO_SALAO,
    prazo_coffee_break: PRAZOS_DE_ANTECEDENCIA.coffee_break,
    prazo_almoco: PRAZOS_DE_ANTECEDENCIA.almoco,
    prazo_noite: PRAZOS_DE_ANTECEDENCIA.noite,
    guarda_dos_dados: GUARDA_DOS_DADOS_DO_ORCAMENTO,
  };
  const geral = trocarEmTudo(geralCru, valores);
  const e = geral.endereco;
  const fotos = new Map(lido?.fotos ?? []);
  return {
    geral,
    pagina<M extends Modelo>(chave: string, modelo: M): ConteudoDe<M> | null {
      const p = paginas.get(chave);
      if (!p || p.modelo !== modelo || !(modelo in MODELOS)) return null;
      return trocarEmTudo(p.conteudo, valores) as ConteudoDe<M>;
    },
    foto(f: FotoUsada): FotoNaPagina {
      const daPrevia = previa?.fotos.get(f.codigo);
      const info = daPrevia ?? fotos.get(f.codigo);
      const arquivo = info?.arquivo ?? DA_CASA.get(f.codigo) ?? null;
      const largura = info?.largura ?? 640;
      const altura = info?.altura ?? 800;
      const src = arquivo
        ? `/fotos/${arquivo}.webp`
        : daPrevia
          ? `/previa/${previa!.token}/foto/${f.codigo}`
          : // O código é o resumo do arquivo: o endereço nunca muda de foto (o navegador guarda para sempre).
            `/site-foto/${f.codigo}`;
      // Foto em pé, bem comprida: mostra o alto quando é recortada (era o posicao="top" das páginas).
      return { src, alt: f.alt, largura, altura, ...(altura > largura * 1.4 ? { posicao: "top" } : {}) };
    },
    marcas: (texto) => trocarMarcas(texto, valores),
    links: {
      whatsapp: `https://wa.me/${geral.whatsapp.numero}`,
      mapa: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${geral.nome}, ${e.rua}, ${e.bairro}, ${e.cidade} - ${e.estado}, ${e.cep}`)}`,
      instagram: `https://www.instagram.com/${geral.instagram}/`,
      email: geral.email,
    },
    livres: [...(lido?.paginas.values() ?? [])]
      .filter((p) => p.modelo === "livre" && p.endereco)
      .map((p) => ({ endereco: p.endereco!, titulo: trocarMarcas((p.conteudo as ConteudoDe<"livre">).titulo, valores) })),
    previa: previa ? { token: previa.token, chave: previa.pagina.chave, modelo: previa.pagina.modelo, endereco: previa.pagina.endereco } : null,
    lido: !!lido,
  };
}

/** O site desta visita (o que está no ar). */
export async function siteDaVisita(): Promise<Site> {
  return montar(await lerConteudoDoSite(), null);
}

/** O site da prévia: o rascunho do link no lugar da página publicada. Nulo: link errado ou vencido. */
export async function siteDaPrevia(token: string): Promise<Site | null> {
  const p = await lerPrevia(token);
  if (!p) return null;
  return montar(await lerConteudoDoSite(), { token, ...p });
}

/** "Av. Rui Barbosa, 1426, Santa Terezinha, Juiz de Fora (MG), CEP 36046-000" */
export function enderecoEmUmaLinha(s: Site): string {
  const e = s.geral.endereco;
  return `${e.rua}, ${e.bairro}, ${e.cidade} (${e.estado}), CEP ${e.cep}`;
}
