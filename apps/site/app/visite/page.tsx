import { Casca } from "../casca";
import {
  ANTES_DE_VIR,
  ENDERECO,
  LINK_DO_MAPA,
  LINK_DO_WHATSAPP,
  LUGARES_NO_SALAO,
  SEMANA,
  horarioDoDia,
} from "../conteudo";
import { DadosEstruturados } from "../_partes/DadosEstruturados";
import { Foto } from "../_partes/Foto";
import { IconeDoSite } from "../_partes/Icones";
import { metadados } from "../_partes/metadados";

export const metadata = metadados({
  titulo: "Visite: endereço e horários",
  descricao: `Endereço, horários da semana e como chegar à E-MOTION, no ${ENDERECO.bairro} de ${ENDERECO.cidade} (${ENDERECO.estado}).`,
  caminho: "/visite",
  imagem: "visite",
});

const ESPACO = [
  { nome: "suco-4", alt: "O salão da E-MOTION, com o balcão e a marca na parede", legenda: `Salão (cerca de ${LUGARES_NO_SALAO} lugares)` },
  { nome: "cafe-3", alt: "Bebida de café com chantili no balcão", legenda: "Balcão do café" },
  { nome: "evento-3", alt: "Atendente servindo hambúrguer com batatas à mesa", legenda: "Do balcão para a mesa", posicao: "top" },
  { nome: "gelato-cassis", alt: "Copo de gelato da 60 Sabores no balcão", legenda: "Sorvetes 60 Sabores" },
];

export default function Visite() {
  return (
    <Casca atual="/visite">
      <DadosEstruturados />
      <section className="site-faixa site-g" aria-labelledby="visite-titulo">
        <div className="site-in site-lado" style={{ alignItems: "start" }}>
          <div>
            <h1 id="visite-titulo" className="site-titulo-pagina">
              Venha nos visitar
            </h1>
            <address style={{ fontStyle: "normal", fontSize: "1.1875rem", margin: "0.875rem 0 0.375rem" }}>
              {ENDERECO.rua}, {ENDERECO.bairro}
              <br />
              {ENDERECO.cidade} ({ENDERECO.estado})
            </address>
            <div className="site-acoes" style={{ marginTop: "1.125rem" }}>
              <a className="site-botao" href={LINK_DO_MAPA} target="_blank" rel="noopener noreferrer">
                Ver no mapa
              </a>
              <a
                className="site-botao site-botao--contorno"
                href={LINK_DO_WHATSAPP}
                target="_blank"
                rel="noopener noreferrer"
              >
                Chamar no WhatsApp
              </a>
            </div>
            <h2 style={{ fontSize: "1.625rem", margin: "1.75rem 0 0.625rem" }}>Horário</h2>
            <dl className="site-horarios">
              {SEMANA.map((d) => (
                <div key={d.codigo} style={{ display: "contents" }}>
                  <dt>{d.nome}</dt>
                  <dd>{horarioDoDia(d)}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="site-mapa">
            <div>
              <IconeDoSite nome="pino" />
              <b>Mapa do Google</b>
              <br />
              O mapa só abre quando você toca, numa nova aba. Nada do Google carrega nesta página.
              <br />
              <a className="site-botao" href={LINK_DO_MAPA} target="_blank" rel="noopener noreferrer">
                Abrir o mapa
              </a>
            </div>
          </div>
        </div>
      </section>

      <section className="site-faixa site-g site-creme" aria-labelledby="antes-titulo">
        <div className="site-in">
          <h2 id="antes-titulo" className="site-h2" style={{ marginBottom: "1.25rem" }}>
            Antes de vir
          </h2>
          <div className="site-cartoes">
            {ANTES_DE_VIR.map((c) => (
              <div key={c.titulo}>
                <h3>{c.titulo}</h3>
                <p>{c.texto}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="site-faixa site-g" aria-labelledby="espaco-titulo">
        <div className="site-in">
          <h2 id="espaco-titulo" className="site-h2" style={{ marginBottom: "1.25rem" }}>
            O espaço
          </h2>
          <ul className="site-galeria">
            {ESPACO.map((g) => (
              <li key={g.nome}>
                <figure>
                  <Foto nome={g.nome} alt={g.alt} posicao={g.posicao} />
                  <figcaption>{g.legenda}</figcaption>
                </figure>
              </li>
            ))}
          </ul>
          <p style={{ marginTop: "1.125rem" }}>
            <a className="site-botao site-botao--contorno" href="/para-empresas">
              Fazer um evento aqui
            </a>
          </p>
        </div>
      </section>
    </Casca>
  );
}
