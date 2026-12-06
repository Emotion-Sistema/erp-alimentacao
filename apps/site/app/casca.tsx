import type { ReactNode } from "react";
import { EmConstrucao } from "@erp/interface";
import {
  EMAIL,
  ENDERECO,
  FRASE_DA_CASA,
  INSTAGRAM,
  LINK_DO_WHATSAPP,
  NOME,
  SORVETES_NA_LOJA,
  WHATSAPP,
  horarioResumido,
} from "./conteudo";
import { PAGINAS } from "./_partes/endereco-do-site";
import { MenuDoCelular } from "./_partes/MenuDoCelular";
import { Preferencias } from "./_partes/Preferencias";

/** Páginas do menu do topo (o logo já leva ao Início). */
export const LINKS = PAGINAS.filter((p) => p.caminho !== "/");

/** Horário resumido em lista de definição: "Ter a qui" / "10h às 23h30". */
export function HorarioResumido() {
  return (
    <dl className="site-horarios">
      {horarioResumido().map((h) => (
        <div key={h.dias} style={{ display: "contents" }}>
          <dt>{h.dias}</dt>
          <dd>{h.horario}</dd>
        </div>
      ))}
    </dl>
  );
}

function Topo({ atual }: { atual?: string }) {
  return (
    <header className="site-topo site-g">
      <div className="site-in site-topo__linha">
        <a href="/" className="site-topo__marca" aria-label={`${NOME}: início`}>
          {/* A versão para fundo escuro só aparece no modo escuro do aparelho. */}
          <img
            src="/marca/logo-horizontal.webp"
            alt=""
            width={599}
            height={144}
            className="erp-logo--clara"
          />
          <img
            src="/marca/logo-horizontal-fundo-escuro.webp"
            alt=""
            width={599}
            height={144}
            className="erp-logo--escura"
          />
        </a>
        <nav aria-label="Menu" className="site-topo__menu">
          {LINKS.map((l) => (
            <a
              key={l.caminho}
              href={l.caminho}
              aria-current={atual === l.caminho ? "page" : undefined}
            >
              {l.texto}
            </a>
          ))}
        </nav>
        <a className="site-botao site-topo__cta" href="/cardapio">
          Ver cardápio
        </a>
        <MenuDoCelular paginas={PAGINAS} atual={atual} />
      </div>
    </header>
  );
}

function Rodape() {
  return (
    <footer className="site-rodape site-g">
      <div className="site-in">
        <div className="site-rodape__colunas">
          <div>
            <img
              src="/marca/logo-horizontal-fundo-escuro.webp"
              alt={NOME}
              width={599}
              height={144}
              loading="lazy"
              className="site-rodape__logo"
            />
            <p style={{ marginTop: "0.75rem" }}>{FRASE_DA_CASA}</p>
            <p style={{ marginTop: "0.625rem" }}>{SORVETES_NA_LOJA}</p>
          </div>
          <div>
            <h2>Visite</h2>
            <p>
              {ENDERECO.rua}, {ENDERECO.bairro}
              <br />
              {ENDERECO.cidade} ({ENDERECO.estado}), CEP {ENDERECO.cep}
            </p>
            <HorarioResumido />
          </div>
          <div>
            <h2>Fale com a gente</h2>
            <ul>
              <li>
                <a href={LINK_DO_WHATSAPP} target="_blank" rel="noopener noreferrer">
                  WhatsApp {WHATSAPP.texto}
                </a>
              </li>
              <li>
                <a href={`mailto:${EMAIL}`}>{EMAIL}</a>
              </li>
              <li>
                <a href={INSTAGRAM.link} target="_blank" rel="noopener noreferrer">
                  Instagram {INSTAGRAM.usuario}
                </a>
              </li>
            </ul>
          </div>
          <nav aria-label="Rodapé">
            <h2>Navegue</h2>
            <ul>
              {PAGINAS.map((p) => (
                <li key={p.caminho}>
                  <a href={p.caminho}>{p.texto}</a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="site-rodape__legal">
          <span>
            {NOME} · {ENDERECO.cidade} ({ENDERECO.estado})
          </span>
          <a href="/privacidade">Política de privacidade</a>
          <a href="/sitemap.xml">Mapa do site</a>
          <Preferencias />
        </div>
      </div>
    </footer>
  );
}

export function Casca({ atual, children }: { atual?: string; children: ReactNode }) {
  return (
    <div className="site">
      <a className="site-pular" href="#conteudo">
        Pular para o conteúdo
      </a>
      <Topo atual={atual} />
      <main id="conteudo" className="site-principal">
        {children}
      </main>
      <Rodape />
    </div>
  );
}

/** Página que ainda não existe (Cardápio, Para empresas): diz quando chega e o que vai fazer. */
export function Provisoria({
  caminho,
  titulo,
  etapa,
  oQueVem,
}: {
  caminho: string;
  titulo: string;
  etapa: string;
  oQueVem: string;
}) {
  return (
    <Casca atual={caminho}>
      <div className="site-g site-provisoria">
        <div className="site-in">
          <EmConstrucao titulo={titulo} etapa={etapa} oQueVem={oQueVem} />
          <p style={{ marginTop: "1.25rem" }}>
            Enquanto isso, faça seu pedido no balcão ou{" "}
            <a href={LINK_DO_WHATSAPP} target="_blank" rel="noopener noreferrer">
              chame no WhatsApp
            </a>
            .
          </p>
        </div>
      </div>
    </Casca>
  );
}
