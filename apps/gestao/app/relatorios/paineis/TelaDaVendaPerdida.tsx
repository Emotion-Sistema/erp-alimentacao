"use client";

/**
 * Painéis, aba Venda perdida (E33, PR 4; decisão 0081 seção 7): quanto tempo cada produto ficou sem venda (esgotado pelo
 * estoque ou "acabou" pela produção, no horário de venda) e a ESTIMATIVA do que se deixou de vender, com a conta à mostra.
 * Só monta o que o servidor mandou (`paineisDeVendaPerdida`); trocar o período ou o canal é um link. Os números abrem a lista
 * dos períodos que os formam (a mesma gaveta das outras abas), no instante do painel.
 */
import { useState } from "react";
import { Aviso, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { NOME_DO_PERIODO_DO_RELATORIO, diaLongo, textoDoIntervalo } from "@erp/dominio/relatorio-vendas";
import { NOME_DO_CANAL_DOS_PAINEIS, SEMANAS_DA_ESTIMATIVA, enderecoDaVendaPerdida, textoDeDecimos, textoDeSegundos, type PaineisDeVendaPerdida } from "@erp/dominio/paineis";
import { BarrasDoPainel, BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel } from "../../painel/Painel";
import { GavetaDaOrigem, type NumeroAberto } from "./GavetaDaOrigem";
import { AbasDosPaineis } from "./TelaDosTempos";

const numero = (n: number) => n.toLocaleString("pt-BR");
const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const vezes = (n: number) => `${numero(n)} ${n === 1 ? "vez" : "vezes"}`;
const unidades = (d: number) => `${textoDeDecimos(d)} ${d === 10 ? "unidade" : "unidades"}`;

export function TelaDaVendaPerdida({ p, erro }: { p: PaineisDeVendaPerdida; erro?: string }) {
  const [aberto, setAberto] = useState<NumeroAberto<PaineisDeVendaPerdida> | null>(null);
  const f = p.filtro;
  const comparacao = maiuscula(p.comparacao);
  const dinheiro = p.centavos !== null;
  const abrirTotal = (titulo: string, medida: "segundos" | "eventos" | "decimos" | "centavos") =>
    setAberto({
      alvo: "semVenda",
      titulo,
      esperadoDe: (q) => {
        const n = medida === "segundos" ? q.segundos : medida === "eventos" ? q.vezes : medida === "decimos" ? q.decimos : q.centavos;
        return { medida, atual: n?.atual ?? null, anterior: n?.anterior ?? null };
      },
    });

  return (
    <div className="hor-tela pn" data-testid="paineis-venda-perdida" data-periodo={f.periodo} data-canal={f.canal ?? ""}>
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Painéis</h1>
          <span className="pn__intervalo" data-testid="intervalo">
            {textoDoIntervalo(p.de, p.ate)}
          </span>
          {(f.canal || p.vista.soSalao) && (
            <span className="pn__selos">
              {f.canal && <SeloDeSituacao situacao="info">{NOME_DO_CANAL_DOS_PAINEIS[f.canal]}</SeloDeSituacao>}
              {p.vista.soSalao && <SeloDeSituacao situacao="info">Só a loja</SeloDeSituacao>}
            </span>
          )}
          <p className="hor-tela__intro">Quanto tempo cada produto ficou sem venda (esgotado ou &quot;acabou&quot;, no horário de venda) e uma estimativa do que se deixou de vender. Toque num número para ver os períodos que o formam.</p>
        </div>
      </div>

      <AbasDosPaineis atual="venda-perdida" filtro={f} />
      <div className="pn__filtros">
        <PeriodosDoPainel
          atual={f.periodo}
          opcoes={p.vista.periodos
            .filter((x) => x !== "personalizado")
            .map((x) => ({ id: x, texto: NOME_DO_PERIODO_DO_RELATORIO[x], href: enderecoDaVendaPerdida({ periodo: x, ...(f.canal ? { canal: f.canal } : {}) }) }))}
        />
      </div>
      <div className="pn__filtros">
        <PeriodosDoPainel
          rotulo="Canal"
          atual={f.canal ?? "todos"}
          opcoes={[
            { id: "todos", texto: p.vista.soSalao ? "Toda a loja" : "Todos os canais", href: enderecoDaVendaPerdida({ ...f, canal: undefined }) },
            ...p.vista.canais.map((c) => ({ id: c, texto: NOME_DO_CANAL_DOS_PAINEIS[c], href: enderecoDaVendaPerdida({ ...f, canal: c }) })),
          ]}
        />
      </div>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}

      <BlocoDoPainel id="venda-perdida" titulo="Venda perdida (estimativa)">
        <p className="pn__nota pn__nota--bloco" data-testid="conta-da-estimativa">
          Estimativa: a média do que o produto vendeu nas {SEMANAS_DA_ESTIMATIVA} semanas anteriores, no mesmo dia da semana e na mesma hora, em cada canal,
          vezes o tempo que ficou sem venda naquele canal{dinheiro ? ", pelo preço base de hoje do cardápio (sem tamanhos nem adicionais)" : ""}. Produto cadastrado há menos de{" "}
          {SEMANAS_DA_ESTIMATIVA} semanas fica sem base e fora da estimativa{p.semBase > 0 ? ` (${vezes(p.semBase)} neste período)` : ""}. O tempo sem venda junta os canais: sem
          venda na loja e no delivery na mesma hora conta uma vez. A ronda confere de 5 em 5 minutos.
        </p>
        <NumerosDoPainel rotulo="Venda perdida">
          <NumeroDoPainel
            id="sem-venda-tempo"
            rotulo="Tempo sem venda"
            icone="relogio"
            valor={textoDeSegundos(p.segundos.atual)}
            apoio={`${comparacao}: ${textoDeSegundos(p.segundos.anterior)}.`}
            aoAbrir={() => abrirTotal("Tempo sem venda", "segundos")}
          />
          <NumeroDoPainel
            id="sem-venda-vezes"
            rotulo="Vezes sem venda"
            icone="sino"
            valor={numero(p.vezes.atual)}
            apoio={`${numero(p.produtos.atual)} ${p.produtos.atual === 1 ? "produto" : "produtos"}. ${comparacao}: ${vezes(p.vezes.anterior)}.`}
            aoAbrir={() => abrirTotal("Vezes sem venda", "eventos")}
          />
          {p.decimos && (
            <NumeroDoPainel
              id="sem-venda-unidades"
              rotulo="Estimativa em unidades"
              icone="pacote"
              valor={textoDeDecimos(p.decimos.atual)}
              apoio={`${comparacao}: ${unidades(p.decimos.anterior)}.`}
              aoAbrir={() => abrirTotal("Estimativa em unidades", "decimos")}
            />
          )}
          {dinheiro && (
            <NumeroDoPainel
              id="sem-venda-reais"
              rotulo="Estimativa em R$"
              icone="dinheiro"
              valor={reais(p.centavos!.atual)}
              apoio={`${comparacao}: ${reais(p.centavos!.anterior)}.`}
              aoAbrir={() => abrirTotal("Estimativa em R$", "centavos")}
            />
          )}
        </NumerosDoPainel>
      </BlocoDoPainel>

      {p.vezes.atual === 0 ? (
        <p className="hor-vazio">Nenhum produto ficou sem venda neste período.</p>
      ) : (
        <div className="pn__meio">
          <BlocoDoPainel id="sem-venda-produtos" titulo="Por produto">
            <BarrasDoPainel
              rotulo="Tempo sem venda por produto"
              cor="neutra"
              linhas={p.porProduto.map((g) => ({
                chave: String(g.produtoId),
                nome: g.nome,
                valor: g.segundos,
                texto: textoDeSegundos(g.segundos),
                apoio: `${maiuscula(vezes(g.vezes))}; estimativa ${[g.decimos !== null ? unidades(g.decimos) : null, g.centavos !== null ? reais(g.centavos) : null].filter(Boolean).join(", ")}${
                  g.semBase ? `; ${vezes(g.semBase)} sem base` : ""
                }.`,
                aoAbrir: () =>
                  setAberto({
                    alvo: "semVenda",
                    titulo: `Venda perdida: ${g.nome}`,
                    produtoId: g.produtoId,
                    esperadoDe: (q) => ({ medida: "segundos", atual: q.porProduto.find((x) => x.produtoId === g.produtoId)?.segundos ?? null, anterior: null }),
                  }),
              }))}
            />
          </BlocoDoPainel>
          <BlocoDoPainel id="sem-venda-dias" titulo="Itens esgotados por dia">
            <BarrasDoPainel
              rotulo="Produtos sem venda por dia"
              cor="neutra"
              linhas={p.porDia.map((g) => ({
                chave: g.dia,
                nome: diaLongo(g.dia),
                valor: g.produtos,
                texto: `${numero(g.produtos)} ${g.produtos === 1 ? "produto" : "produtos"}`,
                apoio: `${maiuscula(vezes(g.vezes))}, ${textoDeSegundos(g.segundos)} sem venda.`,
                aoAbrir: () =>
                  setAberto({
                    alvo: "semVenda",
                    titulo: `Venda perdida: ${diaLongo(g.dia)}`,
                    dia: g.dia,
                    esperadoDe: (q) => ({ medida: "segundos", atual: q.porDia.find((x) => x.dia === g.dia)?.segundos ?? null, anterior: null }),
                  }),
              }))}
            />
          </BlocoDoPainel>
        </div>
      )}

      {aberto && (
        <GavetaDaOrigem filtro={f} numero={aberto} esperado={aberto.esperadoDe(p)} instante={p.agora} comparacao={p.comparacao} fuso={p.fuso} dinheiro={dinheiro} aoFechar={() => setAberto(null)} />
      )}
    </div>
  );
}
