"use client";

import { useState } from "react";
import { enderecoDaFotoNaLoja, type ItemDoCardapioOnline } from "@erp/dominio/loja-online";

/**
 * A foto do produto no cardápio (ideia 27; decisão 0051 H13 revista), pequena e com o selo "Imagem ilustrativa", como no
 * site. Só a que o servidor mandou (a foto ativa de um produto que o site mostra, ligada pelo id). Sem foto, ou se a foto não carregar (sem internet, foto
 * tirada há pouco): nada no lugar, a linha fica como era. Tamanho fixo (não pula a tela) e só carrega perto de aparecer.
 */
export function FotoDoProduto({ produto }: { produto: ItemDoCardapioOnline }) {
  const [falhou, setFalhou] = useState(false);
  if (!produto.foto || falhou) return null;
  return (
    <span className="lo-produto__foto" data-testid="foto-do-produto">
      <img
        src={enderecoDaFotoNaLoja(produto.id, produto.foto)}
        alt={produto.nome}
        width={TAMANHO_DA_FOTO}
        height={TAMANHO_DA_FOTO}
        loading="lazy"
        decoding="async"
        onError={() => setFalhou(true)}
      />
      <span className="lo-produto__selo-foto">Imagem ilustrativa</span>
    </span>
  );
}
/** Lado da foto no cardápio, em pixels de tela (o CSS usa o mesmo). */
const TAMANHO_DA_FOTO = 96;
