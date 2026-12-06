import { connection } from "next/server";
import { Casca, HorarioResumido } from "./casca";
import {
  ABERTURA,
  ANO_DE_ABERTURA,
  CATEGORIA_DOS_MOMENTOS,
  DESCRICOES,
  ENDERECO,
  HISTORIA,
  INSTAGRAM,
  LINK_DO_WHATSAPP,
  LUGARES_NO_SALAO,
  MOMENTOS_DO_DIA,
  NOTA_DE_TEXTO_PROVISORIO,
  NOME,
  PARA_EMPRESAS,
  SESSENTA_SABORES,
  TURNOS,
  VALORES_DA_CASA,
} from "./conteudo";
import { DadosEstruturados } from "./_partes/DadosEstruturados";
import { Foto } from "./_partes/Foto";
import { IconeDoSite } from "./_partes/Icones";
import { metadados } from "./_partes/metadados";
import { CartaoDoProduto, FaixaDaCasa, categoriasVisiveis, linkDaCategoria, maisPedidos, situacaoDa } from "./_partes/cardapio";
import { lerVitrine } from "./_partes/vitrine";

export const metadata = metadados({
  titulo: `${NOME}: café, almoço e hambúrguer na brasa em ${ENDERECO.cidade}`,
  descricao: DESCRICOES.inicio,
  caminho: "/",
  imagem: "inicio",
  tituloInteiro: true,
});

const FOTOS_DO_INSTAGRAM = [
  { nome: "cheddar-emotion-bacon", alt: "Hambúrguer com cheddar e bacon" },
  { nome: "cappuccino", alt: "Cappuccino com chantili" },
  { nome: "strogonoff", alt: "Strogonoff com arroz e batata palha" },
  { nome: "torta-red-velvet", alt: "Fatia de torta red velvet com sorvete" },
  { nome: "trio-mineiro", alt: "Porção com carnes, linguiça e batatas" },
  { nome: "limonada-suica", alt: "Limonada suíça" },
];

export default async function PaginaInicial() {
  // Feita a cada visita (E25.2): "Aberto agora", o turno e "Agora na casa" vêm da vitrine do banco.
  await connection();
  const v = await lerVitrine();
  const situacao = v ? situacaoDa(v) : null;
  const visiveis = v && situacao ? categoriasVisiveis(v, situacao.turno) : [];
  const agoraNaCasa = v && situacao ? maisPedidos(v, situacao.turno, visiveis) : [];
  return (
    <Casca atual="/">
      <DadosEstruturados />
      {situacao && (
        <div className="site-g site-status-faixa">
          <div className="site-in">
            <FaixaDaCasa situacao={situacao} />
          </div>
        </div>
      )}

      {/* Abertura escura */}
      <section className="site-abre site-g" aria-labelledby="abre-titulo">
        <div className="site-in site-abre__grade">
          <div>
            <p className="site-abre__selo">
              {ENDERECO.cidade} · desde {ANO_DE_ABERTURA}
            </p>
            <h1 id="abre-titulo">{ABERTURA.titulo}</h1>
            <p className="site-abre__texto">{ABERTURA.texto}</p>
            <div className="site-acoes">
              <a className="site-botao site-botao--ambar" href="/cardapio">
                Ver cardápio
              </a>
              <a className="site-botao site-botao--claro" href="#historia">
                Conheça a casa
              </a>
            </div>
          </div>
          <div className="site-abre__fotos">
            <figure>
              <Foto nome="suco-4" alt="Suco de laranja na mesa, com o salão e a marca ao fundo" acima />
              <figcaption>O salão ao fundo</figcaption>
            </figure>
            <figure>
              <Foto nome="cafe-3" alt="Bebida de café com chantili na mesa" acima />
              <figcaption>O balcão do café</figcaption>
            </figure>
            <figure>
              <Foto
                nome="evento-3"
                alt="Hambúrguer com batatas servido no balcão"
                acima
                posicao="top"
              />
              <figcaption>Da brasa para a mesa</figcaption>
            </figure>
          </div>
        </div>
        <dl className="site-in site-numeros">
          <div>
            <dt>{ANO_DE_ABERTURA}</dt>
            <dd>abrimos as portas</dd>
          </div>
          <div>
            <dt>{LUGARES_NO_SALAO}</dt>
            <dd>lugares no salão</dd>
          </div>
          <div>
            <dt>3</dt>
            <dd>momentos: café, almoço e noite</dd>
          </div>
        </dl>
      </section>

      {/* Um dia na E-MOTION */}
      <section className="site-faixa site-g" aria-labelledby="dia-titulo">
        <div className="site-in">
          <p className="site-sobre">Um dia na E-MOTION</p>
          <h2 id="dia-titulo" className="site-h2" style={{ marginBottom: "1.375rem" }}>
            Do primeiro café ao último hambúrguer
          </h2>
          <div className="site-dia">
            {MOMENTOS_DO_DIA.map((m, i) => {
              const ligacao = CATEGORIA_DOS_MOMENTOS[i];
              // Leva à categoria quando ela está no cardápio agora; senão, ao cardápio.
              const href = ligacao && visiveis.some((c) => c.slug === ligacao.categoria) ? linkDaCategoria(ligacao.categoria) : "/cardapio";
              const agora = !!ligacao && !!situacao && ligacao.turnos.includes(situacao.turno);
              return (
              <a key={m.titulo} className="site-dia__cartao" href={href}>
                <Foto nome={m.foto} alt={m.alt} />
                <div className="site-dia__texto">
                  {agora && <span className="site-tag-agora" data-testid="selo-agora">Agora</span>}
                  <span className="site-dia__hora">{m.horario}</span>
                  <h3>{m.titulo}</h3>
                  <p className="site-apoio">{m.texto}</p>
                  <span className="site-dia__link">
                    {m.link} <span aria-hidden="true">→</span>
                  </span>
                </div>
              </a>
              );
            })}
          </div>
        </div>
      </section>

      {/* Agora na casa (E25.2): 3 produtos do turno, da vitrine. */}
      {v && agoraNaCasa.length > 0 && (
        <section className="site-faixa site-g" aria-labelledby="agora-titulo" data-testid="agora-na-casa">
          <div className="site-in">
            <div className="site-topo-secao">
              <div>
                <p className="site-sobre">Agora na casa</p>
                <h2 id="agora-titulo" className="site-h2">
                  {TURNOS[situacao!.turno].maisPedidos}
                </h2>
              </div>
              <a className="site-botao site-botao--contorno" href="/cardapio">
                Ver o cardápio
              </a>
            </div>
            <div className="site-trilho">
              {agoraNaCasa.map((p) => (
                <CartaoDoProduto key={p.slug} vitrine={v} produto={p} pagina="inicio" agora={situacao!.turno !== "fechado"} />
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Nossa história */}
      <section
        id="historia"
        className="site-faixa site-g"
        aria-labelledby="historia-titulo"
        style={{ scrollMarginTop: "1rem" }}
      >
        <div className="site-in site-historia">
          <div className="site-historia__fotos">
            <Foto nome="cafe-2" alt="Pão de queijo e café com chantili" />
            <Foto nome="picanha-executivo" alt="Prato executivo de picanha com arroz e batatas" />
          </div>
          <div>
            <p className="site-sobre">Nossa história</p>
            <h2 id="historia-titulo" className="site-h2">
              {HISTORIA.titulo}
            </h2>
            <p className="site-apoio" style={{ margin: "0.75rem 0 1.125rem" }}>
              {HISTORIA.resumo}
            </p>
            <dl className="site-valores">
              {VALORES_DA_CASA.map((v) => (
                <div key={v.titulo}>
                  <dt>{v.titulo}</dt>
                  <dd>{v.texto}</dd>
                </div>
              ))}
            </dl>
            <p style={{ marginTop: "1.25rem" }}>
              <a className="site-botao site-botao--contorno" href="/quem-somos">
                Nossa história completa
              </a>
            </p>
            <p className="site-nota" style={{ marginTop: "0.625rem" }}>{NOTA_DE_TEXTO_PROVISORIO}</p>
          </div>
        </div>
      </section>

      {/* Sorvetes 60 Sabores */}
      <section className="site-faixa site-g" aria-labelledby="sorvetes-titulo">
        <div className="site-in site-sessenta">
          <div className="site-lado">
            <div>
              <h2 id="sorvetes-titulo" className="site-h2">
                Sorvetes 60 Sabores
              </h2>
              <p className="site-apoio" style={{ margin: "0.625rem 0 0.875rem" }}>
                {SESSENTA_SABORES}
              </p>
            </div>
            <ul className="site-galeria site-galeria--2">
              <li>
                <figure>
                  <Foto nome="gelato-cassis" alt="Copo de gelato da 60 Sabores na mesa" />
                  <figcaption>Gelato 60 Sabores</figcaption>
                </figure>
              </li>
              <li>
                <figure>
                  <Foto nome="torta-chocolate-sorvete" alt="Torta de chocolate com sorvete" />
                  <figcaption>Torta com sorvete</figcaption>
                </figure>
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* Para empresas */}
      <section className="site-faixa site-g site-creme" aria-labelledby="empresas-titulo">
        <div className="site-in site-lado">
          <div>
            <h2 id="empresas-titulo" className="site-h2" style={{ marginBottom: "0.75rem" }}>
              Para empresas
            </h2>
            <p className="site-apoio">{PARA_EMPRESAS.texto}</p>
            <p style={{ marginTop: "1.125rem" }}>
              <a className="site-botao" href="/para-empresas">
                Conhecer as opções
              </a>
            </p>
          </div>
          <ul className="site-servicos">
            {PARA_EMPRESAS.servicos.map((s) => (
              <li key={s.titulo} className="site-servico">
                <span className="site-icone">
                  <IconeDoSite nome={s.icone} />
                </span>
                <div>
                  <b>{s.titulo}</b>
                  <span>{s.texto}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Instagram */}
      <section className="site-faixa site-g" aria-labelledby="insta-titulo">
        <div className="site-in">
          <div className="site-topo-secao">
            <div>
              <p className="site-sobre">{INSTAGRAM.usuario}</p>
              <h2 id="insta-titulo" className="site-h2">
                Siga no Instagram
              </h2>
            </div>
            <a
              className="site-botao site-botao--contorno"
              href={INSTAGRAM.link}
              target="_blank"
              rel="noopener noreferrer"
            >
              Seguir
            </a>
          </div>
          <ul className="site-insta">
            {FOTOS_DO_INSTAGRAM.map((f) => (
              <li key={f.nome}>
                <Foto nome={f.nome} alt={f.alt} />
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Venha nos visitar */}
      <section className="site-faixa site-g site-cinza" aria-labelledby="visitar-titulo">
        <div className="site-in site-lado">
          <div>
            <h2 id="visitar-titulo" className="site-h2">
              Venha nos visitar
            </h2>
            <p style={{ margin: "0.75rem 0 0.5rem" }}>
              {ENDERECO.rua}, {ENDERECO.bairro}, {ENDERECO.cidade}
            </p>
            <HorarioResumido />
            <div className="site-acoes" style={{ marginTop: "1.125rem" }}>
              <a className="site-botao site-botao--contorno" href="/visite">
                Como chegar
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
          </div>
          <ul className="site-galeria site-galeria--3">
            <li>
              <figure>
                <Foto nome="suco-4" alt="Suco de laranja na mesa, com o salão e a marca ao fundo" />
                <figcaption>O salão ao fundo</figcaption>
              </figure>
            </li>
            <li>
              <figure>
                <Foto nome="cafe-3" alt="Bebida de café com chantili na mesa" />
                <figcaption>O balcão do café</figcaption>
              </figure>
            </li>
            <li>
              <figure>
                <Foto nome="gelato-cassis" alt="Copo de gelato da 60 Sabores na mesa" />
                <figcaption>Sorvetes 60 Sabores</figcaption>
              </figure>
            </li>
          </ul>
        </div>
      </section>
    </Casca>
  );
}
