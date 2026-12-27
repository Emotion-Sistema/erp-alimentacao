/**
 * A vitrine do servidor (PR A3; packages/dominio/src/totem-vitrine.ts) traduzida para as telas: o endereço de cada foto, a
 * cozinha cheia, "Demora mais agora", os atalhos do almoço e as fotos do descanso. Nenhuma regra aqui: quem decide é o
 * servidor. Lê com cuidado: um servidor de antes (sem `vitrine`) ou um campo torto não quebra a tela (fica sem foto, cozinha
 * livre, sem atalho).
 */
import type { AtalhoDoCardapio, FotoDoDescanso } from "./tipos";

export type VitrineNaTela = {
  cozinhaCheia: boolean;
  /** O endereço da foto de cada produto que tem foto (`/api/totem/foto/<id>?v=<versão>`). */
  fotos: Map<number, string>;
  demoraMais: Set<number>;
  atalhos: AtalhoDoCardapio[];
  descanso: number[];
};

const ehId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) <= 2_147_483_647;
const ids = (x: unknown): number[] => (Array.isArray(x) ? x.filter(ehId) : []);
const texto = (x: unknown) => (typeof x === "string" ? x : "");

/** A vitrine do cardápio do servidor (o campo `vitrine` da resposta de /api/totem/cardapio). */
export function vitrineNaTela(cardapio: unknown): VitrineNaTela {
  const v = (cardapio as { vitrine?: Record<string, unknown> } | null)?.vitrine ?? {};
  const fotos = new Map<number, string>();
  for (const f of Array.isArray(v.fotos) ? v.fotos : []) {
    const { produtoId, versao } = (f ?? {}) as { produtoId?: unknown; versao?: unknown };
    // A versão é a do banco (16 letras do sha256): outra coisa não vira endereço.
    if (ehId(produtoId) && typeof versao === "string" && /^[0-9a-f]{16}$/.test(versao)) fotos.set(produtoId, `/api/totem/foto/${produtoId}?v=${versao}`);
  }
  const atalhos: AtalhoDoCardapio[] = [];
  for (const a of Array.isArray(v.atalhos) ? v.atalhos : []) {
    const x = (a ?? {}) as { titulo?: unknown; subtitulo?: unknown; produtoId?: unknown };
    if (ehId(x.produtoId) && texto(x.titulo)) atalhos.push({ titulo: texto(x.titulo), subtitulo: texto(x.subtitulo), produtoId: x.produtoId });
  }
  return { cozinhaCheia: v.cozinhaCheia === true, fotos, demoraMais: new Set(ids(v.demoraMais)), atalhos, descanso: ids(v.descanso) };
}

/** As fotos do descanso, na ordem do servidor, só de produto do cardápio que tem foto. */
export function fotosDoDescansoNaTela(
  v: VitrineNaTela,
  itens: readonly { id: number; nome: string; precoCentavos: number; aPartirDe: boolean }[],
): FotoDoDescanso[] {
  const porId = new Map(itens.map((i) => [i.id, i]));
  return v.descanso.flatMap((id) => {
    const p = porId.get(id);
    const foto = v.fotos.get(id);
    return p && foto ? [{ foto, nome: p.nome, precoCentavos: p.precoCentavos, aPartirDe: p.aPartirDe }] : [];
  });
}

/** O produto de cada linha da revisão (o servidor manda `produtoId` em cada linha), para a foto. */
export const produtoDaLinha = (linha: unknown): number | null => {
  const id = (linha as { produtoId?: unknown } | null)?.produtoId;
  return ehId(id) ? id : null;
};

/** "a partir de": algum tamanho ou opção do combo soma ao preço (as escolhas como o servidor manda). */
export function aPartirDeNoServidor(
  escolhas: { tamanhos: { acrescimoCentavos: number }[]; combo: { opcoes: { acrescimoCentavos: number }[] }[] | null } | null,
): boolean {
  return !!escolhas && (escolhas.tamanhos.some((t) => t.acrescimoCentavos > 0) || !!escolhas.combo?.some((p) => p.opcoes.some((x) => x.acrescimoCentavos > 0)));
}
