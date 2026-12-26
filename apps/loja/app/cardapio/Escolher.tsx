"use client";

import { useEffect, useRef, useState } from "react";
import type { EscolhaNaTela } from "@erp/dominio/cardapio";
import type { ItemDoCardapioOnline } from "@erp/dominio/loja-online";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { usarEscolhaDoItem } from "../usar-escolha-do-item";

/** Texto curto da escolha (tamanho, partes do combo, adicionais), só para a tela; o servidor devolve o dele. */
export function detalheDaEscolha(p: ItemDoCardapioOnline, e?: EscolhaNaTela): string[] {
  const x = p.escolhas;
  if (!x || !e) return [];
  const saida: string[] = [];
  const t = x.tamanhos.find((t) => t.id === e.tamanhoId);
  if (t) saida.push(t.nome);
  for (const c of e.combo ?? []) {
    const parte = x.combo?.find((pt) => pt.id === c.parteId);
    const o = parte?.opcoes.find((o) => o.id === c.opcaoId);
    if (parte && o) saida.push(`${parte.nome}: ${o.nome}`);
  }
  for (const a of e.adicionais ?? []) {
    const item = x.grupos.flatMap((g) => g.itens).find((i) => i.id === a.id);
    if (item) saida.push(`+ ${a.quantidade > 1 ? `${a.quantidade}x ` : ""}${item.nome}`);
  }
  return saida;
}

/** Escolher tamanho, combo e adicionais (o obrigatório trava o botão). O preço aqui é estimativa: vale o do servidor. */
export function Escolher({ produto, aoFechar, aoConfirmar }: { produto: ItemDoCardapioOnline; aoFechar: () => void; aoConfirmar: (e: EscolhaNaTela, obs: string) => void }) {
  const { x, tamanhoId, escolherTamanho, combo, escolherNoCombo, marcado, cheio, marcar, escolha, unitarioCentavos, falta } = usarEscolhaDoItem(produto);
  const [obs, setObs] = useState("");
  const titulo = useRef<HTMLHeadingElement>(null);
  // O foco vai ao título só ao abrir. `aoFechar` muda a cada desenho da tela (que se atualiza sozinha): junto com o Esc, o foco
  // voltaria ao título com o cliente escrevendo a observação.
  useEffect(() => titulo.current?.focus(), []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aoFechar]);
  return (
    <div className="lo-janela" role="dialog" aria-modal="true" aria-labelledby="lo-escolher-titulo">
      <form
        className="lo-cartao"
        onSubmit={(e) => {
          e.preventDefault();
          if (!falta) aoConfirmar(escolha, obs.trim());
        }}
      >
        <h2 id="lo-escolher-titulo" ref={titulo} tabIndex={-1}>
          {produto.nome}
        </h2>
        {x.tamanhos.length > 0 && (
          <fieldset className="lo-grupo">
            <legend>Tamanho</legend>
            {x.tamanhos.map((t) => (
              <label key={t.id} className="lo-opcao">
                <input type="radio" name="tamanho" checked={tamanhoId === t.id} disabled={t.esgotado} onChange={() => escolherTamanho(t.id)} />
                {t.nome}
                {t.acrescimoCentavos ? ` (+ ${textoDosCentavos(t.acrescimoCentavos)})` : ""}
                {t.esgotado ? ", acabou" : ""}
              </label>
            ))}
          </fieldset>
        )}
        {x.combo?.map((parte) => (
          <fieldset key={parte.id} className="lo-grupo">
            <legend>{parte.nome}</legend>
            {parte.opcoes.map((o) => (
              <label key={o.id} className="lo-opcao">
                <input type="radio" name={`parte-${parte.id}`} checked={combo[parte.id] === o.id} disabled={!o.vendavel} onChange={() => escolherNoCombo(parte.id, o.id)} />
                {o.nome}
                {o.acrescimoCentavos ? ` (+ ${textoDosCentavos(o.acrescimoCentavos)})` : ""}
                {o.vendavel ? "" : ", indisponível"}
              </label>
            ))}
          </fieldset>
        ))}
        {x.grupos.map((g) => {
          const grupoCheio = cheio(g);
          return (
            <fieldset key={g.id} className="lo-grupo">
              <legend>
                {g.nome}
                {g.minimo > 0 ? " (obrigatório)" : ""} · até {g.maximo}
              </legend>
              {g.itens.map((a) => (
                <label key={a.id} className="lo-opcao">
                  <input
                    type="checkbox"
                    checked={marcado(a.id)}
                    disabled={a.esgotado || (!marcado(a.id) && grupoCheio)}
                    onChange={(e) => marcar(a.id, e.target.checked)}
                  />
                  {a.nome}
                  {a.precoCentavos ? ` (+ ${textoDosCentavos(a.precoCentavos)})` : ""}
                  {a.esgotado ? ", acabou" : ""}
                </label>
              ))}
            </fieldset>
          );
        })}
        <label className="lo-campo">
          Observação para a cozinha (opcional)
          <input className="lo-entrada" value={obs} maxLength={140} onChange={(e) => setObs(e.target.value)} placeholder="Ex.: sem cebola" />
        </label>
        {falta && <p className="lo-suave">{falta}</p>}
        <div className="lo-acoes">
          <button type="button" className="lo-botao lo-botao--secundario" onClick={aoFechar}>
            Voltar
          </button>
          <button type="submit" className="lo-botao" disabled={!!falta}>
            Adicionar {textoDosCentavos(unitarioCentavos)}
          </button>
        </div>
      </form>
    </div>
  );
}
