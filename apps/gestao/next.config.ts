import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@erp/interface", "@erp/dominio", "@erp/banco"],
  // Bibliotecas nativas/servidor ficam fora do empacotamento. O exceljs também (Portão 3, B5): o unzipper corrigido (0.12.5,
  // por pnpm.overrides) tem um require opcional do @aws-sdk/client-s3, que o empacotador não acha; fora dele, o Node só o
  // pediria se alguém abrisse planilha do S3 (ninguém abre).
  serverExternalPackages: ["@node-rs/argon2", "pg", "sharp", "exceljs"],
  poweredByHeader: false,
};
export default config;
