import { randomUUID } from "node:crypto";
import { SERVICOS_DE_EMPRESA, hojeNoFuso, type ServicoDeEmpresa } from "@erp/dominio/empresas";
import type { ConteudoDe } from "@erp/dominio/site-cms";
import { Casca } from "../../casca";
import { ABAS_DE_PACOTES, CONSENTIMENTO_DO_ORCAMENTO, ICONES_DOS_SERVICOS, PAGINAS_DE_SERVICO, PRAZOS_DE_ANTECEDENCIA, type CodigoDaAba } from "../../conteudo";
import { AbasDePacotes } from "../AbasDePacotes";
import { FotoDoPainel } from "../Foto";
import { FormularioDeOrcamento } from "../FormularioDeOrcamento";
import { IconeDoSite } from "../Icones";
import { CAMPO_ARMADILHA, FUSO_DA_LOJA } from "../orcamento";
import { PainelDePacotes, linkDoOrcamento } from "../Pacotes";
import type { Site } from "../site";
import { Paragrafos } from "./Perguntas";

export type BuscaDeEmpresas = { servico?: string | string[]; pacote?: string | string[]; aba?: string | string[] };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * O que vem no endereço (?servico=, ?pacote=, ?aba=) só é aceito se for da lista: os serviços do formulário e os
 * pacotes do painel. Nada do que a pessoa escreve no link volta para a página.
 */
export function escolhasDoEndereco(c: ConteudoDe<"para-empresas">, sp: BuscaDeEmpresas): { servico?: ServicoDeEmpresa; pacote?: string; aba: CodigoDaAba } {
  const servicoPedido = um(sp.servico);
  const servico = SERVICOS_DE_EMPRESA.find((s) => s === servicoPedido);
  const pacotesDoServico = ABAS_DE_PACOTES.filter((a) => a.servico === servico).flatMap((a) => c[a.codigo].pacotes.map((p) => p.nome));
  if (servico === "coffee_break") pacotesDoServico.push("Caixa individual");
  const pacotePedido = um(sp.pacote);
  const pacote = pacotesDoServico.find((p) => p === pacotePedido);
  const abaPedida = um(sp.aba);
  const aba = ABAS_DE_PACOTES.find((a) => a.codigo === abaPedida)?.codigo ?? ABAS_DE_PACOTES.find((a) => a.servico === servico)?.codigo ?? "coffee";
  return { ...(servico ? { servico } : {}), ...(pacote ? { pacote } : {}), aba };
}

/**
 * Para empresas (E25.3, protótipo v20, decisão 0040; textos e fotos no painel desde a E25.4). Sem preço nunca:
 * o valor vai na proposta.
 */
export function PaginaParaEmpresas({ site, c, busca }: { site: Site; c: ConteudoDe<"para-empresas">; busca: BuscaDeEmpresas }) {
  const { servico, pacote, aba } = escolhasDoEndereco(c, busca);
  const paineis = Object.fromEntries(ABAS_DE_PACOTES.map((a) => [a.codigo, <PainelDePacotes key={a.codigo} site={site} c={c} codigo={a.codigo} abaNoLink={a.codigo} />]));

  return (
    <Casca site={site} atual="/para-empresas">
      <section className="site-g" aria-labelledby="empresas-titulo">
        <div className="site-in site-hero">
          <div>
            <h1 id="empresas-titulo" className="site-titulo-pagina">
              {c.abertura.titulo}
            </h1>
            <Paragrafos texto={c.abertura.texto} className="site-hero__texto" />
            <div className="site-acoes">
              <a className="site-botao" href="#orcamento">
                Pedir orçamento
              </a>
              <a className="site-botao site-botao--contorno" href="#pacotes">
                Ver os pacotes
              </a>
            </div>
            {/* Kit em PDF (E25.7): os mesmos textos e fotos desta página, para mandar a quem decide na empresa. */}
            <p style={{ marginTop: "0.75rem" }}>
              <a href="/para-empresas/kit.pdf" data-testid="kit-em-pdf">
                Baixar o kit para empresas (PDF)
              </a>
            </p>
          </div>
          <div className="site-mosaico">
            {c.fotosDaAbertura.map((f, i) => (
              <FotoDoPainel key={i} foto={site.foto(f.foto)} acima />
            ))}
          </div>
        </div>
      </section>

      <section id="pacotes" className="site-faixa site-g site-creme" aria-labelledby="pacotes-titulo">
        <div className="site-in">
          <h2 id="pacotes-titulo" className="site-h2" style={{ marginBottom: "0.375rem" }}>
            O que fazemos para empresas
          </h2>
          <p className="site-apoio" style={{ marginBottom: "1.125rem" }}>
            Escolha o tipo de encontro e veja os pacotes.
          </p>
          <AbasDePacotes abas={ABAS_DE_PACOTES.map((a) => ({ codigo: a.codigo, aba: c[a.codigo].aba }))} inicial={aba} paineis={paineis} />
          {c.nota && (
            <p className="site-nota" style={{ marginTop: "1rem" }}>
              {c.nota}
            </p>
          )}
          <p className="site-apoio site-mais-sobre" style={{ marginTop: "0.75rem" }}>
            Saiba mais:{" "}
            {PAGINAS_DE_SERVICO.map((p, i) => (
              <span key={p.caminho}>
                {i > 0 && " · "}
                <a href={p.caminho}>{site.pagina(p.chave, "servico")?.titulo ?? c[p.pacotes].aba}</a>
              </span>
            ))}
          </p>
        </div>
      </section>

      <section className="site-faixa site-g" aria-labelledby="bom-saber-titulo">
        <div className="site-in">
          <h2 id="bom-saber-titulo" className="site-h2" style={{ marginBottom: "1.25rem" }}>
            Bom saber antes de pedir
          </h2>
          <div className="site-bom">
            {c.bomSaber.map((b, i) => (
              <div key={i}>
                <h3>{b.titulo}</h3>
                <ul>
                  {b.itens.map((item, j) => (
                    <li key={j}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          {c.nota && (
            <p className="site-nota" style={{ marginTop: "0.75rem" }}>
              {c.nota}
            </p>
          )}
        </div>
      </section>

      <section className="site-faixa site-g site-cinza" aria-labelledby="recorrente-titulo">
        <div className="site-in site-recorr">
          <FotoDoPainel foto={site.foto(c.recorrente.foto)} />
          <div>
            <p className="site-sobre">{c.recorrente.sobre}</p>
            <h2 id="recorrente-titulo" className="site-h2">
              {c.recorrente.titulo}
            </h2>
            <Paragrafos texto={c.recorrente.texto} className="site-apoio" style={{ margin: "0.625rem 0 0.875rem" }} />
            <ul className="site-lista-ok">
              {c.recorrente.itens.map((item, i) => (
                <li key={i}>{item}</li>
              ))}
            </ul>
            <p style={{ marginTop: "1.125rem" }}>
              <a className="site-botao" href={linkDoOrcamento("recorrente")} data-servico="recorrente">
                Quero um plano recorrente
              </a>
            </p>
          </div>
        </div>
      </section>

      <section className="site-faixa site-g" aria-labelledby="salao-titulo">
        <div className="site-in">
          <div className="site-topo-secao">
            <div>
              <p className="site-sobre">{c.salao.sobre}</p>
              <h2 id="salao-titulo" className="site-h2">
                {c.salao.titulo}
              </h2>
            </div>
            <a className="site-botao" href={linkDoOrcamento("noite")} data-servico="noite">
              Reservar o salão
            </a>
          </div>
          <div className="site-salao">
            {c.salao.fotos.map((f, i) => (
              <figure key={i}>
                <FotoDoPainel foto={site.foto(f.foto)} />
                {f.legenda && <figcaption>{f.legenda}</figcaption>}
              </figure>
            ))}
          </div>
          <dl className="site-fatos">
            {c.salao.fatos.map((f, i) => (
              <div key={i}>
                <dt>{f.destaque}</dt>
                <dd>{f.texto}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="site-faixa site-g site-cinza" aria-labelledby="como-titulo">
        <div className="site-in">
          <h2 id="como-titulo" className="site-h2" style={{ marginBottom: "1.375rem" }}>
            Como funciona
          </h2>
          <ol className="site-etapas">
            {c.comoFunciona.map((e, i) => (
              <li key={i}>
                <b>{e.titulo}</b>
                <span className="site-apoio">{e.texto}</span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="orcamento" className="site-faixa site-g" aria-labelledby="orcamento-titulo">
        <div className="site-in site-lado site-lado--topo">
          <div>
            <h2 id="orcamento-titulo" className="site-h2">
              Pedir orçamento
            </h2>
            <p className="site-apoio" style={{ margin: "0.625rem 0 1.25rem" }}>
              Respondemos em horário comercial no mesmo dia, pelo WhatsApp ou e-mail que você informar.
            </p>
            <ul className="site-servicos">
              {c.servicos.map((s, i) => (
                <li key={i} className="site-servico">
                  <span className="site-icone">
                    <IconeDoSite nome={ICONES_DOS_SERVICOS[i] ?? "cafe"} />
                  </span>
                  <div>
                    <b>{s.titulo}</b>
                    <span>{s.texto}</span>
                  </div>
                </li>
              ))}
              <li className="site-servico">
                <span className="site-icone">
                  <IconeDoSite nome="cafe" />
                </span>
                <div>
                  <b>{c.recorrente.titulo}</b>
                  <span>Semanal ou mensal, com nota no CNPJ.</span>
                </div>
              </li>
            </ul>
          </div>
          <div className="site-bloco">
            {site.previa ? (
              <p className="site-aviso">Na prévia o formulário não aparece. No site, ele fica aqui.</p>
            ) : (
              <FormularioDeOrcamento
                chave={randomUUID()}
                hoje={hojeNoFuso(FUSO_DA_LOJA)}
                servicoInicial={servico}
                pacoteInicial={pacote}
                prazos={PRAZOS_DE_ANTECEDENCIA}
                consentimento={CONSENTIMENTO_DO_ORCAMENTO}
                armadilha={CAMPO_ARMADILHA}
              />
            )}
          </div>
        </div>
      </section>
    </Casca>
  );
}
