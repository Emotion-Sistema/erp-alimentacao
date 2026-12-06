import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@erp/interface"],
  // Endereços antigos que mudaram de lugar (redirecionamento permanente, bom para o Google).
  async redirects() {
    return [{ source: "/contato", destination: "/visite", permanent: true }];
  },
};

export default config;
