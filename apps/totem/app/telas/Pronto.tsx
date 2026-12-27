"use client";

import { AjudaNoCanto, Qr, ResumoMini, horaDaqui } from "../comum";
import { useTotem } from "../contexto";
import { Icone } from "../icones";
import { horaCurta, nomeDoLugar } from "../senha-pronta";

/**
 * Pedido confirmado: senha grande, previsão e o que acontece quando ficar pronto (H3/H9, pedido do responsável em
 * 26/12/2026): Comer aqui, o atendente leva até a mesa (com o número ou a bancada que ficou no pedido, H90/H97); Levar, retire no
 * caixa. Nunca "retire no balcão".
 * H26: comprovante sempre (nota por QR, WhatsApp ou e-mail, impressão para quem quiser; a forma da nota depende do
 * contador). QR "acompanhe pelo celular", sem app. Volta sozinho ao descanso em 20 s.
 * H200 (26/12/2026): com a fonte REAL, enquanto não há contador (nota), impressora e canal de mensagem, a tela final NÃO
 * mostra os botões de WhatsApp, e-mail e imprimir; o QR da nota e o do acompanhe só aparecem quando o servidor manda a
 * imagem (nulo = nada, nunca o desenho de exemplo). A fonte fictícia continua mostrando tudo, com os QR de exemplo.
 */
export function TelaPronto() {
  const { pago, pedidoPago, feito, avisar, ir, fonte, formaDoFim } = useTotem();
  if (!pago || !feito) return null;
  const { modo, nome, talheres } = feito;
  const semente = Number(pago.senha) || 47;
  // Só a fonte fictícia desenha os QR de exemplo e mostra os botões que ainda não funcionam (H200).
  const exemplo = fonte.ficticia;
  const { notaQr, acompanharQr } = pago.comprovante;
  return (
    <section className="tela tela--pronto" aria-label="Pedido confirmado">
      <div className="conteudo pronto">
        <div className="pronto-cabeca">
          <div className="check" aria-hidden="true">
            <Icone nome="check" traco={3} />
          </div>
          <h1 className="titulo">Pedido confirmado!</h1>
        </div>
        <p className="pronto-guarde">{nome ? `${nome}, guarde` : "Guarde"} sua senha</p>
        <div className="senha" aria-label={`Senha ${pago.senha}`}>
          <span>Senha</span>
          <b>{pago.senha}</b>
        </div>
        <div className="pronto-info">
          <div>
            <small>Fica pronto por volta de</small>
            <b>{horaDaqui(pago.previsao.minutos, Date.parse(pago.previsao.agora ?? pago.pagoEm))}</b>
          </div>
          <div>
            <small>{modo === "aqui" ? "Comer aqui" : "Para levar"}</small>
            <b>
              {modo === "levar" ? "Quando ficar pronto, retire no caixa" : `Quando ficar pronto, o atendente leva até ${nomeDoLugar(pago.mesa) ?? "a sua mesa"}`}
            </b>
          </div>
        </div>
        {pedidoPago && (
          <ResumoMini
            revisao={pedidoPago}
            max={3}
            talheres={talheres}
            extra={
              <div className="pago-com">
                <span>{formaDoFim === "cartao" ? "Pago no cartão" : "Pago com Pix"}</span>
                <span>{horaCurta(pago.pagoEm)}</span>
              </div>
            }
          />
        )}
        {(exemplo || notaQr) && (
          <div className="cartao-escuro">
            <div className="qr-linha">
              <Qr imagem={notaQr} semente={4000 + semente} rotulo="QR Code do comprovante" />
              <div>
                <h2>Seu comprovante</h2>
                <p>Aponte a câmera para ver a nota.</p>
              </div>
            </div>
            {exemplo && (
              <div className="receber">
                <button type="button" className="botao botao--fantasma" onClick={() => avisar("Em breve: o totem vai pedir o seu WhatsApp")}>
                  <Icone nome="whatsapp" />
                  <span>Receber por WhatsApp</span>
                </button>
                <button type="button" className="botao botao--fantasma" onClick={() => avisar("Em breve: o totem vai pedir o seu e-mail")}>
                  <Icone nome="email" />
                  <span>
                    Receber por <span style={{ whiteSpace: "nowrap" }}>e-mail</span>
                  </span>
                </button>
                <button type="button" className="botao botao--fantasma" onClick={() => avisar("Em breve: impressão (depende da impressora do totem)")}>
                  <Icone nome="imprimir" />
                  <span>Imprimir comprovante</span>
                </button>
              </div>
            )}
          </div>
        )}
        {(exemplo || acompanharQr) && (
          <div className="cartao-escuro">
            <div className="qr-linha">
              <Qr imagem={acompanharQr} semente={900 + semente} rotulo="QR Code para acompanhar o pedido" />
              <div>
                <h2>Acompanhe pelo celular</h2>
                <p>Veja quando ficar pronto, sem precisar do app.</p>
              </div>
            </div>
          </div>
        )}
        <div className="volta">
          <div className="barrinha" aria-hidden="true">
            <i />
          </div>
          {/* Chamar atendente embaixo (no alto ele cobriria o título). */}
          <div className="volta-acoes">
            <AjudaNoCanto />
            <button type="button" className="link" onClick={() => ir("descanso")}>
              Novo pedido
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
