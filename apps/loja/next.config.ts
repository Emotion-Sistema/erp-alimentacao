import type { NextConfig } from "next";

const emDesenvolvimento = process.env.NODE_ENV === "development";

/*
 * Política de conteúdo (CSP) da loja (revisão de segurança do Portão 3, M2): a mesma regra do site (apps/site/next.config.ts),
 * adaptada. É a segunda barreira contra XSS: mesmo que um texto digitado pelo público escapasse, nenhum script, foto, letra
 * ou quadro de outro domínio carrega, e a página não entra em quadro de outro site. Vale também sem o Caddy (treino, testes).
 * 'unsafe-inline' no script: o Next põe trechos inline nas páginas (dados da página); o nonce exigiria um proxy.ts que gere
 * cada página a cada visita. Mesmo assim, script de outro domínio não carrega.
 * Loja: fotos do cardápio pela própria loja (/api/loja/foto); o QR do Pix é feito no servidor; o service worker (/sw.js)
 * e o aviso no celular (Web Push) são do próprio endereço; "Baixar meus dados" usa blob:. O pagamento com cartão de verdade
 * ainda não existe (só o simulador, no próprio endereço): quando entrar um provedor, acrescente o domínio dele aqui
 * (script-src, frame-src, connect-src) depois de ler a documentação dele.
 * Permissions-Policy: câmera, microfone, localização, pagamento e USB desligados (o endereço é digitado, o CEP é buscado no
 * servidor). Compartilhar e copiar o link do pedido continuam (não dependem destas).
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
 * A política dos arquivos que alguém enviou (a foto do cardápio): nada carrega, nada roda, não entra em quadro. A rota já manda
 * `sandbox` na resposta, mas a regra geral daqui (`/:caminho*`) a trocava pela política das páginas (conferido com next start
 * e curl em 31/12/2026; revisão do PR 787). Por isso fica aqui, numa regra própria DEPOIS da geral: no Next, a última regra que
 * bate vence para o mesmo cabeçalho. Rota nova que devolve arquivo enviado entra nesta lista (e no teste
 * apps/gestao/testes/politica-dos-downloads.teste.ts).
 */
const POLITICA_DO_DOWNLOAD = "default-src 'none'; sandbox; frame-ancestors 'none'";
const ROTAS_DE_ARQUIVO_ENVIADO = [
  "/api/loja/foto/:produto", // a foto do cardápio online
];

/* Cabeçalhos de segurança. Os três primeiros têm o mesmo valor do Caddyfile da homologação (que os repete na frente). */
const CABECALHOS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  { key: "Content-Security-Policy", value: politicaDeConteudo },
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
  // Versão desta montagem: o service worker (/sw.js) usa no nome do cache, e cada montagem nova apaga o cache anterior
  // (E26 parte 2, decisão 0053).
  env: { ERP_VERSAO_DO_APP_DA_LOJA: `${process.env.ERP_VERSAO ?? "local"}-${Date.now().toString(36)}` },
};

export default config;
