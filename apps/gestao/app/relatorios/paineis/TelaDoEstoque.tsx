"use client";

/**
 * Painéis, aba Estoque (E33, PR 6; decisão 0081 seção 8): giro e dias de estoque por item e área, e a sobra de produção x
 * produzido dos preparos (D6). Só monta o que o servidor mandou (`paineisDeEstoque`); trocar o período ou a área é um link.
 * Os números abrem a lista que os forma (a mesma gaveta das outras abas), no instante do painel.
 */
import { useState } from "react";
import { Aviso } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { NOME_DO_PERIODO_DO_RELATORIO, textoDoIntervalo } from "@erp/dominio/relatorio-vendas";
import { DIAS_PARA_ACABAR, enderecoDoEstoque, textoDeQ4, type AreaDoEstoqueDoPainel, type PaineisDeEstoque } from "@erp/dominio/paineis";
import { BarrasDoPainel, BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel } from "../../painel/Painel";
import { GavetaDaOrigem, type NumeroAberto } from "./GavetaDaOrigem";
import { AbasDosPaineis } from "./TelaDosTempos";

const numero = (n: number) => n.toLocaleString("pt-BR");
const NOME_DA_AREA: Readonly<Record<AreaDoEstoqueDoPainel, string>> = {
  cozinha: "Alimentos da cozinha",
  bebidas_salao: "Bebidas do salão",
  cafeteria: "Cafeteria",
  sorvete: "Potes de sorvete",
};

export function TelaDoEstoque({ p, erro }: { p: PaineisDeEstoque; erro?: string }) {
  const [aberto, setAberto] = useState<NumeroAberto<PaineisDeEstoque> | null>(null);
  const f = p.filtro;
  const semArea = p.areas.length === 0;
  const doGiro = (itemId: number, area: AreaDoEstoqueDoPainel) => (q: PaineisDeEstoque) => q.giro.find((g) => g.itemId === itemId && g.area === area)?.consumoQ4 ?? null;
  const daSobra = (itemId: number, area: AreaDoEstoqueDoPainel) => (q: PaineisDeEstoque) => q.sobra.find((g) => g.itemId === itemId && g.area === area)?.produzidoQ4 ?? null;

  return (
    <div className="hor-tela pn" data-testid="paineis-estoque" data-periodo={f.periodo} data-area={f.area ?? ""}>
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Painéis</h1>
          <span className="pn__intervalo" data-testid="intervalo">
            {textoDoIntervalo(p.de, p.ate)}
          </span>
          <p className="hor-tela__intro">
            O giro e os dias de estoque de cada item, e a sobra da produção dos preparos. Toque num número para ver os itens ou os movimentos que o formam.
          </p>
        </div>
      </div>

      <AbasDosPaineis atual="estoque" filtro={f} />
      <div className="pn__filtros">
        <PeriodosDoPainel
          atual={f.periodo}
          opcoes={p.vista.periodos
            .filter((x) => x !== "personalizado")
            .map((x) => ({ id: x, texto: NOME_DO_PERIODO_DO_RELATORIO[x], href: enderecoDoEstoque({ periodo: x, ...(f.area ? { area: f.area } : {}) }) }))}
        />
      </div>
      {p.areas.length > 1 || f.area ? (
        <div className="pn__filtros">
          <PeriodosDoPainel
            rotulo="Área"
            atual={f.area ?? "todas"}
            opcoes={[
              { id: "todas", texto: "Todas as áreas", href: enderecoDoEstoque({ periodo: f.periodo }) },
              ...(f.area ? [f.area] : p.areas).map((a) => ({ id: a, texto: NOME_DA_AREA[a], href: enderecoDoEstoque({ periodo: f.periodo, area: a }) })),
            ]}
          />
        </div>
      ) : null}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}

      {semArea ? (
        <p className="hor-vazio">Seu cargo não cuida de nenhuma área do estoque, então esta aba fica vazia.</p>
      ) : (
        <>
          <BlocoDoPainel id="giro" titulo="Giro e dias de estoque">
            <p className="pn__nota pn__nota--bloco" data-testid="conta-do-giro">
              Consumo: a venda, o uso e o que a produção gastou, menos a devolução (a perda não entra). Giro: consumo do período ÷ estoque médio (o saldo no fim de
              cada dia do período, com tudo). Dias de estoque: o livre de agora (sem bloqueado e sem vencido) ÷ o consumo por dia dos últimos {p.diasDoConsumo} dias (ou
              desde o primeiro consumo do item, se ele tiver menos), como a reposição, qualquer que seja o período escolhido.
            </p>
            <NumerosDoPainel rotulo="Estoque">
              <NumeroDoPainel
                id="estoque-itens"
                rotulo="Itens com consumo"
                icone="pacote"
                valor={numero(p.itensComConsumo)}
                aoAbrir={() => setAberto({ alvo: "estoqueItens", titulo: "Itens com consumo", esperadoDe: (q) => ({ medida: "eventos", atual: q.itensComConsumo, anterior: null }) })}
              />
              <NumeroDoPainel
                id="estoque-acabando"
                rotulo={`Acabam em até ${DIAS_PARA_ACABAR} dias`}
                icone="sino"
                valor={numero(p.acabando)}
                apoio={`Pelo livre e o consumo dos últimos ${p.diasDoConsumo} dias. O alerta é mais completo em 7 dias ou no Mês.`}
                aoAbrir={() =>
                  setAberto({ alvo: "estoqueItens", titulo: `Acabam em até ${DIAS_PARA_ACABAR} dias`, acabando: true, esperadoDe: (q) => ({ medida: "eventos", atual: q.acabando, anterior: null }) })
                }
              />
            </NumerosDoPainel>
            {p.giro.length === 0 ? (
              <p className="hor-vazio">Nenhum item teve consumo neste período.</p>
            ) : (
              <div className="pn-tabela__rolagem">
                <table className="pn-tabela pn-tabela--cartoes" data-testid="tabela-giro">
                  <thead>
                    <tr>
                      <th scope="col">Item</th>
                      <th scope="col">Área</th>
                      <th scope="col">Consumo</th>
                      <th scope="col">Estoque médio</th>
                      <th scope="col">Giro</th>
                      <th scope="col">Livre agora</th>
                      <th scope="col">Dias de estoque</th>
                    </tr>
                  </thead>
                  <tbody>
                    {p.giro.map((g) => (
                      <tr key={`${g.itemId}-${g.area}`} data-item={g.itemId}>
                        <th scope="row">{g.nome}</th>
                        <td data-rotulo="Área">{g.nomeDaArea}</td>
                        <td data-rotulo="Consumo">
                          <button
                            type="button"
                            className="pn-celula"
                            aria-haspopup="dialog"
                            onClick={() =>
                              setAberto({
                                alvo: "estoqueConsumo",
                                titulo: `Consumo: ${g.nome}`,
                                itemId: g.itemId,
                                area: g.area,
                                esperadoDe: (q) => ({ medida: "q4", atual: doGiro(g.itemId, g.area)(q), anterior: null }),
                              })
                            }
                          >
                            {textoDeQ4(g.consumoQ4)} {g.unidade}
                          </button>
                        </td>
                        <td data-rotulo="Estoque médio">{g.emContagem ? "em contagem" : g.medioQ4 === null ? "" : `${textoDeQ4(g.medioQ4)} ${g.unidade}`}</td>
                        <td data-rotulo="Giro">{g.emContagem ? "em contagem" : (g.giro ?? "sem estoque médio")}</td>
                        <td data-rotulo="Livre agora">{g.emContagem ? "em contagem" : g.hojeQ4 === null ? "" : `${textoDeQ4(g.hojeQ4)} ${g.unidade}`}</td>
                        <td data-rotulo="Dias de estoque">
                          {g.emContagem ? "em contagem" : g.dias === null ? "" : `${g.dias} ${g.dias === "1,0" ? "dia" : "dias"}`}
                          {!g.emContagem && g.dias !== null && g.diasDeMovimento !== null && g.diasDeMovimento < p.diasDoConsumo ? " (menos de 28 dias de movimento)" : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {p.itensComConsumo > p.giro.length && <p className="pn__nota">Os {numero(p.giro.length)} que acabam primeiro; a lista inteira abre em &quot;Itens com consumo&quot;.</p>}
          </BlocoDoPainel>

          <BlocoDoPainel id="sobra" titulo="Sobra de produção x produzido">
            <p className="pn__nota pn__nota--bloco">
              Dos preparos da casa: o que a produção rendeu e o que foi lançado como perda &quot;Sobra descartada&quot;. Só dá número útil depois de semanas de operação, e se a
              cozinha lançar a sobra.
              {p.sobraCentavos !== null ? ` Sobra no período: ${reais(p.sobraCentavos)} (custo médio).` : ""}
            </p>
            {p.sobra.length === 0 ? (
              <p className="hor-vazio">Nenhuma produção nem sobra neste período.</p>
            ) : (
              <BarrasDoPainel
                rotulo="Sobra por preparo"
                cor="neutra"
                linhas={p.sobra.map((s) =>
                  s.emContagem || s.sobraQ4 === null || s.produzidoQ4 === null
                    ? // Contagem cega (L2 da revisão do PR 766): o preparo em contagem não mostra quantidades, como a gaveta.
                      { chave: `${s.itemId}-${s.area}`, nome: `${s.nome} (${s.nomeDaArea})`, valor: 0, texto: "em contagem", apoio: "Os números voltam quando a contagem fechar." }
                    : {
                      chave: `${s.itemId}-${s.area}`,
                      nome: `${s.nome} (${s.nomeDaArea})`,
                      valor: s.sobraQ4,
                      texto: s.porcento === null ? `${textoDeQ4(s.sobraQ4)} ${s.unidade}` : `${s.porcento}%`,
                      apoio: `Sobra ${textoDeQ4(s.sobraQ4)} ${s.unidade} de ${textoDeQ4(s.produzidoQ4)} ${s.unidade} produzidos${s.sobraCentavos !== null ? ` (${reais(s.sobraCentavos)})` : ""}.`,
                      aoAbrir: () =>
                        setAberto({
                          alvo: "estoqueSobra",
                          titulo: `Sobra x produzido: ${s.nome}`,
                          itemId: s.itemId,
                          area: s.area,
                          esperadoDe: (q) => ({ medida: "q4", atual: daSobra(s.itemId, s.area)(q), anterior: null }),
                        }),
                      },
                )}
              />
            )}
          </BlocoDoPainel>
        </>
      )}

      {aberto && (
        <GavetaDaOrigem filtro={f} numero={aberto} esperado={aberto.esperadoDe(p)} instante={p.agora} comparacao={p.comparacao} fuso={p.fuso} dinheiro={false} aoFechar={() => setAberto(null)} />
      )}
    </div>
  );
}
