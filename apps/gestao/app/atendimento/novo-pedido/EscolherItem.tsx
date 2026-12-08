"use client";

/**
 * Janela de escolher o item antes de lançar (E13): tamanho, opção de cada parte do combo, adicionais
 * (com mínimo e máximo do grupo), quantidade e observação para a cozinha. Também serve para mudar só a
 * observação de um item já na comanda. O preço mostrado é estimativa; o servidor confere e grava o dele.
 * Gaveta da lista padrão (decisão 0042, parte 12b): à direita no computador, folha de baixo no celular, com o
 * "Lançar" (o botão forte) no rodapé, sempre à vista. A ajuda de cada parte abre no "?".
 */
import { useId, useState } from "react";
import { Botao, Icone } from "@erp/interface";
import { precoDaEscolha, type EscolhaNaTela, type ItemDoCardapio } from "@erp/dominio/cardapio";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { AjudaRecolhida, AreaDeTexto, Grupo, OpcaoDoGrupo } from "../../Campo";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { RodapeDaJanela } from "./RodapeDaJanela";

export type ItemEscolhido = { escolha: EscolhaNaTela; quantidade: number; observacao: string };

export function EscolherItem({
  produto,
  soObservacao,
  observacaoInicial = "",
  ocupado,
  erro,
  aoConfirmar,
  aoFechar,
}: {
  produto: ItemDoCardapio;
  /** Item já na comanda: muda só a observação. */
  soObservacao?: boolean;
  observacaoInicial?: string;
  ocupado: boolean;
  erro: string;
  aoConfirmar: (e: ItemEscolhido) => void;
  aoFechar: () => void;
}) {
  const x = produto.escolhas;
  const [tamanhoId, setTamanhoId] = useState<number | null>(() => x?.tamanhos.find((t) => !t.esgotado)?.id ?? null);
  const [combo, setCombo] = useState<Record<number, number>>({});
  const [adicionais, setAdicionais] = useState<Record<number, number>>({});
  const [quantidade, setQuantidade] = useState(1);
  const [observacao, setObservacao] = useState(observacaoInicial);
  const [sujo, setSujo] = useState(false);
  const idDoForm = useId();

  const escolha: EscolhaNaTela = {
    ...(x?.tamanhos.length ? { tamanhoId } : {}),
    ...(x?.combo ? { combo: Object.entries(combo).map(([parteId, opcaoId]) => ({ parteId: Number(parteId), opcaoId })) } : {}),
    ...(x?.grupos.length
      ? { adicionais: Object.entries(adicionais).filter(([, q]) => q > 0).map(([id, q]) => ({ id: Number(id), quantidade: q })) }
      : {}),
  };
  const { unitarioCentavos, falta } = precoDaEscolha(produto, escolha);

  function mudarAdicional(grupoMaximo: number, idsDoGrupo: number[], id: number, valor: number) {
    setAdicionais((a) => {
      const novo = { ...a, [id]: Math.max(0, valor) };
      // Grupo de uma escolha só: marcar uma desmarca a outra (como um botão de opção).
      if (grupoMaximo === 1 && valor > 0) for (const outro of idsDoGrupo) if (outro !== id) novo[outro] = 0;
      return novo;
    });
  }

  return (
    <JanelaModal
      titulo={soObservacao ? `Observação: ${produto.nome}` : produto.nome}
      className="lp-gaveta np-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-escolher"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">{soObservacao ? "Observação do item" : "Escolher e lançar"}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{produto.nome}</span>
            {!soObservacao && <span className="cad-gaveta__sub">{x ? `A partir de ${textoDosCentavos(produto.precoCentavos)}` : textoDosCentavos(produto.precoCentavos)}</span>}
          </span>
        </>
      }
      rodape={
        <RodapeDaJanela erro={erro} falta={soObservacao ? null : falta}>
          <Botao type="submit" form={idDoForm} disabled={ocupado || (!soObservacao && !!falta)}>
            {soObservacao ? "Gravar observação" : `Lançar ${quantidade > 1 ? `${quantidade}x ` : ""}${textoDosCentavos(unitarioCentavos * quantidade)}`}
          </Botao>
        </RodapeDaJanela>
      }
    >
      <form
        id={idDoForm}
        className="np-escolher"
        onSubmit={(e) => {
          e.preventDefault();
          if (!soObservacao && falta) return;
          aoConfirmar({ escolha, quantidade, observacao: observacao.trim() });
        }}
      >
        {/* A ajuda de cada parte fica no "?", como nas outras gavetas (segunda conferência da decisão 0042). */}
        <AjudaRecolhida>
          {!soObservacao && x && x.tamanhos.length > 0 && (
            <Grupo legenda="Tamanho" explicacao="Escolha um tamanho. O preço muda conforme o tamanho." exemplo="Médio">
              <div className="np-escolher__opcoes">
                {x.tamanhos.map((t) => (
                  <OpcaoDoGrupo
                    key={t.id}
                    tipo="radio"
                    name="tamanho"
                    className="np-escolher__opcao"
                    rotulo={`${t.nome}${t.acrescimoCentavos ? ` (+ ${textoDosCentavos(t.acrescimoCentavos)})` : ""}${t.esgotado ? ", esgotado" : ""}`}
                    checked={tamanhoId === t.id}
                    disabled={t.esgotado}
                    onChange={() => setTamanhoId(t.id)}
                  />
                ))}
              </div>
            </Grupo>
          )}
          {!soObservacao &&
            x?.combo?.map((parte) => (
              <Grupo key={parte.id} legenda={parte.nome} explicacao="Escolha uma opção para esta parte do combo." exemplo="Suco de laranja">
                <div className="np-escolher__opcoes">
                  {parte.opcoes.map((o) => (
                    <OpcaoDoGrupo
                      key={o.id}
                      tipo="radio"
                      name={`parte-${parte.id}`}
                      className="np-escolher__opcao"
                      rotulo={`${o.nome}${o.acrescimoCentavos ? ` (+ ${textoDosCentavos(o.acrescimoCentavos)})` : ""}${o.vendavel ? "" : ", indisponível"}`}
                      checked={combo[parte.id] === o.id}
                      disabled={!o.vendavel}
                      onChange={() => setCombo((c) => ({ ...c, [parte.id]: o.id }))}
                    />
                  ))}
                </div>
              </Grupo>
            ))}
          {!soObservacao &&
            x?.grupos.map((g) => (
              <Grupo
                key={g.id}
                legenda={g.minimo > 0 ? `${g.nome} (obrigatório)` : g.nome}
                explicacao={
                  g.maximo === 1
                    ? g.minimo > 0
                      ? "Escolha uma opção."
                      : "Escolha uma opção, se o cliente quiser."
                    : `Escolha ${g.minimo > 0 ? `de ${g.minimo} ` : "até "}${g.minimo > 0 ? `a ${g.maximo}` : g.maximo}.`
                }
                exemplo="Bacon"
              >
                <div className="np-escolher__opcoes">
                  {g.itens.map((a) => {
                    const q = adicionais[a.id] ?? 0;
                    const ids = g.itens.map((i) => i.id);
                    const rotulo = `${a.nome}${a.precoCentavos ? ` (+ ${textoDosCentavos(a.precoCentavos)})` : ""}${a.esgotado ? ", esgotado" : ""}`;
                    return a.maximoPorItem > 1 && g.maximo > 1 ? (
                      <div key={a.id} className="np-escolher__qtd">
                        <span>{rotulo}</span>
                        <span className="np-qtd">
                          <button type="button" aria-label={`Tirar um ${a.nome}`} disabled={q === 0} onClick={() => mudarAdicional(g.maximo, ids, a.id, q - 1)}>
                            <Icone nome="menos" />
                          </button>
                          <span aria-label={`Quantidade de ${a.nome}`}>{q}</span>
                          <button type="button" aria-label={`Pôr mais um ${a.nome}`} disabled={a.esgotado || q >= a.maximoPorItem} onClick={() => mudarAdicional(g.maximo, ids, a.id, q + 1)}>
                            <Icone nome="mais" />
                          </button>
                        </span>
                      </div>
                    ) : (
                      <OpcaoDoGrupo
                        key={a.id}
                        className="np-escolher__opcao"
                        rotulo={rotulo}
                        checked={q > 0}
                        disabled={a.esgotado && q === 0}
                        onChange={(e) => mudarAdicional(g.maximo, ids, a.id, e.target.checked ? 1 : 0)}
                      />
                    );
                  })}
                </div>
              </Grupo>
            ))}
          {!soObservacao && (
            <div className="np-escolher__qtd">
              <span>Quantidade</span>
              <span className="np-qtd">
                <button type="button" aria-label="Diminuir a quantidade" disabled={quantidade <= 1} onClick={() => setQuantidade((q) => q - 1)}>
                  <Icone nome="menos" />
                </button>
                <span aria-label="Quantidade">{quantidade}</span>
                <button type="button" aria-label="Aumentar a quantidade" disabled={quantidade >= 99} onClick={() => setQuantidade((q) => q + 1)}>
                  <Icone nome="mais" />
                </button>
              </span>
            </div>
          )}
          <AreaDeTexto
            rotulo="Observação para a cozinha (opcional)"
            explicacao="Aparece no pedido da cozinha, junto deste item."
            exemplo="sem cebola; ponto da carne bem passado"
            value={observacao}
            maxLength={200}
            rows={2}
            onChange={(e) => setObservacao(e.target.value)}
          />
        </AjudaRecolhida>
      </form>
    </JanelaModal>
  );
}
