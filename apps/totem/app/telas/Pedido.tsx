"use client";

import { AvisoDaRevisao, Etapas, FaixaCozinhaCheia, Foto, Quantidade, Topo, horaDaqui, itensTexto, pontosTexto, reais } from "../comum";
import { useTotem } from "../contexto";
import { Icone } from "../icones";

/**
 * Seu pedido: conferir e seguir. SEM sugestões aqui (decisão do responsável, 22/12/2026: a única sugestão do pedido é o
 * "Combina com" do produto). Para levar: a sacola sempre vai; talheres e guardanapo são perguntados (padrão: não preciso).
 */
export function TelaPedido() {
  const { carrinho, revisao, modo, trocarModo, talheres, setTalheres, mudarQuantidade, ir } = useTotem();

  let corpo;
  if (!carrinho.length)
    corpo = (
      <div className="vazio">
        <h1 className="titulo">Seu pedido está vazio</h1>
        <p>Volte ao cardápio e escolha o que quiser.</p>
        <button type="button" className="botao" onClick={() => ir("cardapio")}>
          Ver o cardápio
        </button>
      </div>
    );
  else
    corpo = (
      <>
        <p className="modo-linha">
          {modo === "aqui" ? "Comer aqui" : "Para levar"}{" "}
          <button type="button" className="link" onClick={trocarModo}>
            trocar para {modo === "aqui" ? "levar" : "comer aqui"}
          </button>
        </p>
        <h1 className="titulo">Seu pedido</h1>
        <AvisoDaRevisao />
        {revisao?.avisos.map((a) => (
          <div key={a} className="aviso aviso--alerta" role="alert">
            <Icone nome="alerta" />
            <span>{a}</span>
          </div>
        ))}
        <ul className="linhas">
          {carrinho.map((l, i) => {
            const r = revisao?.linhas[i];
            return (
              <li key={l.chave} className="linha">
                <div className="foto">
                  <Foto src={r?.foto ?? null} alt="" selo={false} />
                </div>
                <div>
                  <div className="linha-nome">{r?.nome ?? "…"}</div>
                  {r?.detalhe && <div className="linha-detalhe">{r.detalhe}</div>}
                  <div className="linha-acoes">
                    <Quantidade
                      valor={l.quantidade}
                      rotulo={r?.nome ?? "item"}
                      podeMenos
                      iconeDeTirar={l.quantidade === 1}
                      menos={() => mudarQuantidade(l.chave, -1)}
                      mais={() => mudarQuantidade(l.chave, 1)}
                    />
                  </div>
                </div>
                <span className="preco">{r ? reais(r.totalCentavos) : ""}</span>
              </li>
            );
          })}
        </ul>
        {modo === "levar" && (
          <fieldset className="grupo talheres">
            <div className="grupo-cabeca">
              <b>Precisa de talheres e guardanapo?</b>
              <span className="suave">A sacola já vai junto</span>
            </div>
            <div className="opcoes">
              <button type="button" className="opcao" aria-pressed={talheres} onClick={() => setTalheres(true)}>
                <span className="marca">
                  <Icone nome="check" traco={3} />
                </span>
                Quero talheres e guardanapo
              </button>
              <button type="button" className="opcao" aria-pressed={!talheres} onClick={() => setTalheres(false)}>
                <span className="marca">
                  <Icone nome="check" traco={3} />
                </span>
                Não preciso
              </button>
            </div>
          </fieldset>
        )}
        {revisao && (
          <>
            <dl className="contas">
              <dt>Produtos</dt>
              <dd>{reais(revisao.totalCentavos)}</dd>
              <dt className="total">Total</dt>
              <dd className="total">{reais(revisao.totalCentavos)}</dd>
            </dl>
            {/* PR T3b parte 2a (H14): com a conta do app confirmada, os pontos que o pedido dá quando for pago. */}
            {revisao.pontos !== null && revisao.pontos > 0 && (
              <p className="pontos-do-pedido" aria-live="polite">
                Você ganha {pontosTexto(revisao.pontos)} quando o pedido for pago.
              </p>
            )}
            <div className="previsao">
              <Icone nome="relogio" />
              <span>
                Cozinha agora: <b>{revisao.previsao.faixa}</b>
                <br />
                <span className="suave">previsto para {horaDaqui(revisao.previsao.minutos, revisao.previsao.agora ? Date.parse(revisao.previsao.agora) : undefined)}, contando a partir do pagamento</span>
              </span>
            </div>
          </>
        )}
      </>
    );

  return (
    <section className="tela" aria-label="Seu pedido">
      <Topo />
      <Etapas />
      <FaixaCozinhaCheia />
      <div className="conteudo pedido">{corpo}</div>
      <div className="barra">
        <button type="button" className="link" onClick={() => ir("cardapio")}>
          ‹ Pedir mais
        </button>
        <div className="barra-info" style={{ textAlign: "right" }} aria-live="polite">
          <b>{reais(revisao?.totalCentavos ?? 0)}</b>
          <span>{itensTexto(revisao?.quantidadeDeItens ?? 0)}</span>
        </div>
        <button type="button" className="botao" onClick={() => ir("nome")} disabled={!revisao?.podePagar}>
          Continuar
        </button>
      </div>
    </section>
  );
}
