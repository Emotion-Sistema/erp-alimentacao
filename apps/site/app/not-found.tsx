import type { Metadata } from "next";
import { connection } from "next/server";
import { Casca } from "./casca";
import { siteDaVisita } from "./_partes/site";

export const metadata: Metadata = {
  title: "Página não encontrada",
  description: "Esta página não existe ou mudou de lugar.",
};

/** 404 da marca: a página pedida não existe (ou mudou de lugar). */
export default async function NaoEncontrada() {
  // Feita a cada visita: o topo e o rodapé vêm do painel (Dados da casa).
  await connection();
  const site = await siteDaVisita();
  return (
    <Casca site={site}>
      <section className="site-faixa site-g" aria-labelledby="nao-achou-titulo">
        <div className="site-in site-texto">
          <p className="site-sobre">Erro 404</p>
          <h1 id="nao-achou-titulo" className="site-titulo-pagina">
            Não achamos esta página
          </h1>
          <p className="site-apoio" style={{ margin: "0.875rem 0 1.25rem" }}>
            Ela pode ter mudado de lugar, ou o endereço foi digitado com algum erro.
          </p>
          <div className="site-acoes">
            <a className="site-botao" href="/">
              Ir para o início
            </a>
            <a className="site-botao site-botao--contorno" href="/cardapio">
              Ver cardápio
            </a>
          </div>
        </div>
      </section>
    </Casca>
  );
}
