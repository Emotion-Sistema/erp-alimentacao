"use client";

/**
 * As escolhas de um item (tamanho, uma opção em cada parte do combo e adicionais) da janela "Escolher" do cardápio e da mesa:
 * o que está marcado, a escolha no formato que o servidor recebe, o preço (estimativa: vale o do servidor) e o que falta. Só a
 * lógica: cada tela tem o próprio desenho, textos, foco e limite da observação. O totem e o atendente têm regras próprias.
 */
import { useState } from "react";
import { precoDaEscolha, type EscolhaNaTela, type EscolhasDoCardapio } from "@erp/dominio/cardapio";

export function usarEscolhaDoItem(produto: { precoCentavos: number; escolhas: EscolhasDoCardapio | null }) {
  const x = produto.escolhas!;
  const [tamanhoId, escolherTamanho] = useState<number | null>(null);
  const [combo, setCombo] = useState<Record<number, number>>({});
  const [adicionais, setAdicionais] = useState<Record<number, number>>({});
  const escolha: EscolhaNaTela = {
    ...(x.tamanhos.length ? { tamanhoId } : {}),
    ...(x.combo?.length ? { combo: Object.entries(combo).map(([parteId, opcaoId]) => ({ parteId: Number(parteId), opcaoId })) } : {}),
    ...(Object.keys(adicionais).length ? { adicionais: Object.entries(adicionais).map(([id, quantidade]) => ({ id: Number(id), quantidade })) } : {}),
  };
  return {
    x,
    tamanhoId,
    escolherTamanho,
    combo,
    escolherNoCombo: (parteId: number, opcaoId: number) => setCombo((c) => ({ ...c, [parteId]: opcaoId })),
    marcado: (id: number) => !!adicionais[id],
    /** O grupo já tem o máximo: só dá para desmarcar. */
    cheio: (g: EscolhasDoCardapio["grupos"][number]) => g.itens.filter((a) => adicionais[a.id]).length >= g.maximo,
    marcar: (id: number, sim: boolean) =>
      setAdicionais((s) => {
        const n = { ...s };
        if (sim) n[id] = 1;
        else delete n[id];
        return n;
      }),
    escolha,
    ...precoDaEscolha(produto, escolha),
  };
}
