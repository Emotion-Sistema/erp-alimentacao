"use client";

import { pontosTexto, Qr, Topo } from "../comum";
import { useTotem } from "../contexto";
import { DesenhoComerAqui, DesenhoLevar, Icone } from "../icones";

/**
 * H3: comer aqui ou levar. H4: pedir sem cadastro é o caminho normal. H24: o caixa está sempre aberto.
 * Conta do app (PR T3b, H11 a H16): o cartão "Tem o app?" mostra, ao tocar "Tenho o app", um QR que vale 2 minutos e uma vez
 * só. Conectada, a conta aparece só pelo primeiro nome e os pontos (H15), e a pessoa escolhe aqui onde vai comer.
 */
export function TelaInicio() {
  const { escolherModo, ir } = useTotem();
  return (
    <section className="tela" aria-label="Início">
      <Topo comModo={false} />
      <div className="conteudo inicio">
        <div>
          <p className="sobre">Olá!</p>
          <h1 className="titulo">Onde você vai comer?</h1>
        </div>
        <div className="escolhas">
          <button type="button" className="escolha" onClick={() => escolherModo("aqui")}>
            <DesenhoComerAqui />
            <b>Comer aqui</b>
            <span>O atendente leva até a sua mesa</span>
          </button>
          <button type="button" className="escolha" onClick={() => escolherModo("levar")}>
            <DesenhoLevar />
            <b>Levar</b>
            <span>Embalado para viagem</span>
          </button>
        </div>
        <CartaoDoApp />
        <div className="inicio-rodape">
          <button type="button" className="link" onClick={() => ir("descanso")}>
            ‹ Voltar
          </button>
          <span className="suave" style={{ fontSize: 24 }}>
            Prefere pedir no caixa? Ele está sempre aberto.
          </span>
        </div>
      </div>
    </section>
  );
}

function CartaoDoApp() {
  const { conta, cartaoDoApp, pedirQrDaConta, fecharQrDaConta, abrirJanela } = useTotem();
  if (conta)
    return (
      <section className="app-cartao app-ok" aria-label="Conta do app conectada">
        <div className="app-ok-marca" aria-hidden="true">
          <Icone nome="check" traco={3} />
        </div>
        <div>
          <h2>Conectado ao seu app</h2>
          <p>
            Olá{conta.primeiroNome ? `, ${conta.primeiroNome}` : ""}!{conta.pontos !== null && ` Você tem ${pontosTexto(conta.pontos)}.`} Agora é só escolher acima onde
            vai comer.
          </p>
          <button type="button" className="link" style={{ paddingLeft: 0 }} onClick={() => abrirJanela("sair")}>
            Não é você? Sair
          </button>
        </div>
      </section>
    );
  if (cartaoDoApp.estado === "qr")
    return (
      <section className="app-cartao" aria-label="Conectar com o app">
        <div>
          <Qr imagem={cartaoDoApp.qr.qrImagem} semente={Number(cartaoDoApp.qr.codigoId) * 311} rotulo="QR Code para conectar o app" />
          <div className="qr-renova" key={cartaoDoApp.qr.codigoId}>
            <i />
            muda a cada uso
          </div>
        </div>
        <div>
          <h2>Aponte a câmera do celular</h2>
          <p>Abra o código no celular e toque em Conectar. Ele vale 2 minutos e uma vez só.</p>
          <p>O totem mostra só seu primeiro nome e seus pontos.</p>
          <button type="button" className="link" style={{ paddingLeft: 0 }} onClick={fecharQrDaConta}>
            Agora não
          </button>
        </div>
      </section>
    );
  return (
    <section className="app-cartao" aria-label="Tem o app?">
      <div className="app-cartao-icone" aria-hidden="true">
        <Icone nome="app" />
      </div>
      <div>
        <h2>{cartaoDoApp.estado === "vencido" ? "O código venceu" : "Tem o app E-MOTION?"}</h2>
        {cartaoDoApp.estado === "erro" ? (
          <p role="alert">{cartaoDoApp.mensagem}</p>
        ) : cartaoDoApp.estado === "vencido" ? (
          <p>Por segurança, cada código vale 2 minutos. Toque para ver um novo.</p>
        ) : (
          <p>Use sua conta e ganhe pontos e descontos neste pedido.</p>
        )}
        <p>
          <b>Não tem? Sem problema:</b> é só escolher acima e pedir sem cadastro.
        </p>
        <button type="button" className="botao app-botao" onClick={pedirQrDaConta}>
          <Icone nome="app" />
          {cartaoDoApp.estado === "fechado" ? "Tenho o app" : "Mostrar outro código"}
        </button>
      </div>
    </section>
  );
}
