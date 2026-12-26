"use client";

import { useEffect, useRef, useState } from "react";
import type { ItemParaRepetir } from "../../fonte/tipos";
import { useTotem } from "../contexto";
import { Icone } from "../icones";

/**
 * "Repetir o último pedido" (PR T3b parte 2c; protótipo: o cartão verde no alto do cardápio). Só com a conta do app CONFIRMADA
 * ("Sou eu"), uma vez por pedido. A lista vem do servidor sem valor nenhum: nome e quantidade (o preço aparece no pedido, o de
 * hoje). Ao tocar "Repetir", a tela pergunta de novo (o que acabou neste meio-tempo não entra), põe no carrinho o que o servidor
 * deixou e diz o que não pôde entrar, com o motivo. Sem nenhum item que dê para pôr agora, o cartão não aparece.
 */
export function RepetirUltimo() {
  const { fonte, conta, jaRepetiu, repetirItens, avisar } = useTotem();
  const [lista, setLista] = useState<ItemParaRepetir[] | null>(null);
  const [resultado, setResultado] = useState<{ entrou: number; ficou: ItemParaRepetir[] } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [falhou, setFalhou] = useState(false);
  // A conta da tela agora: a resposta que chega depois de a conta sair (ou trocar) não vale para quem está ali.
  const contaRef = useRef(conta);
  contaRef.current = conta;
  const nome = conta?.primeiroNome ?? null;

  useEffect(() => {
    setLista(null);
    setFalhou(false);
    if (nome === null || jaRepetiu) return;
    let valendo = true;
    fonte
      .ultimoPedido()
      .then((l) => valendo && setLista(l))
      .catch(() => valendo && setLista(null));
    return () => {
      valendo = false;
    };
  }, [fonte, nome, jaRepetiu]);

  // A conta saiu: o resultado de antes também some.
  useEffect(() => {
    if (nome === null) setResultado(null);
  }, [nome]);

  if (resultado && resultado.ficou.length)
    return (
      <div className="repetir repetir--aviso" role="status">
        <div>
          <b>{resultado.entrou ? "Seu último pedido foi para o pedido, menos:" : "Nada do seu último pedido está à venda agora:"}</b>
          <ul>
            {resultado.ficou.map((i, n) => (
              <li key={n}>
                {i.quantidade}× {i.nome} · {i.aviso}
              </li>
            ))}
          </ul>
        </div>
        <button type="button" className="botao botao--claro" onClick={() => setResultado(null)}>
          Entendi
        </button>
      </div>
    );
  if (!conta || jaRepetiu || !lista || !lista.some((i) => i.item)) return null;

  const repetir = () => {
    if (ocupado) return;
    const quem = contaRef.current;
    setOcupado(true);
    setFalhou(false);
    fonte
      .ultimoPedido()
      .then((agora) => {
        if (contaRef.current !== quem) return;
        const entram = agora.flatMap((i) => (i.item ? [i.item] : []));
        const ficou = agora.filter((i) => !i.item);
        repetirItens(entram);
        setResultado({ entrou: entram.length, ficou });
        if (entram.length && !ficou.length) avisar("Seu último pedido foi para o pedido");
      })
      .catch(() => {
        if (contaRef.current === quem) setFalhou(true);
      })
      .finally(() => setOcupado(false));
  };

  return (
    <div className="repetir">
      <div>
        <b>{conta.primeiroNome ? `${conta.primeiroNome}, repetir seu último pedido?` : "Repetir seu último pedido?"}</b>
        <ul>
          {lista.map((i, n) => (
            <li key={n} className={i.item ? undefined : "repetir-fora"}>
              {i.quantidade}× {i.nome}
              {!i.item && i.aviso ? ` · ${i.aviso}` : ""}
            </li>
          ))}
        </ul>
        {falhou && <p className="repetir-erro">Não deu para repetir agora. Tente de novo.</p>}
      </div>
      <button type="button" className="botao" onClick={repetir} disabled={ocupado} aria-busy={ocupado || undefined}>
        <Icone nome="recomecar" traco={2.4} />
        Repetir
      </button>
    </div>
  );
}
