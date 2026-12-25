import type { CSSProperties } from "react";
import type { ConteudoDe } from "@erp/dominio/site-cms";
import { Casca } from "../../casca";
import { FotoDoPainel } from "../Foto";
import type { Site } from "../site";
import { Paragrafos } from "./Perguntas";

/** A nota pequena embaixo do texto que ainda tem o selo de provisório no painel. Some quando o selo sai. */
export function NotaProvisoria({ site, chave, secoes, style }: { site: Site; chave: string; secoes: string[]; style?: CSSProperties }) {
  return site.provisoria(chave, ...secoes) ? (
    <p className="site-nota" style={style} data-testid="nota-provisoria">
      Texto provisório.
    </p>
  ) : null;
}

/**
 * Um valor da casa. "Título: texto" (o formato da cultura oficial) mostra o título em negrito e o resto normal; sem os
 * dois-pontos, o valor sai inteiro, como antes.
 */
export function Valor({ texto }: { texto: string }) {
  const i = texto.indexOf(": ");
  if (i <= 0) return <>{texto}</>;
  return (
    <>
      <strong>{texto.slice(0, i + 1)}</strong> {texto.slice(i + 2)}
    </>
  );
}

/**
 * Quem somos (painel desde a E25.5): abertura, história com a linha do tempo, missão, visão e valores. O que ainda
 * depende do dono (abertura, história) fica com o selo de provisório no painel e com a nota "Texto provisório." aqui; a
 * missão, a visão e os valores são os oficiais desde a migração 0119 (cerebro/empresa/cultura.md). A equipe (E25.6) vem
 * do cadastro de funcionários, só de quem autorizou o uso da imagem.
 */
export function PaginaQuemSomos({ site, c }: { site: Site; c: ConteudoDe<"quem-somos"> }) {
  return (
    <Casca site={site} atual="/quem-somos">
      <section className="site-g" aria-labelledby="quem-titulo">
        <div className="site-in site-hero">
          <div>
            <h1 id="quem-titulo" className="site-titulo-pagina">
              {c.abertura.titulo}
            </h1>
            <Paragrafos texto={c.abertura.texto} className="site-hero__texto" />
            <NotaProvisoria site={site} chave="quem-somos" secoes={["abertura"]} />
          </div>
          <div className="site-mosaico">
            {c.fotos.map((f, i) => (
              <FotoDoPainel key={i} foto={site.foto(f.foto)} acima />
            ))}
          </div>
        </div>
      </section>

      <section className="site-faixa site-g site-creme" aria-labelledby="historia-titulo">
        <div className="site-in">
          <h2 id="historia-titulo" className="site-h2" style={{ marginBottom: "0.75rem" }}>
            Nossa história
          </h2>
          <div style={{ maxWidth: "46rem" }}>
            <Paragrafos texto={c.historia.resumo} className="site-apoio" style={{ marginBottom: "1rem" }} />
          </div>
          {c.historia.marcos.length > 0 && (
            <ol className="site-marcos" data-testid="linha-do-tempo">
              {c.historia.marcos.map((m, i) => (
                <li key={i}>
                  <b>{m.ano}</b>
                  <span>{m.texto}</span>
                </li>
              ))}
            </ol>
          )}
          <NotaProvisoria site={site} chave="quem-somos" secoes={["historia"]} style={{ marginTop: "0.75rem" }} />
        </div>
      </section>

      <section className="site-faixa site-g" aria-label="Missão, visão e valores">
        {/* Missão e visão lado a lado (uma embaixo da outra no celular); os valores embaixo, na largura toda. */}
        <div className="site-in site-cartoes site-cartoes--dois site-lado--topo">
          <div>
            <h2>Missão</h2>
            <Paragrafos texto={c.missao} />
          </div>
          <div>
            <h2>Visão</h2>
            <Paragrafos texto={c.visao} />
          </div>
        </div>
        <div className="site-in site-cartoes site-cartoes--um" style={{ marginTop: "1rem" }}>
          <div>
            <h2>Valores</h2>
            <ul className="site-lista-de-valores">
              {c.valores.map((v, i) => (
                <li key={i}>
                  <Valor texto={v} />
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="site-in">
          <NotaProvisoria site={site} chave="quem-somos" secoes={["missao", "visao", "valores"]} style={{ marginTop: "0.75rem" }} />
        </div>
      </section>

      {/* Nossa equipe (E25.6): só quem autorizou o uso da imagem, com o nome que escolheu, a função e a foto que aprovou. */}
      {site.equipe.length > 0 && (
        <section className="site-faixa site-g site-creme" aria-labelledby="equipe-titulo" data-testid="nossa-equipe">
          <div className="site-in">
            <h2 id="equipe-titulo" className="site-h2" style={{ marginBottom: "1.125rem" }}>
              Nossa equipe
            </h2>
            <ul className="site-equipe">
              {site.equipe.map((m, i) => (
                <li key={i} className="site-equipe__pessoa" data-testid="pessoa-da-equipe">
                  <FotoDoPainel foto={m.foto} className="site-equipe__foto" />
                  <b>{m.nome}</b>
                  <span>{m.funcao}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
    </Casca>
  );
}
