import type { NextConfig } from "next";

/**
 * App do totem (decisão 0066). As telas só falam com a fonte em `fonte/`; as rotas em `app/api/totem` (PR T2a) falam com o
 * banco pelo papel `erp_totem`, sempre começando por exigirTotem.
 */
const config: NextConfig = {
  transpilePackages: ["@erp/interface", "@erp/dominio", "@erp/banco"],
  // exceljs (do @erp/dominio, a importação de planilhas) fica de fora do pacote, como na gestão e na loja: dentro, o Turbopack
  // tenta resolver o @aws-sdk/client-s3 opcional do unzipper e a montagem falha.
  serverExternalPackages: ["@node-rs/argon2", "pg", "sharp", "exceljs"],
  poweredByHeader: false,
};

export default config;
