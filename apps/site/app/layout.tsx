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
import { connection } from "next/server";
import { ENDERECO_DO_SITE } from "./_partes/endereco-do-site";
import { SCRIPT_DA_MEDICAO } from "./_partes/medicao-comum";
import { SCRIPT_DAS_PREFERENCIAS } from "./_partes/preferencias-comum";
import { siteDaVisita } from "./_partes/site";

/** O título e a descrição de reserva vêm do painel (Dados da casa, Busca do Google), lidos a cada visita. */
export async function generateMetadata(): Promise<Metadata> {
  await connection();
  const g = (await siteDaVisita()).geral;
  return {
    metadataBase: new URL(ENDERECO_DO_SITE),
    title: { default: g.google.titulo, template: `%s | ${g.nome}` },
    description: g.google.descricao,
    applicationName: g.nome,
    icons: { icon: "/marca/favicon.ico", apple: "/marca/apple-touch-icon.png" },
    formatDetection: { telephone: false },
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

export default function LayoutRaiz({ children }: { children: ReactNode }) {
  return (
    // As classes de "Letra grande" e "Alto contraste" entram no <html> antes do React: daí o aviso desligado.
    <html lang="pt-BR" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_DAS_PREFERENCIAS }} />
      </head>
      <body>
        {children}
        {/* Medição própria (E25.7, decisão 0056): sem cookie, sem serviço de fora; só a página e a categoria da origem. */}
        <script dangerouslySetInnerHTML={{ __html: SCRIPT_DA_MEDICAO }} />
      </body>
    </html>
  );
}
