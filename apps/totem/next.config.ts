import type { NextConfig } from "next";

/** App do totem (decisão 0066): só tela. Não fala com o banco; os dados vêm da fonte em `fonte/`. */
const config: NextConfig = {
  transpilePackages: ["@erp/interface"],
  poweredByHeader: false,
};

export default config;
