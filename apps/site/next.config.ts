import type { NextConfig } from "next";

const emDesenvolvimento = process.env.NODE_ENV === "development";

/*
 * Política de conteúdo (CSP): tudo só do próprio site; nada de script, foto, letra ou quadro de fora.
 * O script precisa de 'unsafe-inline' porque as páginas são geradas com antecedência (estáticas) e o
 * Next põe trechos inline nelas (dados da página, o script de "Letra grande" e o JSON-LD); o nonce
 * exigiria gerar cada página a cada visita (guia do Next "Content Security Policy", "Without Nonces").
 * Mesmo assim, a regra impede carregar script de outro domínio. Sem "upgrade-insecure-requests":
 * o HTTPS já vem do Caddy (HSTS) e essa regra quebraria os testes em http://localhost.
 */
const politicaDeConteudo = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${emDesenvolvimento ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * A política dos arquivos que alguém enviou (as fotos do cardápio, do site e da equipe): nada carrega, nada roda, não entra em quadro. A regra geral daqui
 * (`/:caminho*`) punha nelas a política das páginas, por cima da que a rota manda (conferido com next start e curl em
 * 31/12/2026; revisão do PR 787). Por isso fica aqui, numa regra própria DEPOIS da geral: no Next, a última regra que bate
 * vence para o mesmo cabeçalho. Rota nova que devolve arquivo enviado entra nesta lista (e no teste
 * apps/gestao/testes/politica-dos-downloads.teste.ts).
 */
const POLITICA_DO_DOWNLOAD = "default-src 'none'; sandbox; frame-ancestors 'none'";
const ROTAS_DE_ARQUIVO_ENVIADO = [
  "/cardapio-foto/:produto", // a foto do produto no cardápio
  "/site-foto/:codigo", // a foto da biblioteca do site
  "/equipe-foto/:codigo", // a foto da equipe
  "/previa/:token/foto/:codigo", // a foto na prévia de rascunho
];

/*
 * Cabeçalhos de segurança. Os quatro primeiros têm o mesmo valor do Caddyfile da homologação
 * (infra/homologacao/Caddyfile), que os repete na frente: assim não há dois valores diferentes.
 */
const CABECALHOS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  { key: "Content-Security-Policy", value: politicaDeConteudo },
];

const config: NextConfig = {
  transpilePackages: ["@erp/interface", "@erp/dominio"],
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:caminho*", headers: CABECALHOS },
      // Prévia de rascunho do painel (E25.4): nunca guardada (nem no navegador nem no caminho) e fora do Google.
      { source: "/previa/:caminho*", headers: [{ key: "Cache-Control", value: "private, no-store" }, { key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      ...ROTAS_DE_ARQUIVO_ENVIADO.map((source) => ({ source, headers: [{ key: "Content-Security-Policy", value: POLITICA_DO_DOWNLOAD }] })),
    ];
  },
  // Endereços antigos que mudaram de lugar (redirecionamento permanente, bom para o Google).
  async redirects() {
    return [{ source: "/contato", destination: "/visite", permanent: true }];
  },
};

export default config;
