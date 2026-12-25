import type { NextConfig } from "next";

const emDesenvolvimento = process.env.NODE_ENV === "development";

/*
 * Política de conteúdo (CSP) do totem (revisão de segurança do Portão 3, M2): a mesma regra do site (apps/site/next.config.ts),
 * adaptada. É a segunda barreira contra XSS: mesmo que um texto digitado pelo público escapasse, nenhum script, foto, letra
 * ou quadro de outro domínio carrega, e a página não entra em quadro de outro site. Vale também sem o Caddy (treino, testes).
 * 'unsafe-inline' no script: o Next põe trechos inline nas páginas (dados da página); o nonce exigiria um proxy.ts que gere
 * cada página a cada visita. Mesmo assim, script de outro domínio não carrega.
 * Totem: as letras (Fraunces e Figtree) vêm de arquivos dentro do app (@fontsource, empacotados pelo Next em /_next);
 * fotos e marca em /fotos e /marca, do próprio endereço; o QR da conta é feito no app.
 * Permissions-Policy: câmera, microfone, localização, pagamento e USB desligados. A maquininha de cartão (porta do cartão)
 * não fala pelo navegador; se um dia falar (WebUSB ou serial), tire o usb=() e revise.
 */
const politicaDeConteudo = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${emDesenvolvimento ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "media-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/* Cabeçalhos de segurança. Os três primeiros têm o mesmo valor do Caddyfile da homologação (que os repete na frente). */
const CABECALHOS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Content-Security-Policy", value: politicaDeConteudo },
];

/**
 * App do totem (decisão 0066). As telas só falam com a fonte em `fonte/`; as rotas em `app/api/totem` (PR T2a) falam com o
 * banco pelo papel `erp_totem`, sempre começando por exigirTotem.
 */
const config: NextConfig = {
  transpilePackages: ["@erp/interface", "@erp/dominio", "@erp/banco"],
  // O exceljs fora do empacotamento, como na gestão e na loja (Portão 3, B5): o unzipper corrigido (0.12.5) tem um require
  // opcional do @aws-sdk/client-s3 que o empacotador não acha; sem isto, o build do totem quebra desde que ele usa o domínio.
  serverExternalPackages: ["@node-rs/argon2", "pg", "sharp", "exceljs"],
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:caminho*", headers: CABECALHOS }];
  },
};

export default config;
