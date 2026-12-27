"use client";

import { useEffect, useState } from "react";
import { AjudaNoCanto, AvisoDaRevisao, Etapas, Qr, Topo, reais } from "../comum";
import { useTotem } from "../contexto";
import { ehDoCartao } from "../../fonte/tipos";
import { DesenhoCartao, DesenhoPix, Icone } from "../icones";

/**
 * Como pagar. H10: o Pix sempre; o cartão só com a maquininha ligada a este totem e o provedor no servidor (T5-2c, H299). Sem
 * isso, o cartão aparece "Em breve". As duas formas cobram o mesmo total, o último que a pessoa viu.
 */
export function TelaPagamento() {
  const { revisao, situacao, pagarComPix, pagarComCartao, erro, voltarDoPagamento } = useTotem();
  const [gerando, setGerando] = useState(false);
  const temCartao = !!situacao?.formasDePagar.includes("cartao");
  return (
    <section className="tela" aria-label="Como pagar">
      <Topo />
      <Etapas />
      <div className="conteudo pagar">
        <div>
          <p className="sobre">Pagamento</p>
          <h1 className="titulo">Como você quer pagar?</h1>
        </div>
        <div className="pagar-total">
          <span className="suave">Total do pedido</span>
          <b>{reais(revisao?.totalCentavos ?? 0)}</b>
        </div>
        <div className="formas">
          <button
            type="button"
            className="forma forma--pix"
            disabled={gerando || !revisao?.podePagar}
            onClick={async () => {
              setGerando(true);
              await pagarComPix();
              setGerando(false);
            }}
          >
            <DesenhoPix />
            <div>
              <b>Pix</b>
              <span>Aponte a câmera do app do seu banco para o QR Code</span>
            </div>
            <svg className="seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden="true">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </button>
          <button
            type="button"
            className="forma forma--cartao"
            aria-disabled={!temCartao || undefined}
            disabled={!temCartao || gerando || !revisao?.podePagar}
            onClick={async () => {
              setGerando(true);
              await pagarComCartao();
              setGerando(false);
            }}
          >
            <DesenhoCartao />
            <div>
              <b>Cartão</b>
              <span>{temCartao ? "Crédito ou débito, na maquininha ao lado do totem" : "Em breve. Por enquanto, pague com Pix ou no caixa"}</span>
            </div>
            <svg className="seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden="true">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
        <AvisoDaRevisao />
        {erro && (
          <div className="aviso aviso--alerta" role="alert">
            <Icone nome="alerta" />
            <span>{erro}</span>
          </div>
        )}
        <div className="rodape-tela">
          <button type="button" className="link" onClick={voltarDoPagamento}>
            ‹ Voltar
          </button>
          <span className="suave">Pagamento protegido. O totem não guarda dados do cartão.</span>
        </div>
      </div>
    </section>
  );
}

function useRelogio(venceEm: string | undefined): string {
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setAgora(Date.now()), 1_000);
    return () => window.clearInterval(t);
  }, []);
  if (!venceEm) return "15:00";
  const s = Math.max(0, Math.ceil((Date.parse(venceEm) - agora) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Pix: QR na tela, vence em 15 min. Só segue quando o banco confirma pela fonte (nunca pela tela). */
export function TelaPix() {
  const { cobranca, encerrando, trocarFormaDePagar, cancelarPedido, erro } = useTotem();
  const pix = cobranca && !ehDoCartao(cobranca) ? cobranca : null;
  const relogio = useRelogio(pix?.venceEm);
  if (!pix) return null;
  return (
    <section className="tela" aria-label="Pagar com Pix">
      <Topo />
      <Etapas />
      <div className="conteudo pix">
        <h1 className="titulo">Pague com Pix</h1>
        <div className="pix-valor">{reais(pix.valorCentavos)}</div>
        <Qr imagem={pix.qrImagem} semente={pix.id.length * 97 + 13} rotulo="QR Code do Pix" />
        <div className="relogio">
          <Icone nome="relogio" traco={2.4} />
          Vence em <span>{relogio}</span>
        </div>
        <div className="passos">
          <div className="passo">
            <b>1</b>
            <br />
            Abra o app do seu banco e escolha <strong>Pagar com Pix</strong>
          </div>
          <div className="passo">
            <b>2</b>
            <br />
            Aponte a câmera para o QR Code acima
          </div>
          <div className="passo">
            <b>3</b>
            <br />
            Confirme no banco. Aqui aparece sozinho
          </div>
        </div>
        <div className="esperando" role="status">
          <div className="giro" aria-hidden="true" />
          {encerrando ? "Cancelando…" : "Aguardando a confirmação do banco…"}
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
            Cancelar pedido
          </button>
        </div>
      </div>
    </section>
  );
}

/** Pix venceu: nada cobrado; o pedido continua guardado para gerar outro código. */
export function TelaVencido() {
  const { pagarComPix, ir, cancelarPedido, erro, semConfirmacaoNoPedido } = useTotem();
  return (
    <section className="tela" aria-label="Pix venceu">
      <AjudaNoCanto />
      <div className="conteudo problema">
        <div className="icone-grande icone-grande--aviso">
          <Icone nome="relogio" />
        </div>
        <h1 className="titulo">O tempo do Pix acabou</h1>
        <p>
          <b>{semConfirmacaoNoPedido ? "Nada foi cobrado nesta tentativa." : "Nada foi cobrado."}</b> Seu pedido continua guardado aqui. Quer gerar um novo código?
        </p>
        {erro && (
          <div className="aviso aviso--alerta" role="alert">
            <Icone nome="alerta" />
            <span>{erro}</span>
          </div>
        )}
        <div className="acoes">
          <button type="button" className="botao botao--largo" onClick={() => void pagarComPix()}>
            Gerar novo Pix
          </button>
          <button type="button" className="botao botao--claro botao--largo" onClick={() => ir("pagamento")}>
            Pagar de outro jeito
          </button>
          <button type="button" className="link" onClick={cancelarPedido}>
            Cancelar pedido
          </button>
        </div>
      </div>
    </section>
  );
}
