import type { Metadata } from "next";
import { connection } from "next/server";
import { Casca, ForaDoAr } from "../../casca";
import { PAGINAS_DE_SERVICO } from "../../conteudo";
import { FORA_DO_GOOGLE } from "../../_partes/metadados";
import { PaginaDoServicoComConteudo } from "../../_partes/PaginaDoServico";
import { PaginaInicial } from "../../_partes/paginas/Inicio";
import { PaginaLivre } from "../../_partes/paginas/Livre";
import { PaginaParaEmpresas } from "../../_partes/paginas/ParaEmpresas";
import { PaginaPerguntas } from "../../_partes/paginas/Perguntas";
import { PaginaPrivacidade } from "../../_partes/paginas/Privacidade";
import { PaginaVisite } from "../../_partes/paginas/Visite";
import { siteDaPrevia, siteDaVisita, type Site } from "../../_partes/site";
import { lerVitrine, type Vitrine } from "../../_partes/vitrine";

type Params = { params: Promise<{ token: string }> };

export const metadata: Metadata = { title: { absolute: "Prévia do site" }, robots: FORA_DO_GOOGLE };

/** Link que não vale (errado ou vencido): diz o que fazer, sem dizer qual dos dois. */
function LinkQueNaoVale({ site, motivo }: { site: Site; motivo: "invalido" | "fora" }) {
  return (
    <Casca site={site}>
      <section className="site-faixa site-g" aria-labelledby="previa-titulo">
        <div className="site-in site-texto">
          <h1 id="previa-titulo" className="site-titulo-pagina">
            Prévia
          </h1>
          <p className="site-aviso" data-testid="previa-invalida">
            {motivo === "fora"
              ? "A prévia não abriu agora. Tente de novo em 1 minuto."
              : "Este link de prévia não vale mais: ele vale 30 minutos. Abra a prévia de novo pela gestão (Conteúdo do site)."}
          </p>
        </div>
      </section>
    </Casca>
  );
}

/** A página da prévia no desenho dela, com o rascunho no lugar da versão publicada. */
function PaginaDaPrevia({ site, v }: { site: Site; v: Vitrine | null }) {
  const p = site.previa!;
  switch (p.modelo) {
    case "geral":
    case "inicio": {
      // Dados da casa aparecem no topo e no rodapé de toda página: a prévia mostra o Início com eles.
      const c = site.pagina("inicio", "inicio");
      return c ? <PaginaInicial site={site} c={c} empresas={site.pagina("para-empresas", "para-empresas")} v={v} /> : <ForaDoAr site={site} titulo="Prévia" />;
    }
    case "visite": {
      const c = site.pagina(p.chave, "visite");
      return c && <PaginaVisite site={site} c={c} />;
    }
    case "perguntas": {
      const c = site.pagina(p.chave, "perguntas");
      return c && <PaginaPerguntas site={site} c={c} />;
    }
    case "privacidade": {
      const c = site.pagina(p.chave, "privacidade");
      return c && <PaginaPrivacidade site={site} c={c} />;
    }
    case "para-empresas": {
      const c = site.pagina(p.chave, "para-empresas");
      return c && <PaginaParaEmpresas site={site} c={c} busca={{}} />;
    }
    case "servico": {
      const c = site.pagina(p.chave, "servico");
      const empresas = site.pagina("para-empresas", "para-empresas");
      const servico = PAGINAS_DE_SERVICO.find((x) => x.chave === p.chave);
      return c && empresas && servico ? <PaginaDoServicoComConteudo site={site} p={servico} c={c} empresas={empresas} /> : <ForaDoAr site={site} titulo="Prévia" />;
    }
    case "livre": {
      const c = site.pagina(p.chave, "livre");
      return c && <PaginaLivre site={site} c={c} endereco={p.endereco ?? "/"} />;
    }
  }
}

/**
 * Prévia de um rascunho do painel (E25.4): só com o link secreto que a gestão gera (vale 30 minutos). Não entra no
 * Google nem fica guardada (next.config.ts: no-store e noindex em /previa). No celular ou no computador: a gestão abre
 * uma janela do tamanho de cada um.
 */
export default async function Previa({ params }: Params) {
  await connection();
  const { token } = await params;
  let site: Site | null;
  try {
    site = await siteDaPrevia(token);
  } catch {
    return <LinkQueNaoVale site={await siteDaVisita()} motivo="fora" />;
  }
  if (!site?.previa) return <LinkQueNaoVale site={await siteDaVisita()} motivo="invalido" />;
  const inicio = site.previa.modelo === "inicio" || site.previa.modelo === "geral";
  return <PaginaDaPrevia site={site} v={inicio ? await lerVitrine() : null} />;
}
