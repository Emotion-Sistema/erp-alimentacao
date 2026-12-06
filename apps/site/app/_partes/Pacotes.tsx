import type { AbaDePacotes } from "../conteudo";
import { CAIXA_INDIVIDUAL, SELO_DOS_PACOTES } from "../conteudo";
import { Foto } from "./Foto";

/** Link que já marca o serviço (e o pacote) no formulário de orçamento. Sem JavaScript, a página volta com ele marcado. */
export function linkDoOrcamento(servico: string, pacote?: string, extra = ""): string {
  const q = new URLSearchParams({ servico, ...(pacote ? { pacote } : {}) });
  return `/para-empresas?${q.toString()}${extra}#orcamento`;
}

/**
 * Fotos, frase de onde e para quem e os 3 pacotes de uma aba (protótipo v20, pacotesHtml()). Sem preço:
 * o valor vai na proposta (decisão 0040). Cada pacote tem "Pedir orçamento deste", que marca o serviço e o
 * pacote no formulário.
 */
export function PainelDePacotes({ aba, abaNoLink }: { aba: AbaDePacotes; abaNoLink?: string }) {
  const extra = abaNoLink ? `&aba=${abaNoLink}` : "";
  return (
    <>
      <ul className="site-pac-fotos">
        {aba.fotos.map((f) => (
          <li key={f.nome}>
            <figure>
              <Foto nome={f.nome} alt={f.alt} />
              <figcaption>{f.legenda}</figcaption>
            </figure>
          </li>
        ))}
      </ul>
      <p className="site-pac-txt">
        <b>{aba.onde}</b> <span>{aba.quem} · valor na proposta</span>
      </p>
      <ul className="site-pacotes">
        {aba.pacotes.map((p) => (
          <li key={p.nome} className={p.destaque ? "site-pacote site-pacote--destaque" : "site-pacote"} data-testid="pacote">
            {p.destaque && <span className="site-pacote__selo">Mais pedido</span>}
            <h3>{p.nome}</h3>
            <p className="site-pacote__para">{p.para}</p>
            <ul>
              {p.itens.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
            <p className="site-pacote__selos">{SELO_DOS_PACOTES}</p>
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
      {aba.codigo === "coffee" && (
        <div className="site-caixa-ind">
          <Foto nome={CAIXA_INDIVIDUAL.foto.nome} alt={CAIXA_INDIVIDUAL.foto.alt} />
          <div>
            <b>{CAIXA_INDIVIDUAL.titulo}</b>
            <span>{CAIXA_INDIVIDUAL.texto}</span>
          </div>
          <a className="site-botao site-botao--contorno" href={linkDoOrcamento("coffee_break", "Caixa individual", extra)} data-servico="coffee_break" data-pacote="Caixa individual">
            Pedir em caixa
          </a>
        </div>
      )}
    </>
  );
}
