import { connection } from "next/server";
import type { ConteudoDe } from "@erp/dominio/site-cms";
import { Casca, ForaDoAr } from "../casca";
import { PAGINAS_DE_SERVICO, type PaginaDeServico } from "../conteudo";
import { JsonLd } from "./DadosEstruturados";
import { ENDERECO_DO_SITE } from "./endereco-do-site";
import { FotoDoPainel } from "./Foto";
import { metadados } from "./metadados";
import { PainelDePacotes, abaDoPainel, linkDoOrcamento } from "./Pacotes";
import { Paragrafos } from "./paginas/Perguntas";
import { siteDaVisita, type Site } from "./site";
import { lerVitrineDoSite, type VitrineDoSite } from "./vitrine-do-site";
import { diaPorExtenso } from "./paginas/Agenda";

/**
 * Cardápio da semana do almoço corporativo (P11): os pratos de cada dia escolhidos na gestão (Almoço da semana). Só os
 * nomes: Para empresas nunca mostra preço (decisão 0040, item 4). Sem dia escolhido, a seção nem aparece.
 */
function CardapioDaSemana({ semana }: { semana: VitrineDoSite["semanaDoAlmoco"] }) {
  const dias = semana.slice(0, 7);
  if (!dias.length) return null;
  return (
    <section className="site-faixa site-g" aria-labelledby="semana-titulo" data-testid="cardapio-da-semana">
      <div className="site-in">
        <h2 id="semana-titulo" className="site-h2" style={{ marginBottom: "0.5rem" }}>
          Cardápio da semana
        </h2>
        <p className="site-apoio" style={{ marginBottom: "1.125rem" }}>
          Os pratos do almoço dos próximos dias. Podem mudar conforme o que chega à cozinha.
        </p>
        <ul className="site-semana">
          {dias.map((d) => (
            <li key={d.data}>
              <b>
                <time dateTime={d.data}>{diaPorExtenso(d.data)}</time>
              </b>
              <ul>
                {d.produtos.map((p) => (
                  <li key={p.slug}>{p.nome}</li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** A página de serviço pelo caminho (a lista fica em conteudo.ts; os textos, no painel). */
export function paginaDeServico(caminho: string): PaginaDeServico {
  const p = PAGINAS_DE_SERVICO.find((x) => x.caminho === caminho);
  if (!p) throw new Error(`página de serviço desconhecida: ${caminho}`);
  return p;
}

/** Título e descrição pensados para a busca (P9), do painel. */
export async function metadadosDoServico(caminho: string) {
  await connection();
  const site = await siteDaVisita();
  const p = paginaDeServico(caminho);
  const c = site.pagina(p.chave, "servico");
  return metadados({ site, titulo: c?.google.titulo ?? "Para empresas", descricao: c?.google.descricao ?? site.geral.google.descricao, caminho: p.caminho, imagem: p.imagem });
}

/**
 * Dados para o Google (schema.org Service): o serviço, quem presta, onde, e a ação que leva ao formulário
 * de orçamento. Sem preço (Para empresas nunca mostra valor, decisão 0040) e sem nota ou avaliação.
 */
export function dadosDoServico(site: Site, p: PaginaDeServico, c: ConteudoDe<"servico">) {
  const g = site.geral;
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: c.titulo,
    serviceType: c.titulo,
    description: c.google.descricao,
    url: `${ENDERECO_DO_SITE}${p.caminho}`,
    image: `${ENDERECO_DO_SITE}/compartilhar/${p.imagem}.jpg`,
    provider: {
      "@type": ["Restaurant", "CafeOrCoffeeShop"],
      name: g.nome,
      url: ENDERECO_DO_SITE,
      address: { "@type": "PostalAddress", addressLocality: g.endereco.cidade, addressRegion: g.endereco.estado, addressCountry: "BR" },
    },
    areaServed: { "@type": "City", name: g.endereco.cidade },
    audience: { "@type": "BusinessAudience", name: "Empresas" },
    potentialAction: {
      "@type": "ReserveAction",
      name: "Pedir orçamento",
      target: { "@type": "EntryPoint", urlTemplate: `${ENDERECO_DO_SITE}${linkDoOrcamento(p.servico)}` },
    },
  };
}

/** Página de um serviço para empresas (P9): texto para a busca, pacotes, perguntas e o caminho do orçamento. */
export function PaginaDoServicoComConteudo({
  site,
  p,
  c,
  empresas,
  v = null,
}: {
  site: Site;
  p: PaginaDeServico;
  c: ConteudoDe<"servico">;
  empresas: ConteudoDe<"para-empresas">;
  v?: VitrineDoSite | null;
}) {
  const aba = abaDoPainel(empresas, p.pacotes);
  return (
    <Casca site={site} atual="/para-empresas">
      <JsonLd dados={dadosDoServico(site, p, c)} />
      <section className="site-g" aria-labelledby="servico-titulo">
        <div className="site-in site-hero">
          <div>
            <p className="site-sobre">
              <a href="/para-empresas">Para empresas</a>
            </p>
            <h1 id="servico-titulo" className="site-titulo-pagina">
              {c.titulo}
            </h1>
            <Paragrafos texto={c.abertura} className="site-hero__texto" />
            <div className="site-acoes">
              <a className="site-botao" href={linkDoOrcamento(p.servico)} data-testid="pedir-orcamento-servico">
                Pedir orçamento
              </a>
              <a className="site-botao site-botao--contorno" href="#pacotes">
                Ver os pacotes
              </a>
            </div>
          </div>
          <div className="site-mosaico">
            {aba.fotos.slice(0, 3).map((f, i) => (
              <FotoDoPainel key={i} foto={site.foto(f.foto)} acima />
            ))}
          </div>
        </div>
      </section>

      <section id="pacotes" className="site-faixa site-g site-creme" aria-labelledby="pacotes-titulo">
        <div className="site-in">
          <h2 id="pacotes-titulo" className="site-h2" style={{ marginBottom: "1.125rem" }}>
            Pacotes de {aba.aba.toLowerCase()}
          </h2>
          <PainelDePacotes site={site} c={empresas} codigo={p.pacotes} />
          {empresas.nota && (
            <p className="site-nota" style={{ marginTop: "1rem" }}>
              {empresas.nota}
            </p>
          )}
        </div>
      </section>

      {p.servico === "almoco" && v && <CardapioDaSemana semana={v.semanaDoAlmoco} />}

      <section className="site-faixa site-g" aria-label="Formatos e detalhes">
        <div className="site-in site-cartoes site-cartoes--dois">
          {c.topicos.map((t, i) => (
            <div key={i}>
              <h2>{t.titulo}</h2>
              <ul>
                {t.itens.map((item, j) => (
                  <li key={j}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="site-faixa site-g site-cinza" aria-labelledby="servico-perguntas">
        <div className="site-in site-duas">
          <div>
            <h2 id="servico-perguntas" className="site-h2">
              Perguntas
            </h2>
            <p className="site-apoio" style={{ margin: "0.75rem 0 1.125rem" }}>
              Conte o que precisa e receba a proposta no mesmo dia.
            </p>
            <a className="site-botao" href={linkDoOrcamento(p.servico)}>
              Pedir orçamento
            </a>
          </div>
          <div className="site-faq">
            {c.perguntas.map((q, i) => (
              <details key={i} open={i === 0}>
                <summary>{q.pergunta}</summary>
                <Paragrafos texto={q.resposta} />
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="site-faixa site-g" aria-label="Outros serviços para empresas">
        <div className="site-in">
          <p className="site-apoio site-mais-sobre">
            Veja também:{" "}
            {PAGINAS_DE_SERVICO.filter((x) => x.caminho !== p.caminho).map((x, i) => (
              <span key={x.caminho}>
                {i > 0 && " · "}
                <a href={x.caminho}>{site.pagina(x.chave, "servico")?.titulo ?? "Outro serviço"}</a>
              </span>
            ))}
            {" · "}
            <a href="/para-empresas">Todos os serviços para empresas</a>
          </p>
        </div>
      </section>
    </Casca>
  );
}

/** A página de serviço desta visita: o texto da página e os pacotes da aba, ambos do painel. */
export async function PaginaDoServico({ caminho }: { caminho: string }) {
  await connection();
  const site = await siteDaVisita();
  const p = paginaDeServico(caminho);
  const c = site.pagina(p.chave, "servico");
  const empresas = site.pagina("para-empresas", "para-empresas");
  if (!c || !empresas) return <ForaDoAr site={site} atual="/para-empresas" titulo="Para empresas" />;
  const v = p.servico === "almoco" ? await lerVitrineDoSite(site) : null;
  return <PaginaDoServicoComConteudo site={site} p={p} c={c} empresas={empresas} v={v} />;
}
