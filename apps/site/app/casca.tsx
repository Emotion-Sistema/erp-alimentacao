import type { ReactNode } from "react";
import { horarioResumido } from "./conteudo";
import { MenuDoCelular } from "./_partes/MenuDoCelular";
import { Preferencias } from "./_partes/Preferencias";
import type { Site } from "./_partes/site";

/** O menu do topo, do painel (Dados da casa, menu). O logo já leva ao Início; o rodapé repete o menu com o Início. */
export function linksDoMenu(site: Site): { caminho: string; texto: string }[] {
  return site.geral.menu.map((m) => ({ caminho: m.link, texto: m.texto }));
}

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

/** Link de fora (https://) abre em nova aba, sem levar quem abriu. */
const deFora = (link: string) => (link.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {});

function Topo({ site, atual }: { site: Site; atual?: string }) {
  const links = linksDoMenu(site);
  return (
    <header className="site-topo site-g">
      <div className="site-in site-topo__linha">
        <a href="/" className="site-topo__marca" aria-label={`${site.geral.nome}: início`}>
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
          {links.map((l) => (
            <a
              key={l.caminho}
              href={l.caminho}
              aria-current={atual === l.caminho ? "page" : undefined}
              {...deFora(l.caminho)}
            >
              {l.texto}
            </a>
          ))}
        </nav>
        <a className="site-botao site-topo__cta" href="/cardapio">
          Ver cardápio
        </a>
        <MenuDoCelular paginas={[{ caminho: "/", texto: "Início" }, ...links]} atual={atual} />
      </div>
    </header>
  );
}

function Rodape({ site }: { site: Site }) {
  const g = site.geral;
  return (
    <footer className="site-rodape site-g">
      <div className="site-in">
        <div className="site-rodape__colunas">
          <div>
            <img
              src="/marca/logo-horizontal-fundo-escuro.webp"
              alt={g.nome}
              width={599}
              height={144}
              loading="lazy"
              className="site-rodape__logo"
            />
            <p style={{ marginTop: "0.75rem" }}>{g.frase}</p>
            <p style={{ marginTop: "0.625rem" }}>{g.sorvetes}</p>
          </div>
          <div>
            <h2>Visite</h2>
            <p>
              {g.endereco.rua}, {g.endereco.bairro}
              <br />
              {g.endereco.cidade} ({g.endereco.estado}), CEP {g.endereco.cep}
            </p>
            <HorarioResumido />
          </div>
          <div>
            <h2>Fale com a gente</h2>
            <ul>
              <li>
                <a href={site.links.whatsapp} target="_blank" rel="noopener noreferrer">
                  WhatsApp {g.whatsapp.texto}
                </a>
              </li>
              <li>
                <a href={`mailto:${g.email}`}>{g.email}</a>
              </li>
              <li>
                <a href={site.links.instagram} target="_blank" rel="noopener noreferrer">
                  Instagram @{g.instagram}
                </a>
              </li>
            </ul>
          </div>
          <nav aria-label="Rodapé">
            <h2>Navegue</h2>
            <ul>
              {[{ caminho: "/", texto: "Início" }, ...linksDoMenu(site)].map((p) => (
                <li key={p.caminho}>
                  <a href={p.caminho} {...deFora(p.caminho)}>
                    {p.texto}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
        <div className="site-rodape__legal">
          <span>
            {g.nome} · {g.endereco.cidade} ({g.endereco.estado})
          </span>
          <a href="/privacidade">Política de privacidade</a>
          <a href="/sitemap.xml">Mapa do site</a>
          <Preferencias />
        </div>
      </div>
    </footer>
  );
}

/** Faixa da prévia: rascunho que ainda não está no site (só quem tem o link vê). */
function FaixaDaPrevia() {
  return (
    <div className="site-previa-faixa" role="note" data-testid="faixa-da-previa">
      Prévia: rascunho que ainda não está no site. Só quem tem este link vê.
    </div>
  );
}

export function Casca({ site, atual, children }: { site: Site; atual?: string; children: ReactNode }) {
  return (
    <div className="site">
      <a className="site-pular" href="#conteudo">
        Pular para o conteúdo
      </a>
      {site.previa && <FaixaDaPrevia />}
      <FaixaDeAvisos site={site} atual={atual} />
      <Topo site={site} atual={atual} />
      <main id="conteudo" className="site-principal">
        {children}
      </main>
      <Rodape site={site} />
    </div>
  );
}

/** Avisos e campanhas do painel (E25.5): entram e saem sozinhos na data e hora marcadas. */
function FaixaDeAvisos({ site, atual }: { site: Site; atual?: string }) {
  const avisos = site.avisosAgora(atual);
  if (!avisos.length) return null;
  return (
    <div className="site-avisos" role="region" aria-label="Avisos da casa" data-testid="avisos-da-casa">
      {avisos.map((a, i) => (
        <p key={i} className="site-avisos__item">
          <span>{a.texto}</span>
          {a.link && (
            <a href={a.link} {...(a.link.startsWith("https://") ? { target: "_blank", rel: "noopener noreferrer" } : {})}>
              {a.textoDoLink || "Saiba mais"}
            </a>
          )}
        </p>
      ))}
    </div>
  );
}

/**
 * Página do painel que não pôde ser lida (o banco não respondeu desde que o site subiu, ou a página saiu do ar): diz
 * isso em palavras simples e leva ao WhatsApp e ao cardápio.
 */
export function ForaDoAr({ site, atual, titulo }: { site: Site; atual?: string; titulo: string }) {
  return (
    <Casca site={site} atual={atual}>
      <section className="site-faixa site-g" aria-labelledby="fora-titulo">
        <div className="site-in site-texto">
          <h1 id="fora-titulo" className="site-titulo-pagina">
            {titulo}
          </h1>
          <p className="site-aviso" data-testid="pagina-fora-do-ar">
            Esta página está sendo atualizada. Tente de novo em 1 minuto.
          </p>
          <div className="site-acoes">
            <a className="site-botao" href="/cardapio">
              Ver cardápio
            </a>
            <a className="site-botao site-botao--contorno" href={site.links.whatsapp} target="_blank" rel="noopener noreferrer">
              Chamar no WhatsApp
            </a>
          </div>
        </div>
      </section>
    </Casca>
  );
}
