"use client";

import { useEffect, useState } from "react";
import { AjudaNoCanto, Etapas, Topo, reais } from "../comum";
import { useTotem } from "../contexto";
import { ehDoCartao } from "../../fonte/tipos";
import { DesenhoCartao, Icone } from "../icones";

/** Quanto falta para a maquininha deixar de esperar o cartão (3 min, a hora do servidor trazida para o relógio daqui). */
function useEspera(venceEm: string | undefined): string {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setAgora(Date.now()), 1_000);
    return () => window.clearInterval(t);
  }, []);
  if (!venceEm) return "3:00";
  const s = Math.max(0, Math.ceil((Date.parse(venceEm) - agora) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Cartão (T5-2c, H297 a H304): o valor foi à maquininha ao lado do totem. Só segue quando o provedor confirma, pela fonte (nunca
 * pela tela). Cancelar e trocar a forma perguntam à maquininha primeiro: se ela não deixar (a pessoa está pagando nela), a tela
 * continua aqui, com a frase.
 */
export function TelaCartao() {
  const { cobranca, encerrando, trocarFormaDePagar, cancelarPedido, erro } = useTotem();
  const cartao = ehDoCartao(cobranca) ? cobranca : null;
  const espera = useEspera(cartao?.venceEm);
  if (!cartao) return null;
  return (
    <section className="tela" aria-label="Pagar com cartão">
      <Topo />
      <Etapas />
      <div className="conteudo pix cartao">
        <h1 className="titulo">Pague no cartão</h1>
        <div className="pix-valor">{reais(cartao.valorCentavos)}</div>
        <div className="cartao-maquininha" role="img" aria-label="Maquininha de cartão">
          <DesenhoCartao />
          <p>
            <b>Aproxime ou insira o cartão na maquininha ao lado</b>
          </p>
        </div>
        <div className="relogio">
          <Icone nome="relogio" traco={2.4} />
          A maquininha espera por <span>{espera}</span>
        </div>
        <div className="passos">
          <div className="passo">
            <b>1</b>
            <br />
            Na maquininha ao lado, confira o valor
          </div>
          <div className="passo">
            <b>2</b>
            <br />
            Aproxime ou insira o cartão e siga o que ela pedir
          </div>
          <div className="passo">
            <b>3</b>
            <br />
            Aprovado, aqui aparece sozinho
          </div>
        </div>
        <div className="esperando" role="status">
          <div className="giro" aria-hidden="true" />
          {encerrando ? "Cancelando na maquininha…" : "Aguardando a maquininha…"}
        </div>
        {erro && (
          <div className="aviso aviso--alerta" role="alert">
            <Icone nome="alerta" />
            <span>{erro}</span>
          </div>
        )}
        <div className="rodape-tela">
          <button type="button" className="link" disabled={encerrando} onClick={trocarFormaDePagar}>
            ‹ Trocar a forma de pagar
          </button>
          <button type="button" className="link" disabled={encerrando} onClick={cancelarPedido}>
            Cancelar
          </button>
        </div>
      </div>
    </section>
  );
}

const TITULO = {
  recusado: "O cartão não foi aprovado",
  vencido: "O pagamento no cartão não foi feito",
  sem_confirmacao: "Não conseguimos confirmar o pagamento",
  pix_sem_confirmacao: "Não conseguimos confirmar o pagamento",
} as const;

/**
 * O cartão acabou sem a senha. Recusado ou vencido: o provedor disse que nada foi cobrado, e o pedido continua guardado. Sem
 * confirmação: NUNCA "nada foi cobrado" (a maquininha não disse), nem a senha; se ela cobrar, o valor volta sozinho, e a equipe
 * confere. Daqui não se vai para "Pedido cancelado" (que diz "nada foi cobrado"): o início é direto.
 */
export function TelaFimDoCartao() {
  const { fimDoCartao, carrinho, pagarComCartao, ir, cancelarPedido, voltarAoInicio, chamarAtendente, erro, situacao, semConfirmacaoNoPedido } = useTotem();
  const [tentando, setTentando] = useState(false);
  const fim = fimDoCartao ?? "sem_confirmacao";
  const semConfirmacao = fim === "sem_confirmacao" || fim === "pix_sem_confirmacao";
  const comPedido = carrinho.length > 0;
  const temCartao = !!situacao?.formasDePagar.includes("cartao");
  return (
    <section className="tela" aria-label={TITULO[fim]}>
      <AjudaNoCanto />
      <div className="conteudo problema">
        <div className="icone-grande icone-grande--aviso">
          <Icone nome={semConfirmacao ? "alerta" : "cartao"} />
        </div>
        <h1 className="titulo">{TITULO[fim]}</h1>
        {fim === "pix_sem_confirmacao" ? (
          <p>
            O banco não confirmou o Pix a tempo, e o pedido não foi feito. <b>Se o valor foi pago, ele volta sozinho.</b> Chame o atendente para conferir.
          </p>
        ) : semConfirmacao ? (
          <p>
            A maquininha não confirmou nem negou o pagamento. <b>Se o valor for cobrado, ele volta sozinho.</b> Chame o atendente para conferir.
          </p>
        ) : (
          <p>
            <b>{semConfirmacaoNoPedido ? "Nada foi cobrado nesta tentativa." : "Nada foi cobrado."}</b> {comPedido ? "Seu pedido continua guardado aqui." : "Quando quiser, é só começar de novo."}
          </p>
        )}
        {erro && (
          <div className="aviso aviso--alerta" role="alert">
            <Icone nome="alerta" />
            <span>{erro}</span>
          </div>
        )}
        <div className="acoes">
          {semConfirmacao && (
            <button type="button" className="botao botao--largo" onClick={chamarAtendente}>
              Chamar atendente
            </button>
          )}
          {!semConfirmacao && comPedido && temCartao && (
            <button
              type="button"
              className="botao botao--largo"
              disabled={tentando}
              onClick={async () => {
                setTentando(true);
                await pagarComCartao();
                setTentando(false);
              }}
            >
              Tentar de novo no cartão
            </button>
          )}
          {comPedido && (
            <button type="button" className="botao botao--claro botao--largo" onClick={() => ir("pagamento")}>
              Pagar de outro jeito
            </button>
          )}
          {comPedido && !semConfirmacao ? (
            <button type="button" className="link" onClick={cancelarPedido}>
              Cancelar pedido
            </button>
          ) : (
            <button type="button" className={comPedido ? "link" : "botao botao--largo"} onClick={voltarAoInicio}>
              Voltar ao início
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
