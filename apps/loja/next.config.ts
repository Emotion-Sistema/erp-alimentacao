import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@erp/interface", "@erp/dominio", "@erp/banco"],
  // Bibliotecas nativas/servidor ficam fora do empacotamento. O exceljs também (Portão 3, B5): o unzipper corrigido (0.12.5,
  // por pnpm.overrides) tem um require opcional do @aws-sdk/client-s3, que o empacotador não acha; fora dele, o Node só o
  // pediria se alguém abrisse planilha do S3 (ninguém abre).
  serverExternalPackages: ["@node-rs/argon2", "pg", "sharp", "exceljs"],
  poweredByHeader: false,
  // Versão desta montagem: o service worker (/sw.js) usa no nome do cache, e cada montagem nova apaga o cache anterior
  // (E26 parte 2, decisão 0053).
  env: { ERP_VERSAO_DO_APP_DA_LOJA: `${process.env.ERP_VERSAO ?? "local"}-${Date.now().toString(36)}` },
};

export default config;
