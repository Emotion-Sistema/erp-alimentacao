import type { ConteudoDe } from "@erp/dominio/site-cms";
import { ABAS_DE_PACOTES, type CodigoDaAba } from "../conteudo";
import { FotoDoPainel } from "./Foto";
import type { Site } from "./site";

/** Link que já marca o serviço (e o pacote) no formulário de orçamento. Sem JavaScript, a página volta com ele marcado. */
export function linkDoOrcamento(servico: string, pacote?: string, extra = ""): string {
  const q = new URLSearchParams({ servico, ...(pacote ? { pacote } : {}) });
  return `/para-empresas?${q.toString()}${extra}#orcamento`;
}

type ParaEmpresas = ConteudoDe<"para-empresas">;

/** A aba de pacotes do painel (Para empresas) com o serviço que ela marca no formulário. */
export function abaDoPainel(c: ParaEmpresas, codigo: CodigoDaAba) {
  return { ...c[codigo], codigo, servico: ABAS_DE_PACOTES.find((a) => a.codigo === codigo)!.servico };
}

/**
 * Fotos, frase de onde e para quem e os pacotes de uma aba (protótipo v20, pacotesHtml()), do painel. Sem preço:
 * o valor vai na proposta (decisão 0040). Cada pacote tem "Pedir orçamento deste", que marca o serviço e o
 * pacote no formulário.
 */
export function PainelDePacotes({ site, c, codigo, abaNoLink }: { site: Site; c: ParaEmpresas; codigo: CodigoDaAba; abaNoLink?: string }) {
  const aba = abaDoPainel(c, codigo);
  const extra = abaNoLink ? `&aba=${abaNoLink}` : "";
  return (
    <>
      <ul className="site-pac-fotos">
        {aba.fotos.map((f, i) => (
          <li key={i}>
            <figure>
              <FotoDoPainel foto={site.foto(f.foto)} />
              {f.legenda && <figcaption>{f.legenda}</figcaption>}
            </figure>
          </li>
        ))}
      </ul>
      <p className="site-pac-txt">
        <b>{aba.onde}</b> <span>{aba.quem} · valor na proposta</span>
      </p>
      <ul className="site-pacotes">
        {aba.pacotes.map((p, i) => (
          <li key={i} className={p.destaque ? "site-pacote site-pacote--destaque" : "site-pacote"} data-testid="pacote">
            {p.destaque && <span className="site-pacote__selo">Mais pedido</span>}
            <h3>{p.nome}</h3>
            <p className="site-pacote__para">{p.para}</p>
            <ul>
              {p.itens.map((item, j) => (
                <li key={j}>{item}</li>
              ))}
            </ul>
            <p className="site-pacote__selos">{c.selo}</p>
            <a
              className={p.destaque ? "site-botao site-botao--ambar" : "site-botao site-botao--contorno"}
              href={linkDoOrcamento(aba.servico, p.nome, extra)}
              data-servico={aba.servico}
              data-pacote={p.nome}
              aria-label={`Pedir orçamento do pacote ${p.nome} (${aba.aba})`}
            >
              Pedir orçamento deste
            </a>
          </li>
        ))}
      </ul>
      {codigo === "coffee" && (
        <div className="site-caixa-ind">
          <FotoDoPainel foto={site.foto(c.caixaIndividual.foto)} />
          <div>
            <b>{c.caixaIndividual.titulo}</b>
            <span>{c.caixaIndividual.texto}</span>
          </div>
          <a className="site-botao site-botao--contorno" href={linkDoOrcamento("coffee_break", "Caixa individual", extra)} data-servico="coffee_break" data-pacote="Caixa individual">
            Pedir em caixa
          </a>
        </div>
      )}
    </>
  );
}
