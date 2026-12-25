import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { CORES_DO_TEMA_CLARO } from "@erp/interface";
// Letras do cliente (aprovadas em 18/11/2026): arquivos dentro do app, só os pesos usados.
import "@fontsource/fraunces/latin-600.css";
import "@fontsource/fraunces/latin-700.css";
import "@fontsource/figtree/latin-400.css";
import "@fontsource/figtree/latin-600.css";
import "@fontsource/figtree/latin-700.css";
import "@erp/interface/tema.css";
import "./totem.css";

export const metadata: Metadata = {
  title: "E-MOTION: autoatendimento",
  description: "Totem de autoatendimento da E-MOTION.",
  icons: { icon: "/marca/favicon.ico" },
  // Aparelho da loja: não aparece em busca.
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  themeColor: CORES_DO_TEMA_CLARO.fundo,
};

/** O totem fica sempre no claro (aparelho da loja; decisão 0066). */
export default function LayoutRaiz({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
