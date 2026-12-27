"use client";

import { AjudaNoCanto } from "../comum";
import { useTotem } from "../contexto";
import { ehDoCartao } from "../../fonte/tipos";
import { Icone } from "../icones";

/** Caso raro: pago, mas um item acabou no instante do pagamento. A devolução é automática (já existe no pedido online). */
export function TelaDevolucao() {
  const { devolucao, ir, formaDoFim } = useTotem();
  return (
    <section className="tela" aria-label="Pago, mas um item acabou">
      <AjudaNoCanto />
      <div className="conteudo problema">
        <div className="icone-grande icone-grande--info">
          <Icone nome="recomecar" />
        </div>
        <h1 className="titulo">Não conseguimos fazer seu pedido</h1>
        <p>
          Um item acabou no instante em que o pagamento chegou. <b>O valor volta sozinho</b> para a mesma conta, sem você fazer
          nada.
        </p>
        <div className="aviso aviso--info">
          <Icone nome="info" traco={2.2} />
          <span>
            {formaDoFim === "cartao" ? "Cartão: volta para o mesmo cartão; o prazo depende do banco do cartão." : "Pix: costuma voltar em poucos minutos."} Se precisar, a
            equipe do caixa consulta pelo número <b>{devolucao}</b>.
          </span>
        </div>
        <div className="acoes">
          <button type="button" className="botao botao--largo" onClick={() => ir("cardapio")}>
            Fazer outro pedido
          </button>
          <button type="button" className="link" onClick={() => ir("descanso")}>
            Encerrar
          </button>
        </div>
      </div>
    </section>
  );
}

/** Nada cobrado. Volta sozinho ao descanso em 20 s. */
export function TelaCancelado() {
  const { ir } = useTotem();
  return (
    <section className="tela" aria-label="Pedido cancelado">
      <AjudaNoCanto />
      <div className="conteudo problema">
        <div className="icone-grande icone-grande--neutro">
          <Icone nome="fechar" traco={2.2} />
        </div>
        <h1 className="titulo">Pedido cancelado</h1>
        <p>Nada foi cobrado. Quando quiser, é só começar de novo.</p>
        <div className="acoes">
          <button type="button" className="botao botao--largo" onClick={() => ir("descanso")}>
            Voltar ao início
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * H6: sem internet o totem não vende; manda ao caixa (H24: sempre aberto). Aqui não há "Chamar atendente": sem internet o
 * aviso não chegaria (como no protótipo). E a tela não diz que avisou a equipe: nada avisa daqui. O totem volta sozinho.
 */
export function TelaSemRede() {
  const { cobranca } = useTotem();
  return (
    <section className="tela" aria-label="Totem sem internet">
      <div className="conteudo problema problema--centro">
        <img className="logo-sem-rede" src="/marca/logo-completa.webp" alt="E-MOTION" />
        <div className="icone-grande icone-grande--erro">
          <Icone nome="semRede" />
        </div>
        <h1 className="titulo">Este totem está fora do ar agora</h1>
        <p>Faça seu pedido no caixa, por favor.</p>
        {cobranca && (
          <div className="aviso aviso--info">
            <Icone nome="info" traco={2.2} />
            <span>
              {ehDoCartao(cobranca) ? "Já pagou na maquininha?" : "Já pagou com Pix?"} <b>Espere aqui:</b> a senha aparece quando a internet voltar.
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
