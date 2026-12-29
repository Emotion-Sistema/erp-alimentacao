"use client";

/**
 * A gaveta "de onde vem este número" dos Painéis (E33, decisão 0081): a lista que forma o número, lida da rota
 * `/api/paineis/origem` com o mesmo filtro do painel. O servidor confere a permissão do número e manda só o que o cargo vê:
 * quem vê os pedidos recebe os pedidos (cada um abre no Histórico); quem vê só o dinheiro (o financeiro), a soma por dia.
 * A soma em cima é a da lista inteira (todas as páginas) e é o número do painel.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { diaLongo, textoDoIntervalo } from "@erp/dominio/relatorio-vendas";
import { enderecoDaOrigem, type AlvoDaOrigem, type FiltroDosPaineis, type ListaDeOrigem, type SerieDaOrigem } from "@erp/dominio/paineis";
import { chamar } from "../../chamar";
import { JanelaModal } from "../../pecas/JanelaModal";
import { LinhaDoDetalhe, PeriodosDoPainel, TopoDaGaveta } from "../../painel/Painel";

export type NumeroAberto = { alvo: AlvoDaOrigem; titulo: string; hora?: number; produtoId?: number };

const numero = (n: number) => n.toLocaleString("pt-BR");

/** O que a lista soma, em palavras: "R$ 139,20 em 5 pedidos". */
function textoDaSoma(o: ListaDeOrigem): string {
  const partes: string[] = [];
  if (o.soma.centavos !== null) partes.push(reais(o.soma.centavos));
  if (o.alvo === "produto" && o.soma.quantidade !== null) partes.push(`${numero(o.soma.quantidade)} ${o.soma.quantidade === 1 ? "unidade" : "unidades"}`);
  if (o.soma.pedidos !== null) partes.push(`${numero(o.soma.pedidos)} ${o.soma.pedidos === 1 ? "pedido" : "pedidos"}`);
  return partes.join(" em ");
}

export function GavetaDaOrigem({
  filtro,
  numero: aberto,
  comparacao,
  fuso,
  dinheiro,
  aoFechar,
}: {
  filtro: FiltroDosPaineis;
  numero: NumeroAberto;
  comparacao: string;
  fuso: string;
  dinheiro: boolean;
  aoFechar: () => void;
}) {
  const [serie, setSerie] = useState<SerieDaOrigem>("atual");
  const [pagina, setPagina] = useState(1);
  const [estado, setEstado] = useState<{ carregando: boolean; erro: string; o: ListaDeOrigem | null }>({ carregando: true, erro: "", o: null });

  useEffect(() => {
    let vale = true;
    setEstado((e) => ({ ...e, carregando: true, erro: "" }));
    void chamar<ListaDeOrigem>(enderecoDaOrigem(filtro, { alvo: aberto.alvo, serie, hora: aberto.hora, produtoId: aberto.produtoId, pagina })).then((r) => {
      if (!vale) return;
      setEstado(r.ok && r.dados ? { carregando: false, erro: "", o: r.dados } : { carregando: false, erro: r.mensagem, o: null });
    });
    return () => {
      vale = false;
    };
  }, [filtro, aberto, serie, pagina]);

  const o = estado.o;
  const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: fuso, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const trocarSerie = (s: SerieDaOrigem) => {
    setSerie(s);
    setPagina(1);
  };

  return (
    <JanelaModal
      titulo={`De onde vem: ${aberto.titulo}`}
      tituloVisivel={<TopoDaGaveta olho="Painéis · de onde vem este número" titulo={aberto.titulo} />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="origem"
    >
      <div className="pn-detalhe">
        <PeriodosDoPainel
          rotulo="Qual período"
          atual={serie}
          opcoes={[
            { id: "atual", texto: "Este período", aoEscolher: () => trocarSerie("atual") },
            { id: "anterior", texto: `Comparação (${comparacao})`, aoEscolher: () => trocarSerie("anterior") },
          ]}
        />
        {estado.erro && <Aviso tipo="perigo">{estado.erro}</Aviso>}
        {estado.carregando && !o && <p className="hor-vazio">Carregando a lista…</p>}
        {o && (
          <>
            <div>
              <p className="pn-detalhe__valor" data-testid="origem-soma">
                {textoDaSoma(o)}
              </p>
              <p>{textoDoIntervalo(o.de, o.ate)}</p>
            </div>
            <p>
              {o.forma === "pedidos"
                ? "A lista inteira soma exatamente o número do painel. Toque num pedido para ver a linha do tempo dele."
                : "A soma por dia (seu cargo vê o valor sem a lista dos pedidos). A lista inteira soma exatamente o número do painel."}
            </p>
            {o.alvo === "ticket" && o.soma.centavos !== null && o.soma.pedidos ? (
              <div className="pn-detalhe__parte">
                <h3>Como é calculado</h3>
                <LinhaDoDetalhe nome="Vendas ÷ pedidos" valor={`${reais(o.soma.centavos)} ÷ ${numero(o.soma.pedidos)}`} />
              </div>
            ) : null}
            {o.linhas.length === 0 ? (
              <p className="hor-vazio">Nada neste período.</p>
            ) : (
              <div className="pn-tabela__rolagem">
                <table className="pn-tabela" data-testid="origem-lista">
                  <thead>
                    {o.forma === "pedidos" ? (
                      <tr>
                        <th scope="col">Pedido</th>
                        <th scope="col">Quando</th>
                        <th scope="col">Canal</th>
                        <th scope="col">Unidades</th>
                        {dinheiro && <th scope="col">Valor</th>}
                      </tr>
                    ) : (
                      <tr>
                        <th scope="col">Dia</th>
                        <th scope="col">Valor</th>
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {o.linhas.map((l) =>
                      l.tipo === "pedido" ? (
                        <tr key={l.pedidoId} data-pedido={l.pedidoId}>
                          <th scope="row">
                            <Link href={`/historico?pedido=${l.pedidoId}`}>Pedido {l.pedidoId}</Link>
                          </th>
                          <td>{quando(l.quando)}</td>
                          <td>{l.nomeDoCanal}</td>
                          <td>{numero(l.quantidade)}</td>
                          {dinheiro && <td>{l.valorCentavos === null ? "" : reais(l.valorCentavos)}</td>}
                        </tr>
                      ) : (
                        <tr key={l.dia} data-dia={l.dia}>
                          <th scope="row">{diaLongo(l.dia)}</th>
                          <td>{reais(l.valorCentavos)}</td>
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {o.paginas > 1 && (
              <div className="pn-detalhe__parte" data-testid="origem-paginas">
                <p>
                  Página {o.pagina} de {o.paginas}
                </p>
                <Botao variante="secundario" disabled={o.pagina <= 1 || estado.carregando} onClick={() => setPagina(o.pagina - 1)}>
                  Anterior
                </Botao>{" "}
                <Botao variante="secundario" disabled={o.pagina >= o.paginas || estado.carregando} onClick={() => setPagina(o.pagina + 1)}>
                  Próxima
                </Botao>
              </div>
            )}
          </>
        )}
      </div>
    </JanelaModal>
  );
}
