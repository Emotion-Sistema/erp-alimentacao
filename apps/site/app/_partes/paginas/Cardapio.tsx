import { Casca } from "../../casca";
import {
  BarraDoCardapio,
  CardapioForaDoAr,
  CartaoDoProduto,
  FaixaDaCasa,
  LinhaDoProduto,
  categoriasVisiveis,
  filtrar,
  foraDoHorario,
  fotoDaCategoria,
  fraseDaCategoria,
  linkDaCategoria,
  maisPedidos,
  naOrdemDoTurno,
  situacaoDa,
} from "../cardapio";
import { ENDERECO_DO_SITE } from "../endereco-do-site";
import { FotoDoPainel } from "../Foto";
import type { Site } from "../site";
import { destaquesDaCasa, type VitrineDoSite } from "../vitrine-do-site";
import type { CategoriaDaVitrine } from "../vitrine";

/** Dados para o Google: o cardápio (schema.org Menu). Preço só com a chave do Cardápio ligada. */
function dadosDoCardapio(v: VitrineDoSite, nome: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Menu",
    name: `Cardápio ${nome}`,
    url: `${ENDERECO_DO_SITE}/cardapio`,
    inLanguage: "pt-BR",
    hasMenuSection: v.categorias
      .filter((c) => v.produtos.some((p) => p.categoria === c.slug))
      .map((c) => ({
        "@type": "MenuSection",
        name: c.nome,
        url: `${ENDERECO_DO_SITE}${linkDaCategoria(c.slug)}`,
        hasMenuItem: v.produtos
          .filter((p) => p.categoria === c.slug)
          .map((p) => {
            const preco = v.precos.cardapio.get(p.slug);
            return {
              "@type": "MenuItem",
              name: p.nome,
              ...(p.descricao ? { description: p.descricao } : {}),
              ...(preco && !preco.aPartirDe ? { offers: { "@type": "Offer", price: (preco.centavos / 100).toFixed(2), priceCurrency: "BRL" } } : {}),
            };
          }),
      })),
  };
}

/**
 * Entrada do Cardápio (E25.2; textos, fotos, destaques e escondidos no painel desde a E25.5). Os produtos, as
 * categorias, o que acabou e o horário vêm do sistema (vitrine do banco); o painel só escolhe como mostrar.
 */
export function PaginaCardapio({ site, v, busca = "", filtros = [] }: { site: Site; v: VitrineDoSite | null; busca?: string; filtros?: string[] }) {
  if (!v)
    return (
      <Casca site={site} atual="/cardapio">
        <section className="site-g site-cab-cardapio">
          <div className="site-in">
            <h1 className="site-titulo-pagina">Cardápio</h1>
            <CardapioForaDoAr />
          </div>
        </section>
      </Casca>
    );
  const situacao = situacaoDa(v);
  const turno = situacao.turno;
  const visiveis = categoriasVisiveis(v, turno);
  const ordenadas = naOrdemDoTurno(v, visiveis, turno);
  const procurando = busca.trim() !== "" || filtros.length > 0;
  const t = v.textos.turnos[turno];
  const grandes = ordenadas.slice(0, 3);
  const resto = ordenadas.slice(3);
  const destaque = visiveis.find((c) => c.slug === t.categoria) ?? ordenadas[0];
  const podeVer = new Set(visiveis.map((c) => c.slug));
  const destaques = destaquesDaCasa(v).filter((p) => podeVer.has(p.categoria) && !p.acabou).slice(0, 6);
  // "Hoje no almoço" (S2): os pratos escolhidos na gestão, de manhã (para planejar) e no almoço.
  const hojeNoAlmoco = turno === "manha" || turno === "almoco" ? v.hojeNoAlmoco : [];
  return (
    <Casca site={site} atual="/cardapio">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(dadosDoCardapio(v, site.geral.nome)).replace(/</g, "\\u003c") }} />
      <section className="site-g site-cab-cardapio">
        <div className="site-in">
          <FaixaDaCasa situacao={situacao} />
          <h1 className="site-titulo-pagina">Cardápio</h1>
          <p className="site-apoio">Toque num produto para ver o que vai nele.</p>
        </div>
      </section>
      <div className="site-g">
        <div className="site-in">
          <BarraDoCardapio vitrine={v} visiveis={ordenadas} busca={busca} filtros={filtros} />
        </div>
      </div>
      <section className="site-g site-cardapio" aria-label={procurando ? "Resultado da busca" : "Agora no cardápio"}>
        <div className="site-in">
          {procurando ? (
            <Resultado v={v} busca={busca} filtros={filtros} ordenadas={ordenadas} situacao={situacao} />
          ) : (
            <>
              <div className="site-turno" data-testid="faixa-do-turno" data-turno={turno}>
                <FotoDoPainel foto={{ ...v.foto(t.foto), alt: "" }} acima />
                <div className="site-turno__texto">
                  <p className="site-turno__saudacao">{t.saudacao}</p>
                  <h2 className="site-h2">{t.titulo}</h2>
                  <p className="site-apoio">{t.texto}</p>
                  {destaque && (
                    <a className="site-botao" href={linkDaCategoria(destaque.slug)}>
                      {destaque.slug === t.categoria ? t.botao : `Ver ${destaque.nome}`}
                    </a>
                  )}
                </div>
              </div>
              {hojeNoAlmoco.length > 0 && (
                <>
                  <h2 className="site-h2 site-tit-entrada">Hoje no almoço</h2>
                  <div className="site-trilho" data-testid="hoje-no-almoco">
                    {hojeNoAlmoco.map((p) => (
                      <CartaoDoProduto key={p.slug} vitrine={v} produto={p} pagina="cardapio" agora={turno === "almoco"} />
                    ))}
                  </div>
                </>
              )}
              <h2 className="site-h2 site-tit-entrada">{t.maisPedidos}</h2>
              <div className="site-trilho" data-testid="mais-pedidos">
                {maisPedidos(v, turno, visiveis).map((p) => (
                  <CartaoDoProduto key={p.slug} vitrine={v} produto={p} pagina="cardapio" />
                ))}
              </div>
              {destaques.length > 0 && (
                <>
                  <h2 className="site-h2 site-tit-entrada">Destaques da casa</h2>
                  <div className="site-trilho" data-testid="destaques-da-casa">
                    {destaques.map((p) => (
                      <CartaoDoProduto key={p.slug} vitrine={v} produto={p} pagina="cardapio" />
                    ))}
                  </div>
                </>
              )}
              <h2 className="site-h2 site-tit-entrada">{t.tituloDasCategorias}</h2>
              <div className="site-portas-top" data-testid="portas-do-turno">
                {grandes.map((c) => {
                  const f = fotoDaCategoria(v, c);
                  return (
                    <a key={c.slug} className="site-porta site-porta--grande" href={linkDaCategoria(c.slug)}>
                      <img src={f.src} alt="" width={f.largura} height={f.altura} loading="lazy" />
                      <span className="site-porta__texto">
                        {turno !== "fechado" && <em className="site-tag-agora">Agora</em>}
                        <b>{c.nome}</b>
                        <small>{fraseDaCategoria(v, c)}</small>
                      </span>
                    </a>
                  );
                })}
              </div>
              {resto.length > 0 && (
                <>
                  <h2 className="site-h2 site-tit-entrada">Mais do cardápio</h2>
                  <div className="site-portas" data-testid="mais-do-cardapio">
                    {resto.map((c) => {
                      const f = fotoDaCategoria(v, c);
                      const n = v.produtos.filter((p) => p.categoria === c.slug).length;
                      return (
                        <a key={c.slug} className="site-porta" href={linkDaCategoria(c.slug)}>
                          <img src={f.src} alt="" width={f.largura} height={f.altura} loading="lazy" />
                          <span className="site-porta__texto">
                            <b>{c.nome}</b>
                            <small>{n === 1 ? "1 opção" : `${n} opções`}</small>
                          </span>
                        </a>
                      );
                    })}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </section>
    </Casca>
  );
}

function Resultado({ v, busca, filtros, ordenadas, situacao }: { v: VitrineDoSite; busca: string; filtros: string[]; ordenadas: CategoriaDaVitrine[]; situacao: ReturnType<typeof situacaoDa> }) {
  const secoes = ordenadas
    .map((c) => ({ c, itens: filtrar(v.produtos.filter((p) => p.categoria === c.slug), busca, filtros) }))
    .filter((s) => s.itens.length > 0);
  if (!secoes.length) return <p className="site-apoio site-nada">Nada encontrado. Tente outra palavra ou tire um filtro.</p>;
  return (
    <div data-testid="resultado-da-busca">
      {secoes.map((s) => (
        <section key={s.c.slug} className="site-sec" aria-labelledby={`sec-${s.c.slug}`}>
          <h2 id={`sec-${s.c.slug}`}>{s.c.nome}</h2>
          <div className="site-lista">
            {s.itens.map((p) => (
              <LinhaDoProduto key={p.slug} vitrine={v} produto={p} fora={foraDoHorario(s.c, situacao)} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
