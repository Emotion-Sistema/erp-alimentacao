import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { CATEGORIA_DO_ALMOCO, FRASE_DA_CATEGORIA, hora } from "../../conteudo";
import { Casca } from "../../casca";
import {
  BarraDoCardapio,
  CardapioForaDoAr,
  FaixaDaCasa,
  LinhaDoProduto,
  categoriasVisiveis,
  foraDoHorario,
  linkDaCategoria,
  naOrdemDoTurno,
  situacaoDa,
} from "../../_partes/cardapio";
import { Foto } from "../../_partes/Foto";
import { metadados } from "../../_partes/metadados";
import { siteDaVisita } from "../../_partes/site";
import { lerVitrine } from "../../_partes/vitrine";

type Params = { params: Promise<{ categoria: string }> };
const SLUG = /^[a-z0-9-]{1,80}$/;

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  await connection();
  const { categoria } = await params;
  const v = SLUG.test(categoria) ? await lerVitrine() : null;
  const c = v?.categorias.find((x) => x.slug === categoria);
  if (!c) return { title: "Cardápio", robots: { index: false } };
  const site = await siteDaVisita();
  return metadados({
    site,
    titulo: `${c.nome} · Cardápio`,
    descricao: `${c.nome} na ${site.geral.nome}: ${FRASE_DA_CATEGORIA[c.slug] ?? c.descricao ?? "veja as opções, com fotos e ingredientes."}`,
    caminho: linkDaCategoria(c.slug),
    imagem: "cardapio",
  });
}

export default async function Categoria({ params }: Params) {
  await connection();
  const { categoria } = await params;
  if (!SLUG.test(categoria)) notFound();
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
  const c = v.categorias.find((x) => x.slug === categoria);
  if (!c) notFound();
  const situacao = situacaoDa(v);
  const visiveis = naOrdemDoTurno(categoriasVisiveis(v, situacao.turno), situacao.turno);
  const itens = v.produtos.filter((p) => p.categoria === c.slug);
  const almocoFora = c.slug === CATEGORIA_DO_ALMOCO && situacao.turno !== "almoco";
  const executivos = v.categorias.find((x) => x.slug === "executivos" && v.produtos.some((p) => p.categoria === x.slug));
  return (
    <Casca site={site} atual="/cardapio">
      <section className="site-g site-cab-cardapio">
        <div className="site-in">
          <FaixaDaCasa situacao={situacao} />
          <a className="site-volta" href="/cardapio">
            <span aria-hidden="true">←</span> Cardápio
          </a>
          <h1 className="site-titulo-pagina">{c.nome}</h1>
          {(FRASE_DA_CATEGORIA[c.slug] ?? c.descricao) && <p className="site-apoio">{FRASE_DA_CATEGORIA[c.slug] ?? c.descricao}</p>}
        </div>
      </section>
      <div className="site-g">
        <div className="site-in">
          <BarraDoCardapio vitrine={v} visiveis={visiveis} atual={c.slug} />
        </div>
      </div>
      <section className="site-g site-cardapio" aria-label={`Produtos de ${c.nome}`}>
        <div className="site-in">
          {almocoFora ? (
            <div className="site-fora site-fora--foto" data-testid="almoco-fora-do-turno">
              <Foto nome="strogonoff" alt="" />
              <div>
                <h2 className="site-h2">O almoço do dia volta às {hora(situacao.almoco?.inicio ?? "11:00")}</h2>
                <p className="site-apoio">
                  Os pratos do dia são servidos no horário do almoço
                  {situacao.almoco ? `, das ${hora(situacao.almoco.inicio)} às ${hora(situacao.almoco.fim)}` : ""}.
                </p>
                <a className="site-botao" href={executivos ? linkDaCategoria(executivos.slug) : "/cardapio"}>
                  {executivos ? "Ver pratos executivos" : "Ver o cardápio"}
                </a>
              </div>
            </div>
          ) : (
            <div className="site-lista" data-testid="lista-da-categoria">
              {itens.map((p) => (
                <LinhaDoProduto key={p.slug} vitrine={v} produto={p} fora={foraDoHorario(c, situacao)} />
              ))}
            </div>
          )}
        </div>
      </section>
    </Casca>
  );
}
