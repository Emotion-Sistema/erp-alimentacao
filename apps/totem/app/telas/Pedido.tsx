"use client";

import { AvisoDaRevisao, Etapas, FaixaCozinhaCheia, Foto, Quantidade, Topo, horaDaqui, itensTexto, pontosTexto, reais } from "../comum";
import { useTotem } from "../contexto";
import { Icone } from "../icones";

/**
 * Seu pedido: conferir e seguir. SEM sugestões aqui (decisão do responsável, 22/12/2026: a única sugestão do pedido é o
 * "Combina com" do produto). Para levar: a sacola sempre vai; talheres e guardanapo são perguntados (padrão: não preciso).
 */
export function TelaPedido() {
  const { carrinho, revisao, modo, trocarModo, talheres, setTalheres, mudarQuantidade, receberDepois, ir, erro } = useTotem();
  const guardadas = revisao?.sobremesa?.depois.some(Boolean) ?? false;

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
                  {/* PR T2c (H17 a H19): a sobremesa agora ou depois de comer, só onde o servidor diz que pode. */}
                  {revisao?.sobremesa?.podeDepois[i] && (
                    <div className="quando-receber" role="group" aria-label={`Quando receber ${r?.nome ?? "a sobremesa"}`}>
                      <button type="button" className="opcao" aria-pressed={!l.depois} onClick={() => receberDepois(l.chave, false)}>
                        <span className="marca">
                          <Icone nome="check" traco={3} />
                        </span>
                        Agora
                      </button>
                      <button type="button" className="opcao" aria-pressed={!!l.depois} onClick={() => receberDepois(l.chave, true)} data-testid="sobremesa-depois">
                        <span className="marca">
                          <Icone nome="check" traco={3} />
                        </span>
                        Depois de comer
                      </button>
                    </div>
                  )}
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
        {guardadas && (
          <p className="aviso sobremesa-depois" role="status" data-testid="aviso-sobremesa-depois">
            <Icone nome="relogio" />
            <span>
              A sobremesa fica guardada e já paga. Quando terminar de comer, toque em <b>Pode preparar a sobremesa</b> no app. Se não
              tocar, ela vai para a cozinha sozinha em {revisao?.sobremesa?.prazoMinutos ?? 45} minutos.
            </span>
          </p>
        )}
        {revisao && (
          <>
            {/* PR T3b parte 2b: o desconto e a troca da conta conectada, com a confirmação no celular. */}
            {revisao.beneficios && <BeneficiosDoPedido />}
            {erro && (
              <div className="aviso aviso--alerta" role="alert">
                <Icone nome="alerta" />
                <span>{erro}</span>
              </div>
            )}
            <dl className="contas">
              <dt>Produtos</dt>
              <dd>{reais(revisao.subtotalCentavos)}</dd>
              {revisao.descontoCentavos > 0 && (
                <>
                  <dt>Desconto</dt>
                  <dd>−{reais(revisao.descontoCentavos)}</dd>
                </>
              )}
              {revisao.beneficios?.autorizada && revisao.beneficios.resgatePontos > 0 && (
                <>
                  <dt>Troca de pontos</dt>
                  <dd>{pontosTexto(revisao.beneficios.resgatePontos)}</dd>
                </>
              )}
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

/**
 * O desconto e a troca de pontos da conta conectada (PR T3b parte 2b, H113): o que a conta tem direito, os prêmios para
 * escolher e "Confirmar no celular". A tela mostra os 2 números; a pessoa os digita no celular dela. Só com a confirmação o
 * desconto e o prêmio entram no total. A tela é pública: o desconto aparece sem dizer de quê (H118).
 */
function BeneficiosDoPedido() {
  const { revisao, premios, alternarPremio, confirmacao, pedirConfirmacao, cancelarConfirmacao } = useTotem();
  const b = revisao?.beneficios;
  if (!b) return null;
  return (
    <section className="beneficios" aria-label="Desconto e pontos da sua conta">
      {b.desconto && (
        <p className="beneficio-desconto">
          {b.desconto.texto}: <b>−{reais(b.desconto.centavos)}</b>
          {!b.autorizada && <span className="suave"> (confirme no seu celular)</span>}
        </p>
      )}
      {b.disponiveis.length > 0 && (
        <div className="premios">
          <b>Trocar pontos{b.saldo !== null ? ` (você tem ${pontosTexto(b.saldo)})` : ""}</b>
          <div className="opcoes">
            {b.disponiveis.map((p) => (
              <button
                key={p.premioId}
                type="button"
                className="opcao"
                aria-pressed={premios.includes(p.premioId)}
                disabled={!p.disponivel || (b.saldo !== null && !premios.includes(p.premioId) && b.resgatePontos + p.pontos > b.saldo)}
                onClick={() => alternarPremio(p.premioId)}
              >
                <span className="marca">
                  <Icone nome="check" traco={3} />
                </span>
                {p.nome} · {pontosTexto(p.pontos)}
                {p.motivo && <span className="suave"> · {p.motivo}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
      {b.autorizada ? (
        <p className="confirmado" role="status">
          <Icone nome="check" traco={3} /> Confirmado no seu celular
        </p>
      ) : confirmacao?.estado === "aguardando" ? (
        <div className="confirmar-no-celular" role="status" aria-live="polite">
          <p>No seu celular, na página do totem, digite estes números:</p>
          <p className="digitos" data-testid="digitos-do-totem">
            {confirmacao.digitos}
          </p>
          <button type="button" className="link" onClick={cancelarConfirmacao}>
            Cancelar
          </button>
        </div>
      ) : (
        b.precisaConfirmar && (
          <button type="button" className="botao botao--claro" onClick={pedirConfirmacao}>
            Confirmar no celular
          </button>
        )
      )}
    </section>
  );
}
