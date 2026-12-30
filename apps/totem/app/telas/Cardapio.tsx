"use client";

import { useState } from "react";
import type { ProdutoDoTotem } from "../../fonte/tipos";
import { FaixaCozinhaCheia, Foto, SeloDemora, Topo, itensTexto, reais } from "../comum";
import { useTotem } from "../contexto";
import { Icone, IconeDaCategoria } from "../icones";
import { RepetirUltimo } from "./Repetir";

/**
 * Cardápio por horário (H30): categorias na ordem do turno, fotos grandes, esgotado apagado e "Últimas unidades", tudo
 * decidido pela fonte (RC-09). Barra escura com o total sempre à vista.
 */
export function TelaCardapio() {
  const { cardapio } = useTotem();
  const [aberta, setAberta] = useState<string | null>(null);
  const categorias = cardapio?.categorias ?? [];
  const selecionada = aberta ?? categorias[0]?.id;

  return (
    <section className="tela" aria-label="Cardápio">
      <Topo />
      <FaixaCozinhaCheia />
      <div className="conteudo cardapio">
        <nav className="trilho" aria-label="Categorias">
          {categorias.map((c) => (
            <button
              type="button"
              key={c.id}
              aria-pressed={c.id === selecionada}
              onClick={() => {
                setAberta(c.id);
                document.getElementById(`secao-${c.id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
              }}
            >
              <IconeDaCategoria nome={c.icone} />
              {c.nome}
              {c.avisoDeHorario && <small>{c.avisoDeHorario}</small>}
            </button>
          ))}
        </nav>
        <div className="vitrine">
          <RepetirUltimo />
          <Atalhos />
          {categorias.map((c) => (
            <section key={c.id} id={`secao-${c.id}`} aria-labelledby={`titulo-${c.id}`}>
              <h2 id={`titulo-${c.id}`}>
                {c.nome} {c.avisoDeHorario && <span className="selo selo--fechado">{c.avisoDeHorario}</span>}
              </h2>
              <p className="secao-texto">{c.texto}</p>
              <div className="grade">
                {cardapio?.produtos
                  .filter((p) => p.categoriaId === c.id)
                  .map((p) => (
                    <CartaoDoProduto key={p.id} p={p} />
                  ))}
              </div>
            </section>
          ))}
        </div>
      </div>
      <BarraDoPedido />
    </section>
  );
}

function Atalhos() {
  const { cardapio, abrirProduto } = useTotem();
  if (!cardapio?.atalhos.length) return null;
  return (
    <div className="atalho">
      <p className="sobre">Hora do almoço</p>
      <div className="atalho-grade">
        {cardapio.atalhos.map((a) => {
          const p = cardapio.produtos.find((x) => x.id === a.produtoId);
          if (!p) return null;
          return (
            <button type="button" key={a.produtoId} className="atalho-cartao" onClick={() => abrirProduto(p.id)}>
              {p.foto && <img src={p.foto} alt="" />}
              <span>
                {p.demoraMais && (
                  <span>
                    <SeloDemora p={p} />
                  </span>
                )}
                <b>{a.titulo}</b>
                <small>{p.aPartirDe ? "a partir de" : a.subtitulo}</small>
                <b className="preco-atalho">{reais(p.precoNoCartaoCentavos)}</b>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function CartaoDoProduto({ p }: { p: ProdutoDoTotem }) {
  const { abrirProduto } = useTotem();
  const fora = p.situacao !== "a_venda";
  return (
    <button type="button" className="produto" aria-disabled={fora || undefined} onClick={() => abrirProduto(p.id)}>
      <div className="produto-foto">
        <Foto src={p.foto} alt={p.nome} />
        <div className="produto-selos">
          {p.situacao === "fora_do_horario" ? (
            <span className="selo selo--fechado">{p.avisoDeHorario}</span>
          ) : p.situacao === "esgotado" ? (
            <span className="selo selo--esgotado">Esgotado</span>
          ) : (
            <>
              {p.selo && <span className="selo">{p.selo}</span>}
              <SeloDemora p={p} />
            </>
          )}
        </div>
      </div>
      <div className="produto-corpo">
        <div className="produto-nome">{p.nome}</div>
        <div className="produto-desc">{p.descricao}</div>
        <div className="produto-pe">
          <span className="preco">
            {p.aPartirDe && <small className="a-partir">a partir de </small>}
            {reais(p.precoNoCartaoCentavos)}
          </span>
          {p.situacao === "esgotado" ? (
            <span className="suave" style={{ fontSize: 22 }}>
              Volta logo
            </span>
          ) : p.situacao === "a_venda" ? (
            <span className="mais" aria-hidden="true">
              <Icone nome="mais" traco={2.6} />
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

function BarraDoPedido() {
  const { revisao, avisoDaRevisao, carrinho, ir } = useTotem();
  const tem = carrinho.length > 0;
  return (
    <div className="barra">
      <div className="barra-info" aria-live="polite">
        <b>{tem && revisao ? reais(revisao.totalCentavos) : "Seu pedido"}</b>
        <span>{tem && revisao ? itensTexto(revisao.quantidadeDeItens) : tem && avisoDaRevisao ? "Conferindo…" : "Toque num produto para começar"}</span>
      </div>
      <button type="button" className="botao" onClick={() => ir("pedido")} disabled={!tem}>
        Ver pedido <Icone nome="seta" traco={2.6} />
      </button>
    </div>
  );
}
