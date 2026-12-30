"use client";

import { useEffect, useState } from "react";
import { cabeNaObservacao } from "../../fonte/observacao";
import { sugestoesSemSobremesa } from "../../fonte/sugestoes";
import type { GrupoDeOpcoes } from "../../fonte/tipos";
import { AjudaNoCanto, Alergenos, Foto, Quantidade, SeloDemora, reais } from "../comum";
import { useTotem, type Montagem } from "../contexto";
import { Icone } from "../icones";

/**
 * Preço mostrado enquanto o cliente monta o produto: só para mostrar, a partir dos preços que a fonte mandou. Quem
 * confere e cobra é a fonte (o servidor), na revisão e no pagamento.
 */
export function precoDaMontagem(m: Montagem): number {
  let base = m.produto.precoCentavos;
  let extra = 0;
  for (const g of m.produto.grupos)
    for (const id of m.escolhas[g.id] ?? []) {
      const o = g.opcoes.find((x) => x.id === id);
      if (!o) continue;
      if (g.definePreco) base = o.precoCentavos;
      else extra += o.precoCentavos;
    }
  return (base + extra) * m.quantidade;
}

const grupoQueFalta = (m: Montagem) => m.produto.grupos.find((g) => (m.escolhas[g.id] ?? []).length < g.minimo);

/** Tocar numa opção: marca ou desmarca. Só não desmarca a única escolha de um grupo obrigatório de 1 (tamanho, proteína). */
export function escolher(m: Montagem, g: GrupoDeOpcoes, id: string): Montagem {
  const sel = m.escolhas[g.id] ?? [];
  let novo: string[];
  if (g.maximo === 1) novo = sel.includes(id) && g.minimo === 0 ? [] : [id];
  else if (sel.includes(id)) novo = sel.filter((x) => x !== id);
  else if (sel.length < g.maximo) novo = [...sel, id];
  else novo = sel;
  return { ...m, escolhas: { ...m.escolhas, [g.id]: novo } };
}

function Grupo({ g, m, mudar }: { g: GrupoDeOpcoes; m: Montagem; mudar: (m: Montagem) => void }) {
  const sel = m.escolhas[g.id] ?? [];
  const ok = g.minimo > 0 && sel.length >= g.minimo;
  return (
    <fieldset className="grupo">
      <div className="grupo-cabeca">
        <b>{g.nome}</b>
        <span className={`selo ${ok ? "selo--ok" : ""}`}>
          {ok ? "✓ " : ""}
          {g.regra}
        </span>
      </div>
      <div className="opcoes">
        {g.opcoes.map((o) => (
          <button
            type="button"
            key={o.id}
            className={`opcao ${g.maximo !== 1 ? "quadrada" : ""}`}
            aria-pressed={sel.includes(o.id)}
            disabled={o.esgotada}
            onClick={() => mudar(escolher(m, g, o.id))}
          >
            <span className="marca">
              <Icone nome="check" traco={3} />
            </span>
            <span>
              {o.nome}
              {o.esgotada ? <small className="esgotada-agora">Esgotado agora</small> : o.precoCentavos ? <small>{g.definePreco ? reais(o.precoCentavos) : `+ ${reais(o.precoCentavos)}`}</small> : null}
            </span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * Escolher e personalizar. H34: alérgenos logo abaixo da descrição, antes de adicionar. H31: "Combina com" (até 3, com
 * uma opção leve, nunca sobremesa) abre uma folha por cima, sem tirar o cliente do produto.
 */
export function TelaProduto() {
  const { montagem: m, setMontagem, adicionarMontagem, ir, fonte, situacao, cardapio, carrinho, abrirFolha, avisar } = useTotem();
  const [combina, setCombina] = useState<number[]>([]);
  const id = m?.produto.id;
  const turno = situacao?.turno;

  useEffect(() => {
    if (id === undefined || !turno) return;
    let valendo = true;
    fonte
      .combinaCom(id, turno)
      .then((ids) => valendo && setCombina(ids))
      .catch(() => valendo && setCombina([]));
    return () => {
      valendo = false;
    };
  }, [fonte, id, turno]);

  if (!m) return null;
  const p = m.produto;
  const falta = grupoQueFalta(m);
  // Sobremesa nunca é sugerida (adendo de 26/12/2026 da 0066): a fonte já tira; a tela tira de novo, por garantia.
  const sugestoes = sugestoesSemSobremesa(
    combina.flatMap((i) => cardapio?.produtos.find((x) => x.id === i && x.situacao === "a_venda") ?? []),
    (s) => cardapio?.categorias.find((c) => c.id === s.categoriaId)?.nome,
  );
  /** Marcar ou desmarcar "Sem ...": só marca se ainda cabe, junto com a observação escrita. */
  const tirar = (t: string) => {
    const novo = { ...m, sem: m.sem.includes(t) ? m.sem.filter((x) => x !== t) : [...m.sem, t] };
    if (novo.sem.length > m.sem.length && !cabeNaObservacao(novo)) return avisar("Não cabe junto com a sua observação. Diminua o texto.");
    setMontagem(novo);
  };
  const noPedido = (pid: number) => carrinho.filter((l) => l.produtoId === pid).reduce((s, l) => s + l.quantidade, 0);

  return (
    <section className="tela" aria-label="Escolher o produto">
      <div className="conteudo produto-tela">
        <div className="produto-capa">
          {p.foto ? (
            <>
              <img className="foto" src={p.foto} alt={p.nome} />
              <span className="selo selo--foto" style={{ fontSize: 22 }}>
                Imagem ilustrativa
              </span>
            </>
          ) : (
            <Foto src={null} alt="" />
          )}
          <button type="button" className="chip voltar" onClick={() => ir("cardapio")}>
            <Icone nome="voltar" traco={2.6} />
            Voltar
          </button>
        </div>
        <div className="produto-info">
          <h1 className="titulo">{p.nome}</h1>
          <p className="desc">{p.descricao}</p>
          <Alergenos a={p.alergenos} />
          <span className="preco">{reais(precoDaMontagem({ ...m, quantidade: 1 }))}</span>
          <SeloDemora p={p} />
        </div>
        {p.grupos.map((g) => (
          <Grupo key={g.id} g={g} m={m} mudar={setMontagem} />
        ))}
        {p.podeTirar.length > 0 && (
          <fieldset className="grupo">
            <div className="grupo-cabeca">
              <b>Quer tirar algum ingrediente?</b>
              <span className="selo">Opcional</span>
            </div>
            <div className="opcoes">
              {p.podeTirar.map((t) => (
                <button
                  type="button"
                  key={t}
                  className="opcao quadrada"
                  aria-pressed={m.sem.includes(t)}
                  onClick={() => tirar(t)}
                >
                  <span className="marca">
                    <Icone nome="check" traco={3} />
                  </span>
                  Sem {t.toLowerCase()}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <button type="button" className="obs" onClick={() => ir("observacao")}>
          <Icone nome="lapis" />
          {m.observacao ? <b>{m.observacao}</b> : "Alguma observação? (ex.: ponto da carne, bem passado)"}
        </button>
        {sugestoes.length > 0 && (
          <div className="combina" role="region" aria-label="Combina com">
            <div className="grupo-cabeca">
              <b>Combina com</b>
              <span className="suave" style={{ fontSize: 22 }}>
                os mais pedidos juntos
              </span>
            </div>
            <div className="combina-lista">
              {sugestoes.map((s) => (
                <button type="button" key={s.id} className="mini" onClick={() => abrirFolha(s.id)}>
                  <div className="foto">
                    <Foto src={s.foto} alt={s.nome} selo={false} />
                    {noPedido(s.id) > 0 && <span className="no-pedido">✓ {noPedido(s.id)} no pedido</span>}
                  </div>
                  <div className="txt">
                    {s.nome}
                    <span className="preco">
                      {s.aPartirDe ? "a partir de " : ""}
                      {reais(s.precoNoCartaoCentavos)}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <AjudaNoCanto />
      <div className="acao-fixa">
        <Quantidade
          valor={m.quantidade}
          rotulo={p.nome}
          podeMenos={m.quantidade > 1}
          menos={() => setMontagem({ ...m, quantidade: Math.max(1, m.quantidade - 1) })}
          mais={() => setMontagem({ ...m, quantidade: Math.min(20, m.quantidade + 1) })}
        />
        <button type="button" className="botao" disabled={!!falta} onClick={() => adicionarMontagem(m, false)}>
          {falta ? `Escolha: ${falta.nome.toLowerCase()}` : `Adicionar · ${reais(precoDaMontagem(m))}`}
        </button>
      </div>
      <FolhaCombinaCom />
    </section>
  );
}

/** Folha por cima do produto: "Não, obrigado" do MESMO tamanho de "Adicionar" (H31). */
function FolhaCombinaCom() {
  const { folha: f, fecharFolha, adicionarMontagem } = useTotem();
  const [m, setM] = useState<Montagem | null>(f);
  useEffect(() => setM(f), [f]);
  if (!f || !m) return null;
  const p = m.produto;
  return (
    <div className="veu veu--folha" onClick={(e) => e.target === e.currentTarget && fecharFolha()}>
      <div className="folha" role="dialog" aria-modal="true" aria-label={`Acrescentar ${p.nome}`}>
        <div className="folha-alca" />
        <div className="folha-cabeca">
          <div className="folha-foto">
            <Foto src={p.foto} alt={p.nome} selo={false} />
          </div>
          <div>
            <h2>{p.nome}</h2>
            <p>{p.descricao}</p>
            <Alergenos a={p.alergenos} curto />
            <span className="preco">
              {p.aPartirDe ? "a partir de " : ""}
              {reais(p.precoNoCartaoCentavos)}
            </span>
          </div>
        </div>
        {p.grupos.map((g) => (
          <Grupo key={g.id} g={g} m={m} mudar={setM} />
        ))}
        <div className="folha-qtd">
          <span>Quantidade</span>
          <Quantidade
            valor={m.quantidade}
            rotulo={p.nome}
            podeMenos={m.quantidade > 1}
            menos={() => setM({ ...m, quantidade: Math.max(1, m.quantidade - 1) })}
            mais={() => setM({ ...m, quantidade: Math.min(20, m.quantidade + 1) })}
          />
        </div>
        <div className="folha-botoes">
          <button type="button" className="botao botao--claro" onClick={fecharFolha}>
            Não, obrigado
          </button>
          <button type="button" className="botao" disabled={!!grupoQueFalta(m)} onClick={() => adicionarMontagem(m, true)}>
            Adicionar · {reais(precoDaMontagem(m))}
          </button>
        </div>
      </div>
    </div>
  );
}
