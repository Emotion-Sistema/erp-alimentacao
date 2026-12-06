import { Casca } from "../casca";
import { LINK_DO_WHATSAPP, PERGUNTAS } from "../conteudo";
import { metadados } from "../_partes/metadados";

export const metadata = metadados({
  titulo: "Perguntas frequentes",
  descricao:
    "Como pedir, formas de pagamento na loja, alergias, Wi-Fi, eventos e nota fiscal na E-MOTION.",
  caminho: "/perguntas",
  imagem: "perguntas",
});

export default function Perguntas() {
  return (
    <Casca atual="/perguntas">
      <section className="site-faixa site-g" aria-labelledby="perguntas-titulo">
        <div className="site-in site-duas">
          <div>
            <h1 id="perguntas-titulo" className="site-titulo-pagina">
              Perguntas frequentes
            </h1>
            <p className="site-apoio" style={{ marginTop: "0.75rem" }}>
              Não achou? Fale com a gente no WhatsApp, respondemos durante o funcionamento.
            </p>
            <p style={{ marginTop: "1.125rem" }}>
              <a className="site-botao" href={LINK_DO_WHATSAPP} target="_blank" rel="noopener noreferrer">
                Chamar no WhatsApp
              </a>
            </p>
          </div>
          <div className="site-faq">
            {PERGUNTAS.map((p, i) => (
              <details key={p.pergunta} open={i === 0}>
                <summary>{p.pergunta}</summary>
                <p>{p.resposta}</p>
              </details>
            ))}
          </div>
        </div>
      </section>
    </Casca>
  );
}
