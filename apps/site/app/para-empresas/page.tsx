import { randomUUID } from "node:crypto";
import { connection } from "next/server";
import { SERVICOS_DE_EMPRESA, hojeNoFuso, type ServicoDeEmpresa } from "@erp/dominio/empresas";
import { Casca } from "../casca";
import {
  BOM_SABER,
  COMO_FUNCIONA,
  CONSENTIMENTO_DO_ORCAMENTO,
  DESCRICOES,
  EMPRESAS_ABERTURA,
  NOTA_DOS_PACOTES,
  PACOTES,
  PAGINAS_DE_SERVICO,
  PARA_EMPRESAS,
  PLANO_RECORRENTE,
  PRAZOS_DE_ANTECEDENCIA,
  SALAO_PARA_EVENTOS,
  type AbaDePacotes,
} from "../conteudo";
import { AbasDePacotes } from "../_partes/AbasDePacotes";
import { Foto } from "../_partes/Foto";
import { FormularioDeOrcamento } from "../_partes/FormularioDeOrcamento";
import { IconeDoSite } from "../_partes/Icones";
import { metadados } from "../_partes/metadados";
import { CAMPO_ARMADILHA, FUSO_DA_LOJA } from "../_partes/orcamento";
import { PainelDePacotes, linkDoOrcamento } from "../_partes/Pacotes";

export const metadata = metadados({
  titulo: "Para empresas",
  descricao: DESCRICOES.paraEmpresas,
  caminho: "/para-empresas",
  imagem: "para-empresas",
});

type Busca = { servico?: string | string[]; pacote?: string | string[]; aba?: string | string[] };

const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const ABA_DO_SERVICO: Partial<Record<ServicoDeEmpresa, AbaDePacotes["codigo"]>> = { coffee_break: "coffee", almoco: "almoco", noite: "noite" };

/**
 * Para empresas (E25.3, protótipo v20, decisão 0040). Sem preço nunca: o valor vai na proposta.
 * O que vem no endereço (?servico=, ?pacote=, ?aba=) só é aceito se for da lista do conteúdo: nada do
 * que a pessoa escreve no link volta para a página.
 */
export default async function ParaEmpresas({ searchParams }: { searchParams: Promise<Busca> }) {
  await connection();
  const sp = await searchParams;
  const servicoPedido = um(sp.servico);
  const servico = SERVICOS_DE_EMPRESA.find((s) => s === servicoPedido);
  const pacotesDoServico = PACOTES.filter((a) => a.servico === servico).flatMap((a) => a.pacotes.map((p) => p.nome));
  if (servico === "coffee_break") pacotesDoServico.push("Caixa individual");
  const pacotePedido = um(sp.pacote);
  const pacote = pacotesDoServico.find((p) => p === pacotePedido);
  const abaPedida = um(sp.aba);
  const aba = PACOTES.find((a) => a.codigo === abaPedida)?.codigo ?? (servico && ABA_DO_SERVICO[servico]) ?? "coffee";

  const paineis = Object.fromEntries(PACOTES.map((a) => [a.codigo, <PainelDePacotes key={a.codigo} aba={a} abaNoLink={a.codigo} />]));

  return (
    <Casca atual="/para-empresas">
      <section className="site-g" aria-labelledby="empresas-titulo">
        <div className="site-in site-hero">
          <div>
            <h1 id="empresas-titulo" className="site-titulo-pagina">
              {EMPRESAS_ABERTURA.titulo}
            </h1>
            <p className="site-hero__texto">{EMPRESAS_ABERTURA.texto}</p>
            <div className="site-acoes">
              <a className="site-botao" href="#orcamento">
                Pedir orçamento
              </a>
              <a className="site-botao site-botao--contorno" href="#pacotes">
                Ver os pacotes
              </a>
            </div>
          </div>
          <div className="site-mosaico">
            <Foto nome="cappuccino" alt="Cappuccino com chantili e canela" acima />
            <Foto nome="picanha-executivo" alt="Prato executivo de picanha com arroz e batatas" acima />
            <Foto nome="cheddar-emotion-bacon" alt="Hambúrguer com cheddar e bacon, com batatas fritas" acima />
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
          <AbasDePacotes abas={PACOTES.map((a) => ({ codigo: a.codigo, aba: a.aba }))} inicial={aba} paineis={paineis} />
          <p className="site-nota" style={{ marginTop: "1rem" }}>
            {NOTA_DOS_PACOTES}
          </p>
          <p className="site-apoio site-mais-sobre" style={{ marginTop: "0.75rem" }}>
            Saiba mais:{" "}
            {PAGINAS_DE_SERVICO.map((p, i) => (
              <span key={p.caminho}>
                {i > 0 && " · "}
                <a href={p.caminho}>{p.titulo}</a>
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
            {BOM_SABER.map((b) => (
              <div key={b.titulo}>
                <h3>{b.titulo}</h3>
                <ul>
                  {b.itens.map((i) => (
                    <li key={i}>{i}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="site-nota" style={{ marginTop: "0.75rem" }}>
            {NOTA_DOS_PACOTES}
          </p>
        </div>
      </section>

      <section className="site-faixa site-g site-cinza" aria-labelledby="recorrente-titulo">
        <div className="site-in site-recorr">
          <Foto nome={PLANO_RECORRENTE.foto.nome} alt={PLANO_RECORRENTE.foto.alt} />
          <div>
            <p className="site-sobre">{PLANO_RECORRENTE.sobre}</p>
            <h2 id="recorrente-titulo" className="site-h2">
              {PLANO_RECORRENTE.titulo}
            </h2>
            <p className="site-apoio" style={{ margin: "0.625rem 0 0.875rem" }}>
              {PLANO_RECORRENTE.texto}
            </p>
            <ul className="site-lista-ok">
              {PLANO_RECORRENTE.itens.map((i) => (
                <li key={i}>{i}</li>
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
              <p className="site-sobre">{SALAO_PARA_EVENTOS.sobre}</p>
              <h2 id="salao-titulo" className="site-h2">
                {SALAO_PARA_EVENTOS.titulo}
              </h2>
            </div>
            <a className="site-botao" href={linkDoOrcamento("noite")} data-servico="noite">
              Reservar o salão
            </a>
          </div>
          <div className="site-salao">
            {SALAO_PARA_EVENTOS.fotos.map((f) => (
              <figure key={f.nome}>
                <Foto nome={f.nome} alt={f.alt} />
                <figcaption>{f.legenda}</figcaption>
              </figure>
            ))}
          </div>
          <dl className="site-fatos">
            {SALAO_PARA_EVENTOS.fatos.map((f) => (
              <div key={f.destaque}>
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
            {COMO_FUNCIONA.map((e) => (
              <li key={e.titulo}>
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
              <li className="site-servico">
                <span className="site-icone">
                  <IconeDoSite nome="cafe" />
                </span>
                <div>
                  <b>{PLANO_RECORRENTE.titulo}</b>
                  <span>Semanal ou mensal, com nota no CNPJ.</span>
                </div>
              </li>
            </ul>
          </div>
          <div className="site-bloco">
            <FormularioDeOrcamento
              chave={randomUUID()}
              hoje={hojeNoFuso(FUSO_DA_LOJA)}
              servicoInicial={servico}
              pacoteInicial={pacote}
              prazos={PRAZOS_DE_ANTECEDENCIA}
              consentimento={CONSENTIMENTO_DO_ORCAMENTO}
              armadilha={CAMPO_ARMADILHA}
            />
          </div>
        </div>
      </section>
    </Casca>
  );
}
