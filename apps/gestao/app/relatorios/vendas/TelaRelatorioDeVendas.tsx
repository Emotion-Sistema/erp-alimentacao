"use client";

/**
 * Relatório de vendas (decisão 0042, parte 10; imagem aprovada `relatorio-vendas-v1`): modelo Painel.
 * Só monta o que o servidor mandou (`relatorioDeVendas`); a troca de período é um link (o servidor confere
 * a permissão de novo e recalcula). Tocar num número abre o detalhe na gaveta.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { linhasParaCsv } from "@erp/dominio/importar";
import {
  DIAS_MAXIMOS_DO_RELATORIO,
  MAIS_VENDIDOS_NO_BLOCO,
  NOME_DO_PERIODO_DO_RELATORIO,
  enderecoDoRelatorio,
  textoDecimos,
  textoDoIntervalo,
  variacaoEmDecimos,
  type RelatorioDeVendas,
} from "@erp/dominio/relatorio-vendas";
import type { NumeroComparado } from "@erp/dominio/painel";
import { Campo } from "../../Campo";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { baixarArquivo } from "../../estoque/comum";
import { Interruptor } from "../../lista-padrao";
import { BarrasDoPainel, BlocoDoPainel, GraficoDeLinha, LinhaDoDetalhe, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel, TopoDaGaveta, type Variacao } from "../../painel/Painel";

type Metrica = "vendas" | "pedidos" | "ticket";
type Detalhe = Metrica | "mais-vendidos" | "personalizado" | null;

const NOME_DA_METRICA: Record<Metrica, string> = { vendas: "Vendas", pedidos: "Pedidos", ticket: "Tíquete médio" };
const DEFINICAO: Record<Metrica, string> = {
  vendas: "O valor dos itens enviados para a produção, já sem os cancelados, antes de descontos e sem a taxa de serviço.",
  pedidos: "Quantos pedidos tiveram itens enviados para a produção no período (pedido cancelado não conta).",
  ticket: "As vendas divididas pela quantidade de pedidos.",
};

const numero = (n: number) => n.toLocaleString("pt-BR");
const reaisDoEixo = (c: number) => `R$ ${(c / 100).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;

function variacao(n: NumeroComparado): Variacao {
  const d = variacaoEmDecimos(n);
  if (d === null) return { texto: n.atual === 0 ? "sem movimento, como o período anterior" : "sem venda no período anterior", bom: null };
  return { texto: textoDecimos(d, true), bom: d >= 0 };
}

/** Uma célula da planilha: centavos viram "12,50" (o Excel brasileiro lê como número). */
const reaisNaPlanilha = (c: number) => (c / 100).toFixed(2).replace(".", ",");
const decimosNaPlanilha = (d: number) => (d / 10).toFixed(1).replace(".", ",");

export function TelaRelatorioDeVendas({ r, erro }: { r: RelatorioDeVendas; erro?: string }) {
  const router = useRouter();
  const [comparar, setComparar] = useState(true);
  const [detalhe, setDetalhe] = useState<Detalhe>(null);
  const [de, setDe] = useState(r.de);
  const [ate, setAte] = useState(r.ate);
  const [erroDoPeriodo, setErroDoPeriodo] = useState("");

  const intervalo = textoDoIntervalo(r.de, r.ate);
  const intervaloAnterior = textoDoIntervalo(r.anteriorDe, r.anteriorAte);
  const nomeAnterior = r.comparacao.charAt(0).toUpperCase() + r.comparacao.slice(1);
  const valorDe = (m: Metrica, v: number) => (m === "pedidos" ? numero(v) : reais(v));
  const comparado: Record<Metrica, NumeroComparado> = { vendas: r.vendasCentavos, pedidos: r.pedidos, ticket: r.ticketCentavos };
  const doCanal = (m: Metrica, c: RelatorioDeVendas["canais"][number]) => (m === "vendas" ? c.valorCentavos : m === "pedidos" ? c.pedidos : c.ticketCentavos);
  const titulo = r.grafico.tipo === "hora" ? "Vendas por hora" : "Vendas por dia";

  const baixar = () => {
    const linhas: string[][] = [
      ["Relatório de vendas"],
      ["Período", intervalo],
      ...(comparar ? [["Período anterior", intervaloAnterior]] : []),
      [],
      ["Indicador", "Este período", ...(comparar ? ["Período anterior", "Variação (%)"] : [])],
      ...(["vendas", "pedidos", "ticket"] as const).map((m) => {
        const n = comparado[m];
        const v = (x: number) => (m === "pedidos" ? String(x) : reaisNaPlanilha(x));
        const d = variacaoEmDecimos(n);
        return [m === "pedidos" ? "Pedidos" : `${NOME_DA_METRICA[m]} (R$)`, v(n.atual), ...(comparar ? [v(n.anterior), d === null ? "sem base" : decimosNaPlanilha(d)] : [])];
      }),
      [],
      [r.grafico.tipo === "hora" ? "Hora" : "Dia", "Vendas (R$)", ...(comparar ? ["Período anterior (R$)"] : [])],
      ...r.grafico.pontos.map((p) => [p.rotulo, p.atual === null ? "" : reaisNaPlanilha(p.atual), ...(comparar ? [reaisNaPlanilha(p.anterior)] : [])]),
      [],
      ["Mais vendidos", "Categoria", "Unidades", "Vendas (R$)"],
      ...r.maisVendidos.map((p) => [p.nome, p.categoria, String(p.quantidade), reaisNaPlanilha(p.valorCentavos)]),
      [],
      ["Canal", "Pedidos", "Vendas (R$)", "Participação (%)", "Tíquete médio (R$)"],
      ...r.canais.map((c) => [c.nome, String(c.pedidos), reaisNaPlanilha(c.valorCentavos), decimosNaPlanilha(c.participacaoDecimos), reaisNaPlanilha(c.ticketCentavos)]),
      ["Total", String(r.pedidos.atual), reaisNaPlanilha(r.vendasCentavos.atual), r.canais.length ? "100,0" : "0,0", reaisNaPlanilha(r.ticketCentavos.atual)],
    ];
    baixarArquivo(`vendas-${r.de}-a-${r.ate}.csv`, linhasParaCsv(linhas));
  };

  const verPersonalizado = () => {
    if (!de || !ate) return setErroDoPeriodo("Escolha a data inicial e a final.");
    if (de > ate) return setErroDoPeriodo("A data inicial vem antes da final.");
    if (ate > r.hoje) return setErroDoPeriodo("A data final não pode passar de hoje.");
    setErroDoPeriodo("");
    setDetalhe(null);
    router.push(enderecoDoRelatorio("personalizado", { de, ate }));
  };

  const metrica = detalhe === "vendas" || detalhe === "pedidos" || detalhe === "ticket" ? detalhe : null;

  return (
    <div className="hor-tela pn" data-testid="relatorio-vendas" data-periodo={r.periodo}>
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Relatório de vendas</h1>
          <span className="pn__intervalo" data-testid="intervalo">
            {intervalo}
          </span>
          <p className="hor-tela__intro">Quanto a loja vendeu no período, comparado com o período anterior. Toque num número para ver o detalhe.</p>
        </div>
        <div className="pn__botoes">
          <Botao variante="secundario" onClick={() => window.print()}>
            Imprimir
          </Botao>
          {/* Com a janela do período aberta, o botão forte é o dela (um só laranja por tela). */}
          <Botao variante={detalhe === "personalizado" ? "secundario" : "primario"} onClick={baixar}>
            Baixar planilha
          </Botao>
        </div>
      </div>

      <div className="pn__filtros">
        <PeriodosDoPainel
          atual={r.periodo}
          opcoes={r.periodos.map((p) =>
            p === "personalizado"
              ? { id: p, texto: NOME_DO_PERIODO_DO_RELATORIO[p], icone: "calendario" as const, aoEscolher: () => setDetalhe("personalizado") }
              : { id: p, texto: NOME_DO_PERIODO_DO_RELATORIO[p], href: enderecoDoRelatorio(p) },
          )}
        />
        <span className="pn-comparar">
          <Interruptor ligado={comparar} rotulo="Comparar com o período anterior" aoMudar={setComparar} testid="comparar" />
          <span aria-hidden="true">Comparar com o período anterior</span>
        </span>
      </div>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}

      <NumerosDoPainel rotulo="Números do período">
        {(["vendas", "pedidos", "ticket"] as const).map((m) => (
          <NumeroDoPainel
            key={m}
            id={m}
            rotulo={NOME_DA_METRICA[m]}
            icone={m === "vendas" ? "dinheiro" : m === "pedidos" ? "recibo" : "moeda"}
            valor={valorDe(m, comparado[m].atual)}
            variacao={comparar ? variacao(comparado[m]) : null}
            comparacao={`vs. ${r.comparacao}`}
            aoAbrir={() => setDetalhe(m)}
          />
        ))}
      </NumerosDoPainel>
      <p className="pn__nota">Vendas: o valor dos itens enviados para a produção, já sem os cancelados, antes de descontos e sem a taxa de serviço.</p>

      <div className="pn__meio">
        <BlocoDoPainel id="linha" titulo={titulo}>
          <GraficoDeLinha
            id="vendas"
            titulo={titulo}
            pontos={r.grafico.pontos}
            nomeAtual="Este período"
            nomeAnterior={nomeAnterior}
            comparar={comparar}
            formatar={reais}
            formatarEixo={reaisDoEixo}
            vazio="Sem vendas neste período."
          />
        </BlocoDoPainel>
        <BlocoDoPainel
          id="mais-vendidos"
          titulo="Mais vendidos"
          acao={
            r.maisVendidos.length > MAIS_VENDIDOS_NO_BLOCO ? (
              <button type="button" className="pn-bloco__mais" onClick={() => setDetalhe("mais-vendidos")} aria-haspopup="dialog">
                Ver todos
              </button>
            ) : undefined
          }
        >
          {r.maisVendidos.length === 0 ? (
            <p className="hor-vazio">Nenhum produto vendido neste período.</p>
          ) : (
            <BarrasDoPainel
              rotulo="Mais vendidos, em unidades"
              linhas={r.maisVendidos.slice(0, MAIS_VENDIDOS_NO_BLOCO).map((p) => ({ chave: String(p.produtoId), nome: p.nome, valor: p.quantidade, texto: `${numero(p.quantidade)} un` }))}
            />
          )}
        </BlocoDoPainel>
      </div>

      <BlocoDoPainel id="canais" titulo="Vendas por canal">
        {r.canais.length === 0 ? (
          <p className="hor-vazio">Sem vendas neste período.</p>
        ) : (
          <div className="pn-tabela__rolagem">
            <table className="pn-tabela pn-tabela--cartoes" data-testid="tabela-canais">
              <thead>
                <tr>
                  <th scope="col">Canal</th>
                  <th scope="col">Pedidos</th>
                  <th scope="col">Vendas</th>
                  <th scope="col">Participação</th>
                  <th scope="col">Tíquete médio</th>
                </tr>
              </thead>
              <tbody>
                {r.canais.map((c) => (
                  <tr key={c.canal} data-canal={c.canal}>
                    <th scope="row">{c.nome}</th>
                    <td data-rotulo="Pedidos">{numero(c.pedidos)}</td>
                    <td data-rotulo="Vendas">
                      <strong>{reais(c.valorCentavos)}</strong>
                    </td>
                    <td data-rotulo="Participação">{textoDecimos(c.participacaoDecimos)}</td>
                    <td data-rotulo="Tíquete médio">{reais(c.ticketCentavos)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Total</th>
                  <td data-rotulo="Pedidos">{numero(r.pedidos.atual)}</td>
                  <td data-rotulo="Vendas">{reais(r.vendasCentavos.atual)}</td>
                  <td data-rotulo="Participação">100,0%</td>
                  <td data-rotulo="Tíquete médio">{reais(r.ticketCentavos.atual)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </BlocoDoPainel>

      {metrica && (
        <JanelaModal
          titulo={NOME_DA_METRICA[metrica]}
          tituloVisivel={<TopoDaGaveta olho="Relatório de vendas" titulo={NOME_DA_METRICA[metrica]} />}
          sujo={false} aoMexer={() => undefined} aoFechar={() => setDetalhe(null)} className="lp-gaveta pn-gaveta" data-testid="detalhe">
          <div className="pn-detalhe">
            <div>
              <p className="pn-detalhe__valor" data-testid="detalhe-valor">
                {valorDe(metrica, comparado[metrica].atual)}
              </p>
              <p>{intervalo}</p>
            </div>
            <p>{DEFINICAO[metrica]}</p>
            {comparar && (
              <div className="pn-detalhe__parte">
                <h3>Período anterior ({r.comparacao})</h3>
                <LinhaDoDetalhe nome={intervaloAnterior} valor={valorDe(metrica, comparado[metrica].anterior)} />
                <LinhaDoDetalhe nome="Variação" valor={variacao(comparado[metrica]).texto} />
              </div>
            )}
            {metrica === "ticket" && (
              <div className="pn-detalhe__parte">
                <h3>Como é calculado</h3>
                <p>
                  {reais(r.vendasCentavos.atual)} ÷ {numero(r.pedidos.atual)} {r.pedidos.atual === 1 ? "pedido" : "pedidos"}
                </p>
              </div>
            )}
            <div className="pn-detalhe__parte">
              <h3>Por canal</h3>
              {r.canais.length === 0 ? <p>Sem vendas neste período.</p> : r.canais.map((c) => <LinhaDoDetalhe key={c.canal} nome={c.nome} valor={valorDe(metrica, doCanal(metrica, c))} />)}
            </div>
          </div>
        </JanelaModal>
      )}

      {detalhe === "mais-vendidos" && (
        <JanelaModal
          titulo="Mais vendidos"
          tituloVisivel={<TopoDaGaveta olho="Relatório de vendas" titulo="Mais vendidos" />}
          sujo={false} aoMexer={() => undefined} aoFechar={() => setDetalhe(null)} className="lp-gaveta pn-gaveta" data-testid="detalhe">
          <div className="pn-detalhe">
            <p>
              {intervalo}. Unidades vendidas, já sem as canceladas (os {r.maisVendidos.length} primeiros).
            </p>
            <div className="pn-tabela__rolagem">
              <table className="pn-tabela">
                <thead>
                  <tr>
                    <th scope="col">Produto</th>
                    <th scope="col">Unidades</th>
                    <th scope="col">Vendas</th>
                  </tr>
                </thead>
                <tbody>
                  {r.maisVendidos.map((p) => (
                    <tr key={p.produtoId}>
                      <th scope="row">
                        {p.nome}
                        <br />
                        <small>{p.categoria}</small>
                      </th>
                      <td>{numero(p.quantidade)}</td>
                      <td>{reais(p.valorCentavos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </JanelaModal>
      )}

      {detalhe === "personalizado" && (
        <JanelaModal
          titulo="Período personalizado"
          tituloVisivel={<TopoDaGaveta olho="Relatório de vendas" titulo="Período personalizado" />}
          sujo={false}
          aoMexer={() => undefined}
          aoFechar={() => setDetalhe(null)}
          className="lp-gaveta pn-gaveta"
          data-testid="janela-personalizado"
          rodape={<Botao onClick={verPersonalizado}>Ver o período</Botao>}
        >
          <div className="pn-detalhe">
            <p>Escolha o primeiro e o último dia (até {DIAS_MAXIMOS_DO_RELATORIO} dias). A comparação é com os mesmos tantos dias logo antes.</p>
            <Campo rotulo="Data inicial" explicacao="O primeiro dia do período." exemplo="01/11/2026" type="date" value={de} max={r.hoje} onChange={(e) => setDe(e.target.value)} />
            <Campo rotulo="Data final" explicacao="O último dia do período (no máximo hoje)." exemplo="30/11/2026" type="date" value={ate} max={r.hoje} onChange={(e) => setAte(e.target.value)} />
            {erroDoPeriodo && <Aviso tipo="perigo">{erroDoPeriodo}</Aviso>}
          </div>
        </JanelaModal>
      )}
    </div>
  );
}
