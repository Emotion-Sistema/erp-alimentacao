import { SEMANA } from "../conteudo";
import { ENDERECO_DO_SITE } from "./endereco-do-site";
import type { Site } from "./site";

/**
 * Dados para o Google (schema.org, JSON-LD): restaurante e cafeteria, com nome, endereço e contatos dos Dados da casa
 * (painel) e os horários da semana (conteudo.ts). Nada de nota ou avaliação (decisão 0040).
 */
export function dadosDaCasa(site: Site) {
  const g = site.geral;
  // Dias com o mesmo horário vão juntos, como o Google pede.
  const porHorario = new Map<string, string[]>();
  for (const d of SEMANA) {
    if (!d.abre || !d.fecha) continue;
    const chave = `${d.abre}-${d.fecha}`;
    porHorario.set(chave, [...(porHorario.get(chave) ?? []), d.codigo]);
  }
  const abertura = site.pagina("inicio", "inicio")?.abertura.texto;
  return {
    "@context": "https://schema.org",
    "@type": ["Restaurant", "CafeOrCoffeeShop"],
    name: g.nome,
    description: abertura ?? g.frase,
    url: ENDERECO_DO_SITE,
    logo: `${ENDERECO_DO_SITE}/marca/icone-512.png`,
    image: `${ENDERECO_DO_SITE}/compartilhar/inicio.jpg`,
    telephone: `+${g.whatsapp.numero}`,
    email: g.email,
    servesCuisine: ["Cafeteria", "Brasileira", "Hambúrguer"],
    address: {
      "@type": "PostalAddress",
      streetAddress: `${g.endereco.rua}, ${g.endereco.bairro}`,
      addressLocality: g.endereco.cidade,
      postalCode: g.endereco.cep,
      addressRegion: g.endereco.estado,
      addressCountry: "BR",
    },
    openingHoursSpecification: [...porHorario.entries()].map(([chave, dias]) => {
      const [abre, fecha] = chave.split("-");
      return {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: dias,
        opens: abre,
        closes: fecha,
      };
    }),
    sameAs: [site.links.instagram],
  };
}

/** JSON-LD no HTML: troca "<" para o texto nunca fechar a tag script (guia do Next sobre JSON-LD). */
export function JsonLd({ dados }: { dados: unknown }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(dados).replace(/</g, "\\u003c") }} />;
}

export function DadosEstruturados({ site }: { site: Site }) {
  return <JsonLd dados={dadosDaCasa(site)} />;
}
