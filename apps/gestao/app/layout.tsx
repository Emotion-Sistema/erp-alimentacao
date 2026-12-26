import type { Metadata, Viewport } from "next";
// Letra da equipe (aprovada em 18/11/2026): arquivos dentro do app, só os pesos usados.
import "@fontsource/atkinson-hyperlegible-next/latin-400.css";
import "@fontsource/atkinson-hyperlegible-next/latin-700.css";
import "@erp/interface/tema.css";
import "./gestao.css";
import "./janela.css";
import "./balcao.css";
import "./menu-da-gestao.css";
import "./lista-padrao/lista-padrao.css";
import "./sem-casca.css";
import "./base-das-telas.css";
import { ehTreino } from "@erp/dominio";
import { CORES_DO_TEMA_CLARO, FaixaDoTreino } from "@erp/interface";
import { ProvedorDeAjuda } from "./Campo";
import { minhasPreferencias } from "./preferencias-servidor";

/** No ambiente de treino (decisão 0050) o título de toda aba começa com "TREINO". */
export async function generateMetadata(): Promise<Metadata> {
  // Sistema interno: nunca em busca (revisão do Portão 3, B9). O cabeçalho X-Robots-Tag também vai (next.config.ts).
  const base: Metadata = {
    description: "Aplicativos internos da E-MOTION",
    icons: { icon: "/marca/favicon.ico", apple: "/marca/apple-touch-icon.png" },
    robots: { index: false, follow: false },
  };
  return ehTreino() ? { ...base, title: { template: "TREINO: %s", default: "TREINO: Gestão" } } : { ...base, title: "Gestão" };
}

// Barra do navegador no celular com o café da faixa do topo.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: CORES_DO_TEMA_CLARO.faixaEscura,
  // O navegador nunca escurece a gestão sozinho (pedido de 15/11 e 18/11/2026): o escuro só vem
  // quando a pessoa escolhe (decisão 0030), pelo atributo data-tema. Gera <meta name="color-scheme" content="only light">.
  colorScheme: "only light",
};

/**
 * Tema e letra de quem está dentro (decisão 0030), já no HTML que sai do servidor: a página nasce
 * com a escolha da pessoa, sem piscar claro antes do escuro. Sem sessão: claro, letra normal.
 * Ambiente de treino (E24, decisão 0050): a faixa e a moldura em TODA tela, decididas aqui no servidor pela configuração.
 */
export default async function Layout({ children }: { children: React.ReactNode }) {
  const { tema, letra } = await minhasPreferencias();
  const treino = ehTreino();
  return (
    <html lang="pt-BR" data-tema={tema} data-letra={letra} data-treino={treino ? "" : undefined}>
      <body>
        {treino && <FaixaDoTreino roteiro="/treino" />}
        <ProvedorDeAjuda>{children}</ProvedorDeAjuda>
      </body>
    </html>
  );
}
