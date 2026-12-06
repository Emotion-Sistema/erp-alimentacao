import { Casca } from "../casca";
import { HISTORIA, MISSAO_VISAO_VALORES } from "../conteudo";
import { Foto } from "../_partes/Foto";
import { metadados } from "../_partes/metadados";

export const metadata = metadados({
  titulo: "Quem somos",
  descricao:
    "A história da E-MOTION: uma cafeteria do Centro de Juiz de Fora que ganhou almoço, chapa e brasa.",
  caminho: "/quem-somos",
  imagem: "quem-somos",
});

export default function QuemSomos() {
  return (
    <Casca atual="/quem-somos">
      <section className="site-g" aria-labelledby="quem-titulo">
        <div className="site-in site-hero">
          <div>
            <h1 id="quem-titulo" className="site-titulo-pagina">
              {HISTORIA.titulo}.
            </h1>
            <p className="site-hero__texto">{HISTORIA.abertura}</p>
            <p className="site-nota">Texto provisório.</p>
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
            {HISTORIA.resumo}
          </p>
          <ol className="site-linha-tempo">
            {HISTORIA.linhaDoTempo.map((e) => (
              <li key={e.ano}>
                <b>{e.ano}</b>
                {e.texto}
              </li>
            ))}
          </ol>
          <p className="site-nota" style={{ marginTop: "0.75rem" }}>
            Texto provisório.
          </p>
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
