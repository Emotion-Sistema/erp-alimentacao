"use client";

/**
 * Aba "Pedido à franquia" (RC-11; só compras.gerenciar: sócio gerente e gerente): a lista de reposição sugerida por
 * sabor, como a Reposição das Compras (decisão 0042, parte 6). Não grava pedido: só mostra e baixa a planilha.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { linhasParaCsv } from "@erp/dominio/importar";
import { seloDoSabor, type ItemDoPedidoAFranquia, type PedidoAFranquia as Dados } from "@erp/dominio/potes";
import { chamar } from "../../chamar";
import { CartaoQueAbre, CartoesDaLista, EstadoDaLista, TabelaPadrao, usarCelular, type ColunaDaLista } from "../../lista-padrao";
import { baixarArquivo, podeTentarDeNovo } from "../comum";
import { TP } from "./textos";

const selo = (i: ItemDoPedidoAFranquia) => {
  const s = seloDoSabor({ ativo: true, situacao: i.situacao, semReposicao: i.semReposicao, emUso: null });
  return (
    <SeloDeSituacao situacao={s.situacao} data-testid="situacao-no-pedido">
      {s.texto}
    </SeloDeSituacao>
  );
};
const pedir = (i: ItemDoPedidoAFranquia) =>
  i.pedir === null ? (
    <span className="pts-suave">{TP.semLinha}</span>
  ) : (
    <strong className="pts-numero" data-testid="pedir">
      {TP.guardados(i.pedir)}
    </strong>
  );

export function PedidoAFranquia() {
  const [dados, setDados] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [podeRepetir, setPodeRepetir] = useState(true);
  const celular = usarCelular();
  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    const r = await chamar<Dados>("/api/estoque/sorvete/pedido");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setErro("");
    } else {
      setErro(r.mensagem);
      setPodeRepetir(podeTentarDeNovo(r.status));
    }
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const itens = dados?.itens ?? [];
  const colunas: ColunaDaLista<ItemDoPedidoAFranquia>[] = [
    { id: "sabor", titulo: TP.colSabor, fixa: true, celula: (i) => <strong>{i.nome}</strong> },
    { id: "situacao", titulo: TP.colSituacao, celula: selo },
    { id: "guardado", titulo: TP.colGuardado, alinhar: "fim", celula: (i) => <span className="pts-numero">{TP.guardados(i.guardado)}</span> },
    { id: "saudavel", titulo: TP.colSaudavel, alinhar: "fim", celula: (i) => <span className="pts-suave">{i.saudavel ?? "-"}</span> },
    { id: "pedir", titulo: TP.colPedir, alinhar: "fim", fixa: true, celula: pedir },
  ];

  function baixar() {
    if (!dados) return;
    baixarArquivo(
      `pedido-60-sabores-${dados.hoje}.csv`,
      linhasParaCsv([
        ["Pedido à franquia 60 Sabores", TP.dm(dados.hoje)],
        [],
        ["Sabor", "Situação", "Potes guardados", "Linha saudável", "Pedir (potes)"],
        ...itens.map((i) => [i.nome, seloDoSabor({ ativo: true, situacao: i.situacao, semReposicao: i.semReposicao, emUso: null }).texto, String(i.guardado), i.saudavel === null ? "" : String(i.saudavel), i.pedir === null ? "" : String(i.pedir)]),
        [],
        ["Total", "", "", "", String(dados.totalPotes)],
      ]),
    );
  }

  return (
    <div className="pts-sabores" data-testid="pedido-a-franquia">
      <p className="hor-tela__intro">{TP.pedidoIntro}</p>
      {dados && itens.length > 0 && (
        <div className="pts-resumo">
          <p className="pts-resumo__numero" data-testid="total-do-pedido">
            <span className="pts-suave">{TP.totalDoPedido}</span>
            <strong>{dados.totalPotes}</strong>
            <span className="pts-suave">{TP.totalApoio(itens.length)}</span>
          </p>
          {dados.semLinha > 0 && <Aviso tipo="atencao">{TP.semLinhaApoio(dados.semLinha)}</Aviso>}
          <Botao variante="secundario" onClick={baixar} data-testid="baixar-pedido">
            <Icone nome="documento" />
            {TP.baixar}
          </Botao>
        </div>
      )}
      <EstadoDaLista carregando={!dados} erro={erro} textoCarregando={TP.carregandoPedido} aoTentarDeNovo={podeRepetir ? () => void carregar() : undefined} vazio={dados && itens.length === 0 ? TP.pedidoVazio : null}>
        {celular ? (
          <CartoesDaLista
            rotulo={TP.rotuloPedido}
            linhas={itens}
            chave={(i) => i.saborId}
            propsDaLinha={(i) => ({ "data-testid": `pedido-${i.nome}` })}
            cartao={(i) => (
              <CartaoQueAbre titulo={i.nome} rotulo={i.nome} lado={selo(i)}>
                <span className="pts-cartao__linha">
                  {TP.colGuardado}: {TP.guardados(i.guardado)}
                </span>
                <span className="pts-cartao__linha">
                  {TP.colPedir}: {pedir(i)}
                </span>
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao rotulo={TP.rotuloPedido} colunas={colunas} linhas={itens} chave={(i) => i.saborId} ordem={null} aoOrdenar={() => undefined} propsDaLinha={(i) => ({ "data-testid": `pedido-${i.nome}` })} />
          </div>
        )}
      </EstadoDaLista>
    </div>
  );
}
