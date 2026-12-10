import type { ConteudoDe } from "@erp/dominio/site-cms";
import { Casca } from "../../casca";
import { FotoDoPainel } from "../Foto";
import type { Site } from "../site";
import { Paragrafos } from "./Perguntas";

type Bloco = ConteudoDe<"livre">["blocos"][number];

/** Link de fora (https://) abre em nova aba, sem levar quem abriu. */
const deFora = (link: string) => (link.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {});

function TituloDoBloco({ titulo, id }: { titulo: string; id: string }) {
  return titulo ? (
    <h2 id={id} className="site-h2" style={{ marginBottom: "1rem" }}>
      {titulo}
    </h2>
  ) : null;
}

function UmBloco({ site, b, i }: { site: Site; b: Bloco; i: number }) {
  const id = `bloco-${i + 1}`;
  const comTitulo = "titulo" in b && b.titulo ? { "aria-labelledby": id } : { "aria-label": `Parte ${i + 1} da página` };
  const faixa = `site-faixa site-g${i % 2 === 1 ? " site-creme" : ""}`;
  switch (b.tipo) {
    case "texto":
      return (
        <section className={faixa} {...comTitulo}>
          <div className="site-in site-texto">
            <TituloDoBloco titulo={b.titulo} id={id} />
            <Paragrafos texto={b.texto} />
          </div>
        </section>
      );
    case "foto":
      return (
        <section className={faixa} aria-label={b.legenda || `Foto ${i + 1}`}>
          <div className="site-in">
            <figure className="site-livre-foto">
              <FotoDoPainel foto={site.foto(b.foto)} acima={i === 0} />
              {b.legenda && <figcaption>{b.legenda}</figcaption>}
            </figure>
          </div>
        </section>
      );
    case "galeria":
      return (
        <section className={faixa} {...comTitulo}>
          <div className="site-in">
            <TituloDoBloco titulo={b.titulo} id={id} />
            <ul className="site-galeria">
              {b.fotos.map((f, j) => (
                <li key={j}>
                  <figure>
                    <FotoDoPainel foto={site.foto(f.foto)} />
                    {f.legenda && <figcaption>{f.legenda}</figcaption>}
                  </figure>
                </li>
              ))}
            </ul>
          </div>
        </section>
      );
    case "cartoes":
      return (
        <section className={faixa} {...comTitulo}>
          <div className="site-in">
            <TituloDoBloco titulo={b.titulo} id={id} />
            <div className="site-cartoes">
              {b.cartoes.map((c, j) => (
                <div key={j}>
                  <h3>{c.titulo}</h3>
                  <Paragrafos texto={c.texto} />
                </div>
              ))}
            </div>
          </div>
        </section>
      );
    case "perguntas":
      return (
        <section className={faixa} {...comTitulo}>
          <div className="site-in">
            <TituloDoBloco titulo={b.titulo} id={id} />
            <div className="site-faq">
              {b.perguntas.map((p, j) => (
                <details key={j} open={j === 0}>
                  <summary>{p.pergunta}</summary>
                  <Paragrafos texto={p.resposta} />
                </details>
              ))}
            </div>
          </div>
        </section>
      );
    case "botao":
      return (
        <section className="site-faixa site-g site-livre-botao" aria-label={b.texto}>
          <div className="site-in">
            <a className="site-botao" href={b.link} {...deFora(b.link)}>
              {b.texto}
            </a>
          </div>
        </section>
      );
  }
}

/** Página livre do painel (E25.4): título e blocos, de cima para baixo, nas peças do site (protótipo v20). */
export function PaginaLivre({ site, c, endereco }: { site: Site; c: ConteudoDe<"livre">; endereco: string }) {
  return (
    <Casca site={site} atual={endereco}>
      <section className="site-g" aria-labelledby="livre-titulo">
        <div className="site-in site-livre-topo">
          <h1 id="livre-titulo" className="site-titulo-pagina">
            {c.titulo}
          </h1>
        </div>
      </section>
      {c.blocos.map((b, i) => (
        <UmBloco key={i} site={site} b={b} i={i} />
      ))}
    </Casca>
  );
}
