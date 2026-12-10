import type { CSSProperties } from "react";
import type { ConteudoDe } from "@erp/dominio/site-cms";
import { Casca } from "../../casca";
import { JsonLd } from "../DadosEstruturados";
import type { Site } from "../site";

/** Perguntas frequentes (E25.1; no painel desde a E25.4). */
export function PaginaPerguntas({ site, c }: { site: Site; c: ConteudoDe<"perguntas"> }) {
  return (
    <Casca site={site} atual="/perguntas">
      {/* Perguntas para o Google (E25.7): as mesmas da página, do painel. */}
      <JsonLd
        dados={{
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: c.perguntas.map((p) => ({ "@type": "Question", name: p.pergunta, acceptedAnswer: { "@type": "Answer", text: p.resposta } })),
        }}
      />
      <section className="site-faixa site-g" aria-labelledby="perguntas-titulo">
        <div className="site-in site-duas">
          <div>
            <h1 id="perguntas-titulo" className="site-titulo-pagina">
              {c.titulo}
            </h1>
            <p className="site-apoio" style={{ marginTop: "0.75rem" }}>
              {c.apoio}
            </p>
            <p style={{ marginTop: "1.125rem" }}>
              <a className="site-botao" href={site.links.whatsapp} target="_blank" rel="noopener noreferrer">
                Chamar no WhatsApp
              </a>
            </p>
          </div>
          <div className="site-faq">
            {c.perguntas.map((p, i) => (
              <details key={i} open={i === 0}>
                <summary>{p.pergunta}</summary>
                <Paragrafos texto={p.resposta} />
              </details>
            ))}
          </div>
        </div>
      </section>
    </Casca>
  );
}

/** Texto de várias linhas do painel: linha em branco separa parágrafos; a quebra simples vira quebra de linha. */
export function Paragrafos({ texto, className, style }: { texto: string; className?: string; style?: CSSProperties }) {
  return (
    <>
      {texto.split(/\n\n+/).map((p, i) => (
        <p key={i} className={className} style={style}>
          {p.includes("\n")
            ? p.split("\n").map((linha, j) => (
                <span key={j}>
                  {j > 0 && <br />}
                  {linha}
                </span>
              ))
            : p}
        </p>
      ))}
    </>
  );
}
