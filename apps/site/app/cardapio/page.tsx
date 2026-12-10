import { connection } from "next/server";
import { DESCRICOES, TITULO_DO_TURNO, TURNOS, FRASE_DA_CATEGORIA } from "../conteudo";
import { Casca } from "../casca";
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
  linkDaCategoria,
  maisPedidos,
  naOrdemDoTurno,
  situacaoDa,
} from "../_partes/cardapio";
import { Foto } from "../_partes/Foto";
import { metadados } from "../_partes/metadados";
import { ENDERECO_DO_SITE } from "../_partes/endereco-do-site";
import { siteDaVisita } from "../_partes/site";
import { lerVitrine, type Vitrine } from "../_partes/vitrine";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  return metadados({ site, titulo: "Cardápio", descricao: site.marcas(DESCRICOES.cardapio), caminho: "/cardapio", imagem: "cardapio" });
}

/** Dados para o Google: o cardápio (schema.org Menu). Preço só com a chave do Cardápio ligada. */
function dadosDoCardapio(v: Vitrine, nome: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Menu",
    name: `Cardápio ${nome}`,
    url: `${ENDERECO_DO_SITE}/cardapio`,
    inLanguage: "pt-BR",
    hasMenuSection: v.categorias.map((c) => ({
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

type Busca = { busca?: string | string[]; filtro?: string | string[] };
const lista = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

export default async function Cardapio({ searchParams }: { searchParams: Promise<Busca> }) {
  await connection();
  const sp = await searchParams;
  const busca = (lista(sp.busca)[0] ?? "").slice(0, 60);
  const filtros = lista(sp.filtro).filter((f) => ["vegetariano", "sem-gluten", "sem-lactose"].includes(f));
  const [site, v] = await Promise.all([siteDaVisita(), lerVitrine()]);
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
  const ordenadas = naOrdemDoTurno(visiveis, turno);
  const procurando = busca.trim() !== "" || filtros.length > 0;
  const t = TURNOS[turno];
  const grandes = ordenadas.slice(0, 3);
  const resto = ordenadas.slice(3);
  const destaque = visiveis.find((c) => c.slug === t.categoria) ?? ordenadas[0];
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
                <Foto nome={t.foto} alt="" acima />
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
              <h2 className="site-h2 site-tit-entrada">{t.maisPedidos}</h2>
              <div className="site-trilho" data-testid="mais-pedidos">
                {maisPedidos(v, turno, visiveis).map((p) => (
                  <CartaoDoProduto key={p.slug} vitrine={v} produto={p} pagina="cardapio" />
                ))}
              </div>
              <h2 className="site-h2 site-tit-entrada">{TITULO_DO_TURNO[turno]}</h2>
              <div className="site-portas-top" data-testid="portas-do-turno">
                {grandes.map((c) => {
                  const f = fotoDaCategoria(v, c);
                  return (
                    <a key={c.slug} className="site-porta site-porta--grande" href={linkDaCategoria(c.slug)}>
                      <img src={f.src} alt="" width={f.largura} height={f.altura} loading="lazy" />
                      <span className="site-porta__texto">
                        {turno !== "fechado" && <em className="site-tag-agora">Agora</em>}
                        <b>{c.nome}</b>
                        <small>{FRASE_DA_CATEGORIA[c.slug] ?? c.descricao ?? ""}</small>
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

function Resultado({ v, busca, filtros, ordenadas, situacao }: { v: Vitrine; busca: string; filtros: string[]; ordenadas: Vitrine["categorias"]; situacao: ReturnType<typeof situacaoDa> }) {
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
