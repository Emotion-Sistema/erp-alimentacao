import type { ConteudoDe } from "@erp/dominio/site-cms";
import { Casca } from "../../casca";
import { FotoDoPainel } from "../Foto";
import type { EventoDaAgenda, Site } from "../site";
import { Paragrafos } from "./Perguntas";

const deFora = (link: string) => (link.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {});

/** "sábado, 19 de dezembro" (a data do painel é só o dia, sem hora: lida ao meio-dia em UTC, não muda de dia). */
export function diaPorExtenso(data: string): string {
  return new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${data}T12:00:00Z`));
}

/** Um evento da agenda (página Agenda e faixa "Na agenda" do Início). */
export function CartaoDoEvento({ site, e, titulo: Titulo = "h2" }: { site: Site; e: EventoDaAgenda; titulo?: "h2" | "h3" }) {
  return (
    <article className="site-evento" data-testid="evento">
      {e.foto && <FotoDoPainel foto={site.foto(e.foto)} className="site-evento__foto" />}
      <div className="site-evento__texto">
        <p className="site-evento__quando">
          <time dateTime={e.data}>{diaPorExtenso(e.data)}</time>
          {e.hora && <span>{e.hora}</span>}
        </p>
        <Titulo className="site-evento__titulo">{e.titulo}</Titulo>
        <Paragrafos texto={e.texto} className="site-apoio" />
        {e.link && (
          <a className="site-dia__link" href={e.link} {...deFora(e.link)}>
            Saiba mais <span aria-hidden="true">→</span>
          </a>
        )}
      </div>
    </article>
  );
}

/** Agenda da casa (S7, painel desde a E25.5): os eventos de hoje em diante; o que já passou sai sozinho. */
export function PaginaAgenda({ site, c }: { site: Site; c: ConteudoDe<"agenda"> }) {
  const eventos = site.agenda();
  return (
    <Casca site={site} atual="/agenda">
      <section className="site-faixa site-g" aria-labelledby="agenda-titulo">
        <div className="site-in site-livre-topo">
          <h1 id="agenda-titulo" className="site-titulo-pagina">
            {c.titulo}
          </h1>
          {c.apoio && <Paragrafos texto={c.apoio} className="site-apoio" />}
        </div>
        <div className="site-in">
          {eventos.length ? (
            <div className="site-agenda" data-testid="agenda">
              {eventos.map((e, i) => (
                <CartaoDoEvento key={i} site={site} e={e} />
              ))}
            </div>
          ) : (
            <p className="site-apoio site-nada" data-testid="agenda-vazia">
              Nenhum evento marcado agora. Siga a casa no Instagram para saber das novidades.
            </p>
          )}
        </div>
      </section>
    </Casca>
  );
}
