import type { MetadataRoute } from "next";
import { CORES_DO_TEMA_CLARO } from "@erp/interface";

/**
 * Atalho de instalação do delivery (marca E-MOTION, decisão 0019; E26 parte 2, decisão 0053; E28 parte 2, decisão 0070).
 * RC-08 "Aplicativo do cliente": ícone, tela cheia (sem a barra do navegador), abertura rápida. Os ícones são os da
 * identidade visual que já existe (`public/marca`, os mesmos do site), nenhum logo novo.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    // A identidade do aplicativo instalado: não muda se o endereço de início mudar um dia.
    id: "/cardapio",
    name: "E-MOTION: pedidos online",
    short_name: "E-MOTION",
    description: "Peça na E-MOTION: café, grill e lanches rápidos, com entrega ou retirada.",
    // Instalado, abre direto no cardápio (E26 parte 2).
    start_url: "/cardapio",
    scope: "/",
    // Tela cheia: sem a barra do navegador (H1 da decisão 0070: a barra do celular, com hora e bateria, fica).
    display: "standalone",
    display_override: ["standalone", "minimal-ui"],
    lang: "pt-BR",
    dir: "ltr",
    categories: ["food", "shopping"],
    prefer_related_applications: false,
    background_color: CORES_DO_TEMA_CLARO.fundo,
    theme_color: CORES_DO_TEMA_CLARO.fundo,
    icons: [
      {
        src: "/marca/icone-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/marca/icone-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/marca/icone-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    // Toque longo no ícone (Android): os dois caminhos mais usados.
    shortcuts: [
      { name: "Cardápio", short_name: "Cardápio", url: "/cardapio", icons: [{ src: "/marca/icone-192.png", sizes: "192x192", type: "image/png" }] },
      { name: "Meu pedido", short_name: "Meu pedido", url: "/meu-pedido", icons: [{ src: "/marca/icone-192.png", sizes: "192x192", type: "image/png" }] },
    ],
  };
}
