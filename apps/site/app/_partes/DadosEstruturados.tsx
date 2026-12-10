import { SEMANA } from "../conteudo";
import { horaLocal, type DiaDoHorario } from "./agora";
import { ENDERECO_DO_SITE } from "./endereco-do-site";
import type { Site } from "./site";

/** O identificador da casa nos dados para o Google: o restaurante, o cardápio, os serviços e os eventos apontam para ele. */
export const ID_DA_CASA = `${ENDERECO_DO_SITE}/#casa`;

/** A casa resumida (só o id e o nome), para citar dentro de outro bloco (serviço, evento). */
export const casaCitada = (site: Site) => ({ "@id": ID_DA_CASA, "@type": ["Restaurant", "CafeOrCoffeeShop"], name: site.geral.nome });

/** O endereço da casa no formato do schema.org. */
export function enderecoDaCasa(site: Site) {
  const e = site.geral.endereco;
  return { "@type": "PostalAddress", streetAddress: `${e.rua}, ${e.bairro}`, addressLocality: e.cidade, postalCode: e.cep, addressRegion: e.estado, addressCountry: "BR" };
}

/**
 * Dados para o Google (schema.org, JSON-LD): restaurante e cafeteria, com nome, endereço e contatos dos Dados da casa
 * (painel), os horários da semana (conteudo.ts, os mesmos que a página mostra) e, desde a E25.7, as datas especiais do
 * cadastro (feriado fechado, horário de evento) dos próximos 60 dias. Nada de nota ou avaliação (decisão 0040).
 */
export function dadosDaCasa(site: Site, horarios: readonly DiaDoHorario[] = [], hoje = horaLocal(new Date(), site.fuso).data) {
  const g = site.geral;
  // Dias com o mesmo horário vão juntos, como o Google pede.
  const porHorario = new Map<string, string[]>();
  for (const d of SEMANA) {
    if (!d.abre || !d.fecha) continue;
    const chave = `${d.abre}-${d.fecha}`;
    porHorario.set(chave, [...(porHorario.get(chave) ?? []), d.codigo]);
  }
  const abertura = site.pagina("inicio", "inicio")?.abertura.texto;
  const limite = new Date(`${hoje}T12:00:00Z`);
  limite.setUTCDate(limite.getUTCDate() + 60);
  const ate = limite.toISOString().slice(0, 10);
  const especiais = horarios
    .filter((h): h is DiaDoHorario & { data: string } => !!h.data && h.data >= hoje && h.data <= ate)
    .sort((a, b) => a.data.localeCompare(b.data))
    .map((h) => ({
      "@type": "OpeningHoursSpecification",
      validFrom: h.data,
      validThrough: h.data,
      // Fechado o dia todo: 00:00 a 00:00 (como o Google pede).
      opens: h.aberta && h.abre ? h.abre.slice(0, 5) : "00:00",
      closes: h.aberta && h.fecha ? h.fecha.slice(0, 5) : "00:00",
    }));
  return {
    "@context": "https://schema.org",
    "@type": ["Restaurant", "CafeOrCoffeeShop"],
    "@id": ID_DA_CASA,
    name: g.nome,
    description: abertura ?? g.frase,
    url: ENDERECO_DO_SITE,
    logo: `${ENDERECO_DO_SITE}/marca/icone-512.png`,
    image: `${ENDERECO_DO_SITE}/compartilhar/inicio.jpg`,
    telephone: `+${g.whatsapp.numero}`,
    email: g.email,
    servesCuisine: ["Cafeteria", "Brasileira", "Hambúrguer"],
    hasMenu: `${ENDERECO_DO_SITE}/cardapio`,
    address: enderecoDaCasa(site),
    openingHoursSpecification: [...porHorario.entries()].map(([chave, dias]) => {
      const [abre, fecha] = chave.split("-");
      return {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: dias,
        opens: abre,
        closes: fecha,
      };
    }),
    ...(especiais.length ? { specialOpeningHoursSpecification: especiais } : {}),
    sameAs: [site.links.instagram],
  };
}

/** JSON-LD no HTML: troca "<" para o texto nunca fechar a tag script (guia do Next sobre JSON-LD). */
export function JsonLd({ dados }: { dados: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(dados).replace(/</g, "\\u003c") }} />;
}

export function DadosEstruturados({ site, horarios }: { site: Site; horarios?: readonly DiaDoHorario[] }) {
  return <JsonLd dados={dadosDaCasa(site, horarios)} />;
}

/** Trilha (Início > Cardápio > categoria > produto) para o Google mostrar o caminho da página. */
export function trilha(itens: { nome: string; caminho: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: itens.map((x, i) => ({ "@type": "ListItem", position: i + 1, name: x.nome, item: `${ENDERECO_DO_SITE}${x.caminho === "/" ? "" : x.caminho}` })),
  };
}
