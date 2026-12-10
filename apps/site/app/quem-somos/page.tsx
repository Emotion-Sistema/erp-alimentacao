import { connection } from "next/server";
import { Casca } from "../casca";
import { DESCRICOES, HISTORIA, NOTA_DE_TEXTO_PROVISORIO, MISSAO_VISAO_VALORES } from "../conteudo";
import { Foto } from "../_partes/Foto";
import { metadados } from "../_partes/metadados";
import { siteDaVisita } from "../_partes/site";

export async function generateMetadata() {
  await connection();
  const site = await siteDaVisita();
  return metadados({ site, titulo: "Quem somos", descricao: site.marcas(DESCRICOES.quemSomos), caminho: "/quem-somos", imagem: "quem-somos" });
}

/** Quem somos: os textos ainda vêm de conteudo.ts (vão ao painel na E25.5); o nome e a cidade, dos Dados da casa. */
export default async function QuemSomos() {
  await connection();
  const site = await siteDaVisita();
  return (
    <Casca site={site} atual="/quem-somos">
      <section className="site-g" aria-labelledby="quem-titulo">
        <div className="site-in site-hero">
          <div>
            <h1 id="quem-titulo" className="site-titulo-pagina">
              {site.marcas(HISTORIA.titulo)}.
            </h1>
            <p className="site-hero__texto">{site.marcas(HISTORIA.abertura)}</p>
            <p className="site-nota">{NOTA_DE_TEXTO_PROVISORIO}</p>
          </div>
          <div className="site-mosaico">
            <Foto nome="picanha-executivo" alt="Prato executivo de picanha com arroz e batatas" acima />
            <Foto nome="cappuccino" alt="Cappuccino com chantili e canela" acima />
            <Foto nome="mr-catra" alt="Hambúrguer com bacon e batatas fritas" acima />
          </div>
        </div>
      </section>

      <section className="site-faixa site-g site-creme" aria-labelledby="historia-titulo">
        <div className="site-in">
          <h2 id="historia-titulo" className="site-h2" style={{ marginBottom: "0.75rem" }}>
            Nossa história
          </h2>
          <p className="site-apoio" style={{ marginBottom: "1.5rem", maxWidth: "46rem" }}>
            {site.marcas(HISTORIA.resumo)}
          </p>
          <p className="site-nota" style={{ marginTop: "0.75rem" }}>{NOTA_DE_TEXTO_PROVISORIO}</p>
        </div>
      </section>

      <section className="site-faixa site-g" aria-label="Missão, visão e valores">
        <div className="site-in site-cartoes">
          <div>
            <h2>
              Missão
            </h2>
            <p>{MISSAO_VISAO_VALORES.missao}</p>
          </div>
          <div>
            <h2>Visão</h2>
            <p>{MISSAO_VISAO_VALORES.visao}</p>
          </div>
          <div>
            <h2>Valores</h2>
            <ul>
              {MISSAO_VISAO_VALORES.valores.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </Casca>
  );
}
