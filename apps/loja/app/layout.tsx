import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import { CORES_DO_TEMA_CLARO, CORES_DO_TEMA_ESCURO, FaixaDoTreino } from "@erp/interface";
// Letras do cliente (aprovadas em 18/11/2026): arquivos dentro do app, só os pesos usados.
import "@fontsource/fraunces/latin-400.css";
import "@fontsource/fraunces/latin-600.css";
import "@fontsource/fraunces/latin-700.css";
import "@fontsource/figtree/latin-400.css";
import "@fontsource/figtree/latin-600.css";
import "@fontsource/figtree/latin-700.css";
import "@erp/interface/tema.css";
import "@erp/interface/publico.css";

/** Ambiente de treino (E24, decisão 0050): só pela configuração do servidor; o título da aba começa com "TREINO". */
const treino = () => process.env.ERP_AMBIENTE === "treino";

export async function generateMetadata(): Promise<Metadata> {
  return {
    title: treino() ? "TREINO: E-MOTION, pedidos online" : "E-MOTION: pedidos online",
    description: "Peça na E-MOTION: café, grill e lanches rápidos.",
    icons: { icon: "/marca/favicon.ico", apple: "/marca/apple-touch-icon.png" },
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    {
      media: "(prefers-color-scheme: light)",
      color: CORES_DO_TEMA_CLARO.fundo,
    },
    {
      media: "(prefers-color-scheme: dark)",
      color: CORES_DO_TEMA_ESCURO.fundo,
    },
  ],
};

/** No treino, a faixa e a moldura em toda tela do cliente (quem treina o QR da mesa não confunde com a loja de verdade). */
export default async function LayoutRaiz({ children }: { children: ReactNode }) {
  // A faixa depende do servidor onde a página roda, não de onde ela foi montada: nada de página pronta da montagem.
  await connection();
  const emTreino = treino();
  return (
    <html lang="pt-BR" data-treino={emTreino ? "" : undefined}>
      <body>
        {emTreino && <FaixaDoTreino />}
        {children}
      </body>
    </html>
  );
}
