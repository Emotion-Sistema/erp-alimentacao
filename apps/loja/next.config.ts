import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@erp/interface", "@erp/dominio", "@erp/banco"],
  // Bibliotecas nativas/servidor ficam fora do empacotamento.
  serverExternalPackages: ["@node-rs/argon2", "pg", "sharp"],
  poweredByHeader: false,
  // Versão desta montagem: o service worker (/sw.js) usa no nome do cache, e cada montagem nova apaga o cache anterior
  // (E26 parte 2, decisão 0053).
  env: { ERP_VERSAO_DO_APP_DA_LOJA: `${process.env.ERP_VERSAO ?? "local"}-${Date.now().toString(36)}` },
};

export default config;
