"use client";

import { useEffect, useRef, useState } from "react";
import { useTotem, type Acessibilidade, type FimDeAntes } from "../contexto";
import { Icone } from "../icones";

/** H8: aviso de 15 s antes de apagar o pedido. */
export const SEGUNDOS_DO_AVISO = 15;

const OPCOES_ACESS: [keyof Acessibilidade, string, string][] = [
  ["letra", "Letra maior", "Textos maiores na tela"],
  ["contraste", "Alto contraste", "Fundo branco, letras pretas e bordas fortes"],
  ["alcance", "Tela mais baixa", "Tudo o que se toca desce para a parte de baixo"],
];

function Inatividade({ aoAcabarOTempo }: { aoAcabarOTempo: () => void }) {
  const { fecharJanela } = useTotem();
  const [s, setS] = useState(SEGUNDOS_DO_AVISO);
  const acabou = useRef(false);
  useEffect(() => {
    const t = window.setInterval(() => setS((x) => x - 1), 1_000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    if (s > 0 || acabou.current) return;
    acabou.current = true;
    aoAcabarOTempo();
  }, [s, aoAcabarOTempo]);
  return (
    <div className="veu">
      <div className="janela" role="alertdialog" aria-modal="true" aria-labelledby="inativo-titulo">
        <h2 id="inativo-titulo">Ainda está aí?</h2>
        <p>Por segurança, seu pedido será apagado em</p>
        <div className="contagem" aria-live="assertive">
          {Math.max(0, s)}
        </div>
        <div className="acoes">
          <button type="button" className="botao botao--claro" onClick={aoAcabarOTempo}>
            Recomeçar
          </button>
          <button type="button" className="botao" onClick={fecharJanela}>
            Continuar
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * A senha (ou a devolução) de um pedido pago antes de o totem reiniciar, por cima do pedido que alguém já está montando. Quem
 * está ali quase sempre é quem pagou; se for outro, vê só o número e segue. Sai sozinha em 20 s, e o pedido continua embaixo.
 * Antiga (mais de 30 minutos): só avisa, sem a senha, antes de deixar pagar outro.
 */
function PedidoDeAntes({ antes: { modo, fim, antiga } }: { antes: FimDeAntes }) {
  const { fecharFimDeAntes } = useTotem();
  return (
    <div className="veu">
      <div className="janela" role="alertdialog" aria-modal="true" aria-labelledby="antes-titulo" aria-describedby="antes-texto">
        {antiga ? (
          <>
            <h2 id="antes-titulo">{fim.estado === "pago" ? "Alguém pagou e não viu a senha" : "Um pedido pago não pôde ser feito"}</h2>
            <p id="antes-texto">
              Foi neste totem, há mais de 30 minutos{fim.estado === "pago" ? "" : ", e o valor volta sozinho"}. <b>É seu? Procure o caixa</b> antes de pagar outro.
            </p>
          </>
        ) : fim.estado === "pago" ? (
          <>
            <h2 id="antes-titulo">Senha do pedido anterior</h2>
            <div className="contagem" aria-label={`Senha ${fim.senha}`}>
              {fim.senha}
            </div>
            <p id="antes-texto">
              Um pedido pago neste totem ainda não tinha mostrado a senha. É seu? Guarde o número:{" "}
              {modo === "levar" ? "quando ficar pronto, retire no caixa." : "o atendente leva quando ficar pronto."}
            </p>
          </>
        ) : (
          <>
            <h2 id="antes-titulo">O pedido anterior não pôde ser feito</h2>
            <p id="antes-texto">
              O valor volta sozinho para quem pagou. É seu? Se precisar, o caixa consulta pelo número <b>{fim.numero}</b>.
            </p>
          </>
        )}
        <button type="button" className="botao botao--largo" onClick={fecharFimDeAntes}>
          Continuar o pedido
        </button>
      </div>
    </div>
  );
}

/** Janelas por cima da tela: a senha de antes, inatividade (H8), acessibilidade (H27), chamar atendente (H25) e sair da conta (H16). */
export function Janelas({ aoAcabarOTempo }: { aoAcabarOTempo: () => void }) {
  const { janela, fecharJanela, acess, alternarAcess, sairDaConta, porConfirmar, souEu, naoSouEu, fimDeAntes } = useTotem();
  if (fimDeAntes) return <PedidoDeAntes antes={fimDeAntes} />;
  if (janela === "inativo") return <Inatividade aoAcabarOTempo={aoAcabarOTempo} />;
  // H78: a conta que chegou pelo QR só vale depois do "Sou eu" (quem fotografou o QR na fila não entra no pedido de outra pessoa).
  if (porConfirmar !== null)
    return (
      <div className="veu">
        <div className="janela" role="alertdialog" aria-modal="true" aria-labelledby="sou-eu-titulo" aria-describedby="sou-eu-texto">
          <h2 id="sou-eu-titulo">Você é {porConfirmar || "quem conectou"}?</h2>
          <p id="sou-eu-texto">Uma conta do app acabou de se conectar a este totem. Se não foi você, toque em Não sou eu.</p>
          <div className="acoes">
            <button type="button" className="botao botao--claro" onClick={naoSouEu}>
              Não sou eu
            </button>
            <button type="button" className="botao" onClick={souEu}>
              Sou eu
            </button>
          </div>
        </div>
      </div>
    );
  if (janela === "acess")
    return (
      <div className="veu">
        <div className="janela" role="dialog" aria-modal="true" aria-labelledby="acess-titulo">
          <h2 id="acess-titulo">Acessibilidade</h2>
          <p>Toque para ligar ou desligar. Vale até o fim do seu pedido.</p>
          <div className="lista-acess">
            {OPCOES_ACESS.map(([k, nome, desc]) => (
              <button type="button" key={k} className="opcao quadrada" aria-pressed={acess[k]} onClick={() => alternarAcess(k)}>
                <span className="marca">
                  <Icone nome="check" traco={3} />
                </span>
                <span className="opcao-txt">
                  {nome}
                  <small>{desc}</small>
                </span>
              </button>
            ))}
          </div>
          <button type="button" className="botao botao--largo" onClick={fecharJanela}>
            Pronto
          </button>
        </div>
      </div>
    );
  if (janela === "jaChamado")
    return (
      <div className="veu">
        <div className="janela" role="dialog" aria-modal="true" aria-labelledby="ja-chamado-titulo">
          <div className="icone-janela" aria-hidden="true">
            <Icone nome="chamar" />
          </div>
          <h2 id="ja-chamado-titulo">A equipe já foi chamada</h2>
          <p>Alguém já está vindo até você. Seu pedido continua aqui.</p>
          <button type="button" className="botao botao--largo" onClick={fecharJanela}>
            Ok
          </button>
        </div>
      </div>
    );
  if (janela === "chamar")
    return (
      <div className="veu">
        <div className="janela" role="dialog" aria-modal="true" aria-labelledby="chamar-titulo">
          <div className="icone-janela" aria-hidden="true">
            <Icone nome="chamar" />
          </div>
          <h2 id="chamar-titulo">Já avisamos a equipe</h2>
          <p>Alguém vem até você. Seu pedido continua aqui.</p>
          <button type="button" className="botao botao--largo" onClick={fecharJanela}>
            Ok
          </button>
        </div>
      </div>
    );
  if (janela === "sair")
    return (
      <div className="veu">
        <div className="janela" role="dialog" aria-modal="true" aria-labelledby="sair-titulo">
          <h2 id="sair-titulo">Sair da sua conta?</h2>
          <p>O pedido continua aqui, mas sem pontos nem desconto do Clube.</p>
          <div className="acoes">
            <button type="button" className="botao botao--claro" onClick={fecharJanela}>
              Continuar conectado
            </button>
            <button type="button" className="botao" onClick={sairDaConta}>
              Sair
            </button>
          </div>
        </div>
      </div>
    );
  return null;
}
