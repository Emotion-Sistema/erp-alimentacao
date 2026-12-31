import type { NextConfig } from "next";

const emDesenvolvimento = process.env.NODE_ENV === "development";

/*
 * Política de conteúdo (CSP) da gestão (revisão de segurança do Portão 3, M2): a mesma regra do site (apps/site/next.config.ts),
 * adaptada. É a segunda barreira contra XSS: mesmo que um texto digitado pelo público escapasse, nenhum script, foto, letra
 * ou quadro de outro domínio carrega, e a página não entra em quadro de outro site. Vale também sem o Caddy (treino, testes).
 * 'unsafe-inline' no script: o Next põe trechos inline nas páginas (dados da página); o nonce exigiria um proxy.ts que gere
 * cada página a cada visita. Mesmo assim, script de outro domínio não carrega.
 * Gestão: fotos de produto e do site vêm da própria gestão (/api/...); a prévia de foto antes de enviar e a redução no
 * aparelho usam blob:; o ícone do sino no CSS é data:. O QR do Pix, das mesas e do segundo fator é SVG feito no servidor e
 * posto na página (não é imagem de fora). O som da cozinha é gerado no aparelho (AudioContext), sem arquivo. O service
 * worker dos avisos do motoboy (/sw.js) é do próprio endereço. Tela cheia (cozinha, caixa) fica permitida.
 * Permissions-Policy: câmera, microfone, localização, pagamento e USB desligados (nenhuma tela usa). Se um dia a impressora
 * for ligada pelo navegador (WebUSB), tire o usb=().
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


/**
 * A política dos arquivos que alguém enviou (o extrato do banco, o anexo e o comprovante da conta a pagar, as fotos): nada carrega, nada roda, não entra em quadro. A rota já manda
 * `sandbox` na resposta, mas a regra geral daqui (`/:caminho*`) a trocava pela política das páginas (conferido com next start
 * e curl em 31/12/2026; revisão do PR 787). Por isso fica aqui, numa regra própria DEPOIS da geral: no Next, a última regra que
 * bate vence para o mesmo cabeçalho. Rota nova que devolve arquivo enviado entra nesta lista (e no teste
 * apps/gestao/testes/politica-dos-downloads.teste.ts).
 */
const POLITICA_DO_DOWNLOAD = "default-src 'none'; sandbox; frame-ancestors 'none'";
const ROTAS_DE_ARQUIVO_ENVIADO = [
  "/api/financeiro/extratos/arquivo", // o extrato do banco (E30 PR 13; a primeira regra, do PR 787)
  "/api/financeiro/contas-a-pagar/anexo", // o anexo da conta a pagar (E30 PR 2)
  "/api/financeiro/contas-a-pagar/comprovante", // o comprovante do pagamento (E30 PR 4)
  "/api/cadastros/produtos/foto/:id", // a foto do produto
  "/api/estoque/entradas/foto/:id", // a foto da nota da entrada de mercadoria
  "/api/tvs/pendrive/foto/:id", // a foto do pendrive das TVs
  "/api/site/foto", // a foto da biblioteca do site
  "/api/site/equipe/foto", // a foto da equipe no site
];

/* Cabeçalhos de segurança. Os três primeiros têm o mesmo valor do Caddyfile da homologação (que os repete na frente). */
const CABECALHOS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Content-Security-Policy", value: politicaDeConteudo },
  // Sistema interno: nunca em busca (revisão do Portão 3, B9), mesmo sem o Caddy da homologação (que também põe).
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];

const config: NextConfig = {
  transpilePackages: ["@erp/interface", "@erp/dominio", "@erp/banco"],
  // Bibliotecas nativas/servidor ficam fora do empacotamento. O exceljs também (Portão 3, B5): o unzipper corrigido (0.12.5,
  // por pnpm.overrides) tem um require opcional do @aws-sdk/client-s3, que o empacotador não acha; fora dele, o Node só o
  // pediria se alguém abrisse planilha do S3 (ninguém abre).
  serverExternalPackages: ["@node-rs/argon2", "pg", "sharp", "exceljs"],
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:caminho*", headers: CABECALHOS },
      ...ROTAS_DE_ARQUIVO_ENVIADO.map((source) => ({ source, headers: [{ key: "Content-Security-Policy", value: POLITICA_DO_DOWNLOAD }] })),
    ];
  },
};
export default config;
