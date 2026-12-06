import { Casca } from "../casca";
import { ENDERECO, NOME, NOTA_DOS_PACOTES, PACOTES, PAGINAS_DE_SERVICO, type PaginaDeServico } from "../conteudo";
import { ENDERECO_DO_SITE } from "./endereco-do-site";
import { Foto } from "./Foto";
import { metadados } from "./metadados";
import { PainelDePacotes, linkDoOrcamento } from "./Pacotes";

/** A página de serviço pelo caminho (as três ficam em conteudo.ts, PAGINAS_DE_SERVICO). */
export function paginaDeServico(caminho: string): PaginaDeServico {
  const p = PAGINAS_DE_SERVICO.find((x) => x.caminho === caminho);
  if (!p) throw new Error(`página de serviço sem conteúdo: ${caminho}`);
  return p;
}

/** Título e descrição pensados para a busca (P9). */
export function metadadosDoServico(caminho: string) {
  const p = paginaDeServico(caminho);
  return metadados({ titulo: p.tituloDaBusca, descricao: p.descricao, caminho: p.caminho, imagem: p.imagem });
}

/**
 * Dados para o Google (schema.org Service): o serviço, quem presta, onde, e a ação que leva ao formulário
 * de orçamento. Sem preço (Para empresas nunca mostra valor, decisão 0040) e sem nota ou avaliação.
 */
export function dadosDoServico(p: PaginaDeServico) {
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: p.titulo,
    serviceType: p.titulo,
    description: p.descricao,
    url: `${ENDERECO_DO_SITE}${p.caminho}`,
    image: `${ENDERECO_DO_SITE}/compartilhar/${p.imagem}.jpg`,
    provider: {
      "@type": ["Restaurant", "CafeOrCoffeeShop"],
      name: NOME,
      url: ENDERECO_DO_SITE,
      address: { "@type": "PostalAddress", addressLocality: ENDERECO.cidade, addressRegion: ENDERECO.estado, addressCountry: ENDERECO.pais },
    },
    areaServed: { "@type": "City", name: ENDERECO.cidade },
    audience: { "@type": "BusinessAudience", name: "Empresas" },
    potentialAction: {
      "@type": "ReserveAction",
      name: "Pedir orçamento",
      target: { "@type": "EntryPoint", urlTemplate: `${ENDERECO_DO_SITE}${linkDoOrcamento(p.servico)}` },
    },
  };
}

/** Página de um serviço para empresas (P9): texto para a busca, pacotes, perguntas e o caminho do orçamento. */
export function PaginaDoServico({ caminho }: { caminho: string }) {
  const p = paginaDeServico(caminho);
  const aba = PACOTES.find((a) => a.codigo === p.pacotes)!;
  return (
    <Casca atual="/para-empresas">
      <script
        type="application/ld+json"
        // Troca "<" para o texto nunca fechar a tag script (guia do Next sobre JSON-LD).
        dangerouslySetInnerHTML={{ __html: JSON.stringify(dadosDoServico(p)).replace(/</g, "\\u003c") }}
      />
      <section className="site-g" aria-labelledby="servico-titulo">
        <div className="site-in site-hero">
          <div>
            <p className="site-sobre">
              <a href="/para-empresas">Para empresas</a>
            </p>
            <h1 id="servico-titulo" className="site-titulo-pagina">
              {p.titulo}
            </h1>
            <p className="site-hero__texto">{p.abertura}</p>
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
            {p.fotos.slice(0, 3).map((f) => (
              <Foto key={f.nome} nome={f.nome} alt={f.alt} acima />
            ))}
          </div>
        </div>
      </section>

      <section id="pacotes" className="site-faixa site-g site-creme" aria-labelledby="pacotes-titulo">
        <div className="site-in">
          <h2 id="pacotes-titulo" className="site-h2" style={{ marginBottom: "1.125rem" }}>
            Pacotes de {aba.aba.toLowerCase()}
          </h2>
          <PainelDePacotes aba={aba} />
          <p className="site-nota" style={{ marginTop: "1rem" }}>
            {NOTA_DOS_PACOTES}
          </p>
        </div>
      </section>

      <section className="site-faixa site-g" aria-label="Formatos e detalhes">
        <div className="site-in site-cartoes site-cartoes--dois">
          {p.topicos.map((t) => (
            <div key={t.titulo}>
              <h2>{t.titulo}</h2>
              <ul>
                {t.itens.map((i) => (
                  <li key={i}>{i}</li>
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
            {p.perguntas.map((q, i) => (
              <details key={q.pergunta} open={i === 0}>
                <summary>{q.pergunta}</summary>
                <p>{q.resposta}</p>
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
                <a href={x.caminho}>{x.titulo}</a>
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
