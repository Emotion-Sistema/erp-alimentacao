/**
 * O site de uma visita (E25.4): os Dados da casa e as páginas do painel, com as marcas ({nome}, {lugares}...) já
 * trocadas, e o endereço de cada foto. Montado a cada visita a partir da leitura guardada na memória
 * (conteudo-do-site.ts); na prévia, a página do link entra no lugar da publicada.
 */
import { CARDAPIO_INICIAL, CONTEUDO_INICIAL, FOTOS_DA_CASA, GERAL_INICIAL } from "@erp/dominio/site-cms-inicial";
import { MODELOS, trocarMarcas, type ConteudoDe, type FotoUsada, type Modelo } from "@erp/dominio/site-cms";
import { GUARDA_DOS_DADOS_DO_ORCAMENTO, LUGARES_NO_SALAO, PRAZOS_DE_ANTECEDENCIA } from "../conteudo";
import { horaLocal } from "./agora";
import { FUSO_PADRAO, lerConteudoDoSite, lerPrevia, type ConteudoLido, type FotoLida, type PaginaLida } from "./conteudo-do-site";
import type { ProdutosDoPainel } from "./vitrine";

export type AvisoNoAr = { texto: string; link: string; textoDoLink: string };
export type EventoDaAgenda = ConteudoDe<"agenda">["eventos"][number];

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
  /** Prévia: o link e a chave da página do rascunho; no Cardápio no site, os destaques e escondidos do rascunho. */
  previa: { token: string; chave: string; modelo: Modelo; endereco: string | null; painel: ProdutosDoPainel | null } | null;
  /** Fuso da unidade (o mesmo do almoço e do horário): avisos e agenda valem nele. */
  fuso: string;
  /** A equipe com autorização de imagem valendo (E25.6): nome de exibição, função e foto; nada do cadastro. */
  equipe: { nome: string; funcao: string; foto: FotoNaPagina }[];
  /** O banco já respondeu alguma vez (falso: aviso de fora do ar nas páginas). */
  lido: boolean;
  /** A seção da página (ou, sem seção, alguma parte dela) ainda tem o selo de provisório: mostra "Texto provisório.". */
  provisoria(chave: string, ...secoes: string[]): boolean;
  /** Os textos do Cardápio no site (painel); sem leitura, os da versão 1. */
  cardapio(): ConteudoDe<"cardapio">;
  /** Os avisos que estão no ar agora (entre "entra" e "sai", no fuso da casa), para a página `atual`. */
  avisosAgora(atual: string | undefined, agora?: Date): AvisoNoAr[];
  /** Os eventos da agenda de hoje em diante (até `dias` à frente, se dado), por dia e hora. */
  agenda(agora?: Date, dias?: number): EventoDaAgenda[];
};

/** Soma dias a uma data "AAAA-MM-DD" (só o calendário). */
function somarDias(data: string, n: number): string {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const PROVISORIOS_INICIAIS = new Map<string, string[]>(CONTEUDO_INICIAL.map((p) => [p.chave, [...p.provisorios]]));
const DA_CASA = new Map<string, string>(FOTOS_DA_CASA.map((f) => [f.codigo, f.arquivo]));

/** Troca as marcas em todos os textos de um conteúdo (menos nos códigos das fotos). */
function trocarEmTudo<T>(v: T, valores: Record<string, string | number>): T {
  if (typeof v === "string") return trocarMarcas(v, valores) as T;
  if (Array.isArray(v)) return v.map((x) => trocarEmTudo(x, valores)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "codigo" ? x : trocarEmTudo(x, valores)])) as T;
  return v;
}

function montar(lido: ConteudoLido | null, previa: { token: string; pagina: PaginaLida; fotos: Map<string, FotoLida>; painel: ProdutosDoPainel | null } | null): Site {
  const fuso = lido?.fuso ?? FUSO_PADRAO;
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
    provisoria(chave, ...secoes) {
      const p = paginas.get(chave);
      // Sem leitura do banco: o texto que aparece é o da versão 1, que é provisório onde ela diz.
      const lista = p?.provisorios ?? PROVISORIOS_INICIAIS.get(chave) ?? [];
      return secoes.length ? secoes.some((x) => lista.includes(x)) : lista.length > 0;
    },
    cardapio() {
      return this.pagina("cardapio", "cardapio") ?? trocarEmTudo(CARDAPIO_INICIAL, valores);
    },
    avisosAgora(atual, agora = new Date()) {
      const h = horaLocal(agora, fuso);
      const minuto = `${h.data}T${String(Math.floor(h.minutos / 60)).padStart(2, "0")}:${String(h.minutos % 60).padStart(2, "0")}`;
      // Na prévia dos avisos aparecem todos, fora de data também: é para ver como fica antes de entrar no ar.
      const naPrevia = previa?.pagina.modelo === "avisos";
      return (this.pagina("avisos", "avisos")?.avisos ?? [])
        .filter((a) => naPrevia || (a.entra <= minuto && minuto < a.sai && (a.onde === "todas" || atual === "/")))
        .map((a) => ({ texto: a.texto, link: a.link, textoDoLink: a.textoDoLink }));
    },
    agenda(agora = new Date(), dias?: number) {
      const hoje = horaLocal(agora, fuso).data;
      const ate = dias === undefined ? "9999-12-31" : somarDias(hoje, dias);
      return [...(this.pagina("agenda", "agenda")?.eventos ?? [])].filter((e) => e.data >= hoje && e.data <= ate).sort((a, b) => a.data.localeCompare(b.data) || a.hora.localeCompare(b.hora));
    },
    previa: previa ? { token: previa.token, chave: previa.pagina.chave, modelo: previa.pagina.modelo, endereco: previa.pagina.endereco, painel: previa.painel } : null,
    fuso,
    equipe: (lido?.equipe ?? []).map((m) => ({
      nome: m.nome,
      funcao: m.funcao,
      foto: { src: `/equipe-foto/${m.foto}`, alt: `${m.nome}, ${m.funcao}`, largura: m.largura, altura: m.altura },
    })),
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
