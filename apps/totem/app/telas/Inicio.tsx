"use client";

import { Topo } from "../comum";
import { useTotem } from "../contexto";
import { DesenhoComerAqui, DesenhoLevar } from "../icones";

/** H3: comer aqui ou levar. H4: pedir sem cadastro é o caminho normal. H24: o caixa está sempre aberto. */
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
            <span>Chamamos pela senha</span>
          </button>
          <button type="button" className="escolha" onClick={() => escolherModo("levar")}>
            <DesenhoLevar />
            <b>Levar</b>
            <span>Embalado para viagem</span>
          </button>
        </div>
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
