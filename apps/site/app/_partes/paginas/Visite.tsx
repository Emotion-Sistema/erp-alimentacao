import type { ConteudoDe } from "@erp/dominio/site-cms";
import { Casca } from "../../casca";
import { SEMANA, horarioDoDia } from "../../conteudo";
import { DadosEstruturados } from "../DadosEstruturados";
import { FotoDoPainel } from "../Foto";
import { IconeDoSite } from "../Icones";
import type { DiaDoHorario } from "../agora";
import type { Site } from "../site";

/** Visite (E25.1; textos e fotos no painel desde a E25.4). Endereço e contatos: Dados da casa; horário: conteudo.ts. */
export function PaginaVisite({ site, c, horarios }: { site: Site; c: ConteudoDe<"visite">; horarios?: readonly DiaDoHorario[] }) {
  const e = site.geral.endereco;
  return (
    <Casca site={site} atual="/visite">
      <DadosEstruturados site={site} horarios={horarios} />
      <section className="site-faixa site-g" aria-labelledby="visite-titulo">
        <div className="site-in site-lado" style={{ alignItems: "start" }}>
          <div>
            <h1 id="visite-titulo" className="site-titulo-pagina">
              {c.titulo}
            </h1>
            <address style={{ fontStyle: "normal", fontSize: "1.1875rem", margin: "0.875rem 0 0.375rem" }}>
              {e.rua}, {e.bairro}
              <br />
              {e.cidade} ({e.estado}), CEP {e.cep}
            </address>
            <div className="site-acoes" style={{ marginTop: "1.125rem" }}>
              <a className="site-botao" href={site.links.mapa} target="_blank" rel="noopener noreferrer">
                Ver no mapa
              </a>
              <a className="site-botao site-botao--contorno" href={site.links.whatsapp} target="_blank" rel="noopener noreferrer">
                Chamar no WhatsApp
              </a>
            </div>
            <h2 style={{ fontSize: "1.625rem", margin: "1.75rem 0 0.625rem" }}>Horário</h2>
            <dl className="site-horarios">
              {SEMANA.map((d) => (
                <div key={d.codigo} style={{ display: "contents" }}>
                  <dt>{d.nome}</dt>
                  <dd>{horarioDoDia(d)}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="site-mapa">
            <div>
              <IconeDoSite nome="pino" />
              <b>Mapa do Google</b>
              <br />
              O mapa só abre quando você toca, numa nova aba. Nada do Google carrega nesta página.
              <br />
              <a className="site-botao" href={site.links.mapa} target="_blank" rel="noopener noreferrer">
                Abrir o mapa
              </a>
            </div>
          </div>
        </div>
      </section>

      <section className="site-faixa site-g site-creme" aria-labelledby="antes-titulo">
        <div className="site-in">
          <h2 id="antes-titulo" className="site-h2" style={{ marginBottom: "1.25rem" }}>
            Antes de vir
          </h2>
          <div className="site-cartoes">
            {c.antesDeVir.map((x, i) => (
              <div key={i}>
                <h3>{x.titulo}</h3>
                <p>{x.texto}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {c.espaco.length > 0 && (
        <section className="site-faixa site-g" aria-labelledby="espaco-titulo">
          <div className="site-in">
            <h2 id="espaco-titulo" className="site-h2" style={{ marginBottom: "1.25rem" }}>
              O espaço
            </h2>
            <ul className="site-galeria">
              {c.espaco.map((g, i) => (
                <li key={i}>
                  <figure>
                    <FotoDoPainel foto={site.foto(g.foto)} />
                    {g.legenda && <figcaption>{g.legenda}</figcaption>}
                  </figure>
                </li>
              ))}
            </ul>
            <p style={{ marginTop: "1.125rem" }}>
              <a className="site-botao site-botao--contorno" href="/para-empresas">
                Fazer um evento aqui
              </a>
            </p>
          </div>
        </section>
      )}
    </Casca>
  );
}
