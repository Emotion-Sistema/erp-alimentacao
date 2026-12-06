import { Casca } from "../casca";
import { DESCRICOES, PRIVACIDADE, RESPONSAVEL_PELOS_DADOS } from "../conteudo";
import { metadados } from "../_partes/metadados";

export const metadata = metadados({
  titulo: "Política de privacidade",
  descricao: DESCRICOES.privacidade,
  caminho: "/privacidade",
  imagem: "inicio",
});

/** Política de privacidade: o texto (provisório) fica em conteudo.ts. */
export default function Privacidade() {
  return (
    <Casca>
      <section className="site-faixa site-g" aria-labelledby="privacidade-titulo">
        <div className="site-in site-texto">
          <h1 id="privacidade-titulo" className="site-titulo-pagina">
            Política de privacidade
          </h1>
          <p className="site-aviso">{PRIVACIDADE.aviso}</p>
          <p>{PRIVACIDADE.introducao}</p>
          {PRIVACIDADE.secoes.map((s) => (
            <section key={s.titulo}>
              <h2>{s.titulo}</h2>
              {s.paragrafos.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </section>
          ))}
          <h2>{PRIVACIDADE.contatoTitulo}</h2>
          <p>
            {RESPONSAVEL_PELOS_DADOS.quem}:{" "}
            <a href={`mailto:${RESPONSAVEL_PELOS_DADOS.email}`}>{RESPONSAVEL_PELOS_DADOS.email}</a>.
          </p>
        </div>
      </section>
    </Casca>
  );
}
