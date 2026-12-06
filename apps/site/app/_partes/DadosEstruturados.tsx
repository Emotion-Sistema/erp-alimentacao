import {
  EMAIL,
  ENDERECO,
  INSTAGRAM,
  NOME,
  SEMANA,
  WHATSAPP,
  ABERTURA,
} from "../conteudo";
import { ENDERECO_DO_SITE } from "./endereco-do-site";

/**
 * Dados para o Google (schema.org, JSON-LD): restaurante e cafeteria, com nome, endereço e horários
 * vindos do conteúdo provisório (conteudo.ts). Nada de nota ou avaliação (decisão 0040).
 */
export function dadosDaCasa() {
  // Dias com o mesmo horário vão juntos, como o Google pede.
  const porHorario = new Map<string, string[]>();
  for (const d of SEMANA) {
    if (!d.abre || !d.fecha) continue;
    const chave = `${d.abre}-${d.fecha}`;
    porHorario.set(chave, [...(porHorario.get(chave) ?? []), d.codigo]);
  }
  return {
    "@context": "https://schema.org",
    "@type": ["Restaurant", "CafeOrCoffeeShop"],
    name: NOME,
    description: ABERTURA.texto,
    url: ENDERECO_DO_SITE,
    logo: `${ENDERECO_DO_SITE}/marca/icone-512.png`,
    image: `${ENDERECO_DO_SITE}/compartilhar/inicio.jpg`,
    telephone: `+${WHATSAPP.numero}`,
    email: EMAIL,
    servesCuisine: ["Cafeteria", "Brasileira", "Hambúrguer"],
    address: {
      "@type": "PostalAddress",
      streetAddress: `${ENDERECO.rua}, ${ENDERECO.bairro}`,
      addressLocality: ENDERECO.cidade,
      postalCode: ENDERECO.cep,
      addressRegion: ENDERECO.estado,
      addressCountry: ENDERECO.pais,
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
    sameAs: [INSTAGRAM.link],
  };
}

export function DadosEstruturados() {
  return (
    <script
      type="application/ld+json"
      // Troca "<" para o texto nunca fechar a tag script (guia do Next sobre JSON-LD).
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(dadosDaCasa()).replace(/</g, "\\u003c"),
      }}
    />
  );
}
