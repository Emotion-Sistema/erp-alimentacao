import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { CORES_DO_TEMA_CLARO, CORES_DO_TEMA_ESCURO } from "@erp/interface";
// Letras do cliente (aprovadas em 18/11/2026): arquivos dentro do app, só os pesos usados.
import "@fontsource/fraunces/latin-400.css";
import "@fontsource/fraunces/latin-600.css";
import "@fontsource/fraunces/latin-700.css";
import "@fontsource/figtree/latin-400.css";
import "@fontsource/figtree/latin-600.css";
import "@fontsource/figtree/latin-700.css";
import "@erp/interface/tema.css";
import "@erp/interface/publico.css";
import "./tema-do-site.css";
import "./site.css";
import { ENDERECO_DO_SITE } from "./_partes/endereco-do-site";
import { SCRIPT_DAS_PREFERENCIAS } from "./_partes/preferencias-comum";
import { NOME } from "./conteudo";

export const metadata: Metadata = {
  metadataBase: new URL(ENDERECO_DO_SITE),
  title: { default: `${NOME}: café, almoço e brasa em Juiz de Fora`, template: `%s | ${NOME}` },
  description: "Cafeteria, almoço e hambúrguer na brasa em Juiz de Fora (MG).",
  applicationName: NOME,
  icons: { icon: "/marca/favicon.ico", apple: "/marca/apple-touch-icon.png" },
  formatDetection: { telephone: false },
};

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

export default function LayoutRaiz({ children }: { children: ReactNode }) {
  return (
    // As classes de "Letra grande" e "Alto contraste" entram no <html> antes do React: daí o aviso desligado.
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_DAS_PREFERENCIAS }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
