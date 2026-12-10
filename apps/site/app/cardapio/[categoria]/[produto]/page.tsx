import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { CATEGORIA_DO_ALMOCO } from "../../../conteudo";
import { Casca } from "../../../casca";
import { CardapioForaDoAr, FaixaDaCasa, FotoDoProduto, Preco, SelosDoProduto, foraDoHorario, linkDaCategoria, linkDaFoto, linkDoProduto, situacaoDa } from "../../../_partes/cardapio";
import { JsonLd, trilha } from "../../../_partes/DadosEstruturados";
import { ENDERECO_DO_SITE } from "../../../_partes/endereco-do-site";
import { metadados } from "../../../_partes/metadados";
import { siteDaVisita, type Site } from "../../../_partes/site";
import { lerVitrineDoSite, type ProdutoDoSite, type VitrineDoSite } from "../../../_partes/vitrine-do-site";

type Params = { params: Promise<{ categoria: string; produto: string }> };
const SLUG = /^[a-z0-9-]{1,80}$/;

/** O produto do endereço. Escondido só no site (painel): não existe para o site (404). */
async function achar(params: Params["params"], site: Site): Promise<{ v: VitrineDoSite; p: ProdutoDoSite } | null | "fora"> {
  const { categoria, produto } = await params;
  if (!SLUG.test(categoria) || !SLUG.test(produto)) return null;
  const v = await lerVitrineDoSite(site);
  if (!v) return "fora";
  const p = v.produtos.find((x) => x.slug === produto && x.categoria === categoria);
  return p ? { v, p } : null;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  await connection();
  const site = await siteDaVisita();
  const r = await achar(params, site);
  if (!r || r === "fora") return { title: "Cardápio", robots: { index: false } };
  const m = metadados({
    site,
    titulo: r.p.nome,
    descricao: r.p.descricao ?? `${r.p.nome} no cardápio da ${site.geral.nome}, com foto, ingredientes e alergênicos.`,
    caminho: linkDoProduto(r.p),
    imagem: "cardapio",
  });
  const foto = linkDaFoto(r.p);
  if (foto && m.openGraph) m.openGraph.images = [{ url: foto, width: r.p.foto!.largura, height: r.p.foto!.altura, alt: r.p.nome }];
  return m;
}

export default async function Produto({ params }: Params) {
  await connection();
  const site = await siteDaVisita();
  const r = await achar(params, site);
  if (r === null) notFound();
  if (r === "fora")
    return (
      <Casca site={site} atual="/cardapio">
        <section className="site-g site-cab-cardapio">
          <div className="site-in">
            <CardapioForaDoAr />
          </div>
        </section>
      </Casca>
    );
  const { v, p } = r;
  const c = v.categorias.find((x) => x.slug === p.categoria)!;
  const situacao = situacaoDa(v);
  const almocoFora = c.slug === CATEGORIA_DO_ALMOCO && situacao.turno !== "almoco";
  const a = p.alergenicos;
  const preco = v.precos.produto.get(p.slug);
  const dados = {
    "@context": "https://schema.org",
    "@type": "MenuItem",
    name: p.nome,
    ...(p.descricao ? { description: p.descricao } : {}),
    url: `${ENDERECO_DO_SITE}${linkDoProduto(p)}`,
    ...(linkDaFoto(p) ? { image: `${ENDERECO_DO_SITE}${linkDaFoto(p)}` } : {}),
    ...(preco && !preco.aPartirDe ? { offers: { "@type": "Offer", price: (preco.centavos / 100).toFixed(2), priceCurrency: "BRL" } } : {}),
    // Dieta (E25.7): o mesmo selo que a página mostra, calculado da ficha técnica.
    ...(p.vegetariano || p.semGluten || p.semLactose
      ? {
          suitableForDiet: [
            ...(p.vegetariano ? ["https://schema.org/VegetarianDiet"] : []),
            ...(p.semGluten ? ["https://schema.org/GlutenFreeDiet"] : []),
            ...(p.semLactose ? ["https://schema.org/LowLactoseDiet"] : []),
          ],
        }
      : {}),
  };
  const caminhoDoGoogle = trilha([
    { nome: "Início", caminho: "/" },
    { nome: "Cardápio", caminho: "/cardapio" },
    { nome: c.nome, caminho: linkDaCategoria(c.slug) },
    { nome: p.nome, caminho: linkDoProduto(p) },
  ]);
  return (
    <Casca site={site} atual="/cardapio">
      <JsonLd dados={dados} />
      <JsonLd dados={caminhoDoGoogle} />
      <div className="site-g site-cab-cardapio">
        <div className="site-in">
          <FaixaDaCasa situacao={situacao} />
          <a className="site-volta" href={linkDaCategoria(c.slug)}>
            <span aria-hidden="true">←</span> {c.nome}
          </a>
        </div>
      </div>
      <article className="site-g site-produto" aria-labelledby="produto-nome" data-testid="pagina-do-produto">
        <div className="site-in site-produto__grade">
          <FotoDoProduto produto={p} acima className="site-produto__foto" />
          <div className="site-produto__info">
            <SelosDoProduto produto={p} fora={almocoFora ? "Só no horário do almoço" : foraDoHorario(c, situacao)} />
            <h1 id="produto-nome" className="site-titulo-pagina">
              {p.nome}
            </h1>
            <Preco vitrine={v} pagina="produto" produto={p.slug} />
            {p.descricao && <p className="site-apoio">{p.descricao}</p>}
            {p.ingredientes.length > 0 && (
              <div>
                <h2 className="site-rot">O que vai</h2>
                <ul className="site-vai">
                  {p.ingredientes.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </div>
            )}
            <div data-testid="alergenicos">
              <h2 className="site-rot">Alergênicos</h2>
              {!a.conferido ? (
                <p className="site-apoio">Ainda conferindo os alergênicos deste prato. Em caso de alergia, pergunte no balcão antes de pedir.</p>
              ) : a.contem.length + a.tracos.length + a.opcionais.length === 0 ? (
                <p className="site-apoio">Nenhum dos alergênicos principais na receita.</p>
              ) : (
                <>
                  <ul className="site-alerg">
                    {a.contem.map((x) => (
                      <li key={`c-${x}`}>Contém {x}</li>
                    ))}
                    {a.tracos.map((x) => (
                      <li key={`t-${x}`}>Pode conter traços de {x}</li>
                    ))}
                    {a.opcionais.map((x) => (
                      <li key={`o-${x.nome}`}>
                        Contém {x.nome} se pedir {x.itens.join(", ")}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <p className="site-nota">Em caso de alergia grave, avise a equipe antes de pedir.</p>
            </div>
          </div>
        </div>
      </article>
    </Casca>
  );
}
