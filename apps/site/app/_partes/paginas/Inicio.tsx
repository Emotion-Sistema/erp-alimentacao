import type { ConteudoDe } from "@erp/dominio/site-cms";
import { Casca, HorarioResumido } from "../../casca";
import { CATEGORIA_DOS_MOMENTOS, HISTORIA, ICONES_DOS_SERVICOS, LUGARES_NO_SALAO, NOTA_DE_TEXTO_PROVISORIO, TURNOS, VALORES_DA_CASA } from "../../conteudo";
import { CartaoDoProduto, FaixaDaCasa, categoriasVisiveis, linkDaCategoria, maisPedidos, situacaoDa } from "../cardapio";
import { DadosEstruturados } from "../DadosEstruturados";
import { Foto, FotoDoPainel } from "../Foto";
import { IconeDoSite } from "../Icones";
import type { Site } from "../site";
import type { Vitrine } from "../vitrine";
import { Paragrafos } from "./Perguntas";

/**
 * Início institucional (protótipo v20; textos e fotos no painel desde a E25.4). "Aberto agora", o turno e "Agora na
 * casa" vêm da vitrine do banco (E25.2); a história e os valores ainda vêm de conteudo.ts (vão ao painel na E25.5).
 */
export function PaginaInicial({ site, c, empresas, v }: { site: Site; c: ConteudoDe<"inicio">; empresas: ConteudoDe<"para-empresas"> | null; v: Vitrine | null }) {
  const g = site.geral;
  const situacao = v ? situacaoDa(v) : null;
  const visiveis = v && situacao ? categoriasVisiveis(v, situacao.turno) : [];
  const agoraNaCasa = v && situacao ? maisPedidos(v, situacao.turno, visiveis) : [];
  return (
    <Casca site={site} atual="/">
      <DadosEstruturados site={site} />
      {situacao && (
        <div className="site-g site-status-faixa">
          <div className="site-in">
            <FaixaDaCasa situacao={situacao} />
          </div>
        </div>
      )}

      {/* Abertura escura */}
      <section className="site-abre site-g" aria-labelledby="abre-titulo">
        <div className="site-in site-abre__grade">
          <div>
            <p className="site-abre__selo">
              {g.endereco.cidade} · desde {g.ano}
            </p>
            <h1 id="abre-titulo">{c.abertura.titulo}</h1>
            <Paragrafos texto={c.abertura.texto} className="site-abre__texto" />
            <div className="site-acoes">
              <a className="site-botao site-botao--ambar" href="/cardapio">
                Ver cardápio
              </a>
              <a className="site-botao site-botao--claro" href="#historia">
                Conheça a casa
              </a>
            </div>
          </div>
          <div className="site-abre__fotos">
            {c.fotosDaAbertura.map((f, i) => (
              <figure key={i}>
                <FotoDoPainel foto={site.foto(f.foto)} acima />
                {f.legenda && <figcaption>{f.legenda}</figcaption>}
              </figure>
            ))}
          </div>
        </div>
        <dl className="site-in site-numeros">
          <div>
            <dt>{g.ano}</dt>
            <dd>abrimos as portas</dd>
          </div>
          <div>
            <dt>{LUGARES_NO_SALAO}</dt>
            <dd>lugares no salão</dd>
          </div>
          <div>
            <dt>3</dt>
            <dd>momentos: café, almoço e noite</dd>
          </div>
        </dl>
      </section>

      {/* Um dia na casa */}
      <section className="site-faixa site-g" aria-labelledby="dia-titulo">
        <div className="site-in">
          <p className="site-sobre">Um dia na {g.nome}</p>
          <h2 id="dia-titulo" className="site-h2" style={{ marginBottom: "1.375rem" }}>
            Do primeiro café ao último hambúrguer
          </h2>
          <div className="site-dia">
            {c.momentos.map((m, i) => {
              const ligacao = CATEGORIA_DOS_MOMENTOS[i];
              // Leva à categoria quando ela está no cardápio agora; senão, ao cardápio.
              const href = ligacao && visiveis.some((x) => x.slug === ligacao.categoria) ? linkDaCategoria(ligacao.categoria) : "/cardapio";
              const agora = !!ligacao && !!situacao && ligacao.turnos.includes(situacao.turno);
              return (
                <a key={i} className="site-dia__cartao" href={href}>
                  <FotoDoPainel foto={site.foto(m.foto)} />
                  <div className="site-dia__texto">
                    {agora && (
                      <span className="site-tag-agora" data-testid="selo-agora">
                        Agora
                      </span>
                    )}
                    <span className="site-dia__hora">{m.horario}</span>
                    <h3>{m.titulo}</h3>
                    <p className="site-apoio">{m.texto}</p>
                    <span className="site-dia__link">
                      {m.link} <span aria-hidden="true">→</span>
                    </span>
                  </div>
                </a>
              );
            })}
          </div>
        </div>
      </section>

      {/* Agora na casa (E25.2): 3 produtos do turno, da vitrine. */}
      {v && agoraNaCasa.length > 0 && (
        <section className="site-faixa site-g" aria-labelledby="agora-titulo" data-testid="agora-na-casa">
          <div className="site-in">
            <div className="site-topo-secao">
              <div>
                <p className="site-sobre">Agora na casa</p>
                <h2 id="agora-titulo" className="site-h2">
                  {TURNOS[situacao!.turno].maisPedidos}
                </h2>
              </div>
              <a className="site-botao site-botao--contorno" href="/cardapio">
                Ver o cardápio
              </a>
            </div>
            <div className="site-trilho">
              {agoraNaCasa.map((p) => (
                <CartaoDoProduto key={p.slug} vitrine={v} produto={p} pagina="inicio" agora={situacao!.turno !== "fechado"} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Nossa história (conteudo.ts; vai ao painel na E25.5) */}
      <section id="historia" className="site-faixa site-g" aria-labelledby="historia-titulo" style={{ scrollMarginTop: "1rem" }}>
        <div className="site-in site-historia">
          <div className="site-historia__fotos">
            <Foto nome="cafe-2" alt="Pão de queijo e café com chantili" />
            <Foto nome="picanha-executivo" alt="Prato executivo de picanha com arroz e batatas" />
          </div>
          <div>
            <p className="site-sobre">Nossa história</p>
            <h2 id="historia-titulo" className="site-h2">
              {site.marcas(HISTORIA.titulo)}
            </h2>
            <p className="site-apoio" style={{ margin: "0.75rem 0 1.125rem" }}>
              {site.marcas(HISTORIA.resumo)}
            </p>
            <dl className="site-valores">
              {VALORES_DA_CASA.map((x) => (
                <div key={x.titulo}>
                  <dt>{x.titulo}</dt>
                  <dd>{x.texto}</dd>
                </div>
              ))}
            </dl>
            <p style={{ marginTop: "1.25rem" }}>
              <a className="site-botao site-botao--contorno" href="/quem-somos">
                Nossa história completa
              </a>
            </p>
            <p className="site-nota" style={{ marginTop: "0.625rem" }}>
              {NOTA_DE_TEXTO_PROVISORIO}
            </p>
          </div>
        </div>
      </section>

      {/* Sorvetes 60 Sabores */}
      <section className="site-faixa site-g" aria-labelledby="sorvetes-titulo">
        <div className="site-in site-sessenta">
          <div className="site-lado">
            <div>
              <h2 id="sorvetes-titulo" className="site-h2">
                Sorvetes 60 Sabores
              </h2>
              <Paragrafos texto={c.sessentaSabores.texto} className="site-apoio" style={{ margin: "0.625rem 0 0.875rem" }} />
            </div>
            <ul className="site-galeria site-galeria--2">
              {c.sessentaSabores.fotos.map((f, i) => (
                <li key={i}>
                  <figure>
                    <FotoDoPainel foto={site.foto(f.foto)} />
                    {f.legenda && <figcaption>{f.legenda}</figcaption>}
                  </figure>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Para empresas */}
      <section className="site-faixa site-g site-creme" aria-labelledby="empresas-titulo">
        <div className="site-in site-lado">
          <div>
            <h2 id="empresas-titulo" className="site-h2" style={{ marginBottom: "0.75rem" }}>
              Para empresas
            </h2>
            <Paragrafos texto={c.paraEmpresas.texto} className="site-apoio" />
            <p style={{ marginTop: "1.125rem" }}>
              <a className="site-botao" href="/para-empresas">
                Conhecer as opções
              </a>
            </p>
          </div>
          {empresas && (
            <ul className="site-servicos">
              {empresas.servicos.map((s, i) => (
                <li key={i} className="site-servico">
                  <span className="site-icone">
                    <IconeDoSite nome={ICONES_DOS_SERVICOS[i] ?? "cafe"} />
                  </span>
                  <div>
                    <b>{s.titulo}</b>
                    <span>{s.texto}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Instagram */}
      {c.instagram.length > 0 && (
        <section className="site-faixa site-g" aria-labelledby="insta-titulo">
          <div className="site-in">
            <div className="site-topo-secao">
              <div>
                <p className="site-sobre">@{g.instagram}</p>
                <h2 id="insta-titulo" className="site-h2">
                  Siga no Instagram
                </h2>
              </div>
              <a className="site-botao site-botao--contorno" href={site.links.instagram} target="_blank" rel="noopener noreferrer">
                Seguir
              </a>
            </div>
            <ul className="site-insta">
              {c.instagram.map((f, i) => (
                <li key={i}>
                  <FotoDoPainel foto={site.foto(f.foto)} />
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* Venha nos visitar */}
      <section className="site-faixa site-g site-cinza" aria-labelledby="visitar-titulo">
        <div className="site-in site-lado">
          <div>
            <h2 id="visitar-titulo" className="site-h2">
              Venha nos visitar
            </h2>
            <p style={{ margin: "0.75rem 0 0.5rem" }}>
              {g.endereco.rua}, {g.endereco.bairro}, {g.endereco.cidade}
            </p>
            <HorarioResumido />
            <div className="site-acoes" style={{ marginTop: "1.125rem" }}>
              <a className="site-botao site-botao--contorno" href="/visite">
                Como chegar
              </a>
              <a className="site-botao site-botao--contorno" href={site.links.whatsapp} target="_blank" rel="noopener noreferrer">
                Chamar no WhatsApp
              </a>
            </div>
          </div>
          {c.visitar.length > 0 && (
            <ul className="site-galeria site-galeria--3">
              {c.visitar.map((f, i) => (
                <li key={i}>
                  <figure>
                    <FotoDoPainel foto={site.foto(f.foto)} />
                    {f.legenda && <figcaption>{f.legenda}</figcaption>}
                  </figure>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </Casca>
  );
}
