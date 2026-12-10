import type { ConteudoDe } from "@erp/dominio/site-cms";
import { Casca } from "../../casca";
import type { Site } from "../site";
import { Paragrafos } from "./Perguntas";

/** Política de privacidade (E25.1; no painel desde a E25.4). O e-mail do responsável é o dos Dados da casa. */
export function PaginaPrivacidade({ site, c }: { site: Site; c: ConteudoDe<"privacidade"> }) {
  return (
    <Casca site={site}>
      <section className="site-faixa site-g" aria-labelledby="privacidade-titulo">
        <div className="site-in site-texto">
          <h1 id="privacidade-titulo" className="site-titulo-pagina">
            {c.titulo}
          </h1>
          {c.aviso && <p className="site-aviso">{c.aviso}</p>}
          <Paragrafos texto={c.introducao} />
          {c.secoes.map((s, i) => (
            <section key={i}>
              <h2>{s.titulo}</h2>
              {s.paragrafos.map((p, j) => (
                <Paragrafos key={j} texto={p} />
              ))}
            </section>
          ))}
          <h2>{c.contato.titulo}</h2>
          <p>
            {c.contato.quem}: <a href={`mailto:${site.geral.email}`}>{site.geral.email}</a>.
          </p>
        </div>
      </section>
    </Casca>
  );
}
