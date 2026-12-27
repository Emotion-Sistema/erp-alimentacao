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
  const { fonte, conta, jaRepetiu, vezDaConta, repetirItens, avisar } = useTotem();
  const [lista, setLista] = useState<ItemParaRepetir[] | null>(null);
  const [resultado, setResultado] = useState<{ entrou: number; ficou: ItemParaRepetir[] } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [falhou, setFalhou] = useState(false);
  // A vez da conta na tela (muda a cada conta que entra ou sai, como o `vezRef` do "Sou eu"): a resposta pedida por uma conta
  // não vale para a seguinte, nem se ela também se chamar Ana.
  const vezRef = useRef(vezDaConta);
  vezRef.current = vezDaConta;
  const temConta = conta !== null;

  useEffect(() => {
    setLista(null);
    setFalhou(false);
    if (!temConta || jaRepetiu) return;
    const vez = vezDaConta;
    fonte
      .ultimoPedido()
      .then((l) => vezRef.current === vez && setLista(l))
      .catch(() => vezRef.current === vez && setLista(null));
  }, [fonte, temConta, vezDaConta, jaRepetiu]);
  // Outra conta (ou nenhuma): o aviso do que não entrou, da conta de antes, também some.
  useEffect(() => setResultado(null), [vezDaConta]);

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
    const vez = vezRef.current;
    setOcupado(true);
    setFalhou(false);
    fonte
      .ultimoPedido()
      .then((agora) => {
        if (vezRef.current !== vez) return;
        const entram = agora.flatMap((i) => (i.item ? [i.item] : []));
        const ficou = agora.filter((i) => !i.item);
        repetirItens(entram);
        setResultado({ entrou: entram.length, ficou });
        if (entram.length && !ficou.length) avisar("Seu último pedido foi para o pedido");
      })
      .catch(() => {
        if (vezRef.current === vez) setFalhou(true);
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
