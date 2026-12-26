"use client";

import { Etapas, Topo } from "../comum";
import { useTotem } from "../contexto";
import { nomeDoLugar } from "../senha-pronta";
import type { MesaDoTotem } from "../../fonte/tipos";

/**
 * Número da mesa no "Comer aqui" (H90 a H95 da 0066; pedido do responsável em 26/12/2026: "o cliente seleciona no totem
 * o número da mesa em que está ou ficará, fará isso quando confirmar que é para comer no local e também ao fechar o
 * pedido como uma forma de confirmar"). O atendente leva o pedido até essa mesa (H9).
 *
 * A lista vem da fonte (`mesasDaUnidade`, o cadastro de mesas da unidade); a tela não inventa mesa. O servidor confere de
 * novo que a mesa existe na unidade (no PR do banco). "Levar" não pergunta mesa.
 * H97 (responsável, 26/12/2026: "Bancada"): a bancada entra no fim da grade, do mesmo tamanho, como um lugar só.
 */

const nomeDaMesa = (m: MesaDoTotem) => (m.apelido ? `Mesa ${m.numero} (${m.apelido})` : `Mesa ${m.numero}`);

/** "Em qual mesa você está?": grade de números grandes. Um toque escolhe e segue. */
export function TelaMesa() {
  const { mesas, bancada, mesa, escolherMesa, voltarDaMesa } = useTotem();
  return (
    <section className="tela" aria-label="Escolha a sua mesa">
      <Topo comModo={false} />
      <div className="conteudo mesa-tela">
        <div>
          <p className="sobre">Comer aqui</p>
          <h1 className="titulo">Em qual mesa você está?</h1>
          <p className="suave mesa-explica">Ainda não sentou? Escolha a mesa em que vai ficar. O atendente leva o pedido até lá.</p>
        </div>
        <ul className="mesas" aria-label="Mesas">
          {mesas.map((m) => (
            <li key={m.numero}>
              <button
                type="button"
                className={`mesa-botao${m.numero === mesa ? " mesa-botao--escolhida" : ""}`}
                aria-pressed={m.numero === mesa}
                aria-label={nomeDaMesa(m)}
                onClick={() => escolherMesa(m.numero)}
              >
                <b>{m.numero}</b>
                {m.apelido && <span>{m.apelido}</span>}
              </button>
            </li>
          ))}
          {bancada && (
            <li>
              <button
                type="button"
                className={`mesa-botao mesa-botao--bancada${mesa === "bancada" ? " mesa-botao--escolhida" : ""}`}
                aria-pressed={mesa === "bancada"}
                aria-label="Bancada"
                onClick={() => escolherMesa("bancada")}
              >
                <b>Bancada</b>
              </button>
            </li>
          )}
        </ul>
        <div className="rodape-tela">
          <button type="button" className="link" onClick={voltarDaMesa}>
            ‹ Voltar
          </button>
          <span className="suave">O número está na própria mesa.</span>
        </div>
      </div>
    </section>
  );
}

/**
 * "Sua mesa: 12. Está certo?" (ou "Seu lugar: Bancada. Está certo?", H97): no fim do pedido, antes de pagar. "Sim" e
 * "Trocar mesa" do mesmo tamanho.
 */
export function TelaConfirmarMesa() {
  const { mesas, mesa, trocarMesa, ir } = useTotem();
  if (mesa === null) return null;
  const naBancada = mesa === "bancada";
  const dados = naBancada ? undefined : mesas.find((m) => m.numero === mesa);
  return (
    <section className="tela" aria-label="Confirme a sua mesa">
      <Topo comModo={false} />
      <Etapas />
      <div className="conteudo mesa-confirmar">
        <div>
          <p className="sobre">Comer aqui</p>
          <h1 className="titulo">{naBancada ? "Seu lugar: Bancada. Está certo?" : `Sua mesa: ${mesa}. Está certo?`}</h1>
          <p className="suave mesa-explica">Quando ficar pronto, o atendente leva o pedido até {nomeDoLugar(mesa)}.</p>
        </div>
        <div className={`mesa-grande${naBancada ? " mesa-grande--bancada" : ""}`} aria-hidden="true">
          <span>{naBancada ? "Lugar" : "Mesa"}</span>
          <b>{naBancada ? "Bancada" : mesa}</b>
          {dados?.apelido && <small>{dados.apelido}</small>}
        </div>
        <div className="mesa-acoes">
          <button type="button" className="botao" onClick={() => ir("pagamento")}>
            Sim
          </button>
          <button type="button" className="botao botao--claro" onClick={trocarMesa}>
            Trocar mesa
          </button>
        </div>
        <div className="rodape-tela">
          <button type="button" className="link" onClick={() => ir("nome")}>
            ‹ Voltar
          </button>
        </div>
      </div>
    </section>
  );
}
