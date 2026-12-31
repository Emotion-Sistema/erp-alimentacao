"use client";

/**
 * Painéis, aba Tempos (E33, PR 3; decisão 0081): prometido x realizado da cozinha e da entrega e o tempo real de preparo por
 * produto, estação e turno. Só monta o que o servidor mandou (`paineisDeTempos`); trocar o período ou o canal é um link. Todo
 * número abre a lista que o forma (a mesma gaveta da aba Vendas), no instante do painel.
 */
import { useState } from "react";
import { Aviso, SeloDeSituacao } from "@erp/interface";
import { NOME_DO_PERIODO_DO_RELATORIO, textoDoIntervalo } from "@erp/dominio/relatorio-vendas";
import { NOME_DO_CANAL_DOS_PAINEIS, enderecoDaVendaPerdida, enderecoDoEstoque, enderecoDoSalao, enderecoDosPaineis, enderecoDosTempos, textoDeSegundos, type FiltroDosPaineis, type PaineisDeTempos, type PreparoDoPainel, type SituacaoDoPrazo } from "@erp/dominio/paineis";
import type { NumeroComparado } from "@erp/dominio/painel";
import { BarrasDoPainel, BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel } from "../../painel/Painel";
import { GavetaDaOrigem, type NumeroAberto } from "./GavetaDaOrigem";

const numero = (n: number) => n.toLocaleString("pt-BR");
const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** As abas da área Painéis; o período e o canal vão junto (os outros filtros são só da aba Vendas). */
export function AbasDosPaineis({ atual, filtro }: { atual: "vendas" | "tempos" | "venda-perdida" | "estoque" | "salao"; filtro: FiltroDosPaineis }) {
  const base: FiltroDosPaineis = { periodo: filtro.periodo, ...(filtro.de ? { de: filtro.de } : {}), ...(filtro.ate ? { ate: filtro.ate } : {}), ...(filtro.canal ? { canal: filtro.canal } : {}) };
  return (
    <div className="pn__filtros">
      <PeriodosDoPainel
        rotulo="Painel"
        atual={atual}
        opcoes={[
          { id: "vendas", texto: "Vendas", icone: "grafico", href: enderecoDosPaineis(base) },
          { id: "tempos", texto: "Tempos", icone: "relogio", href: enderecoDosTempos(base) },
          { id: "venda-perdida", texto: "Venda perdida", icone: "pacote", href: enderecoDaVendaPerdida(base) },
          { id: "salao", texto: "Salão", icone: "mesa", href: enderecoDoSalao({ periodo: base.periodo, ...(base.de ? { de: base.de } : {}), ...(base.ate ? { ate: base.ate } : {}) }) },
          { id: "estoque", texto: "Estoque", icone: "caixa", href: enderecoDoEstoque({ periodo: base.periodo, ...(base.de ? { de: base.de } : {}), ...(base.ate ? { ate: base.ate } : {}) }) },
        ]}
      />
    </div>
  );
}

type Prazo = "cozinha" | "entregas";
type CampoDoPrazo = "total" | "noPrazo" | "atrasadas" | "atrasoMedioS";

export function TelaDosTempos({ p, erro }: { p: PaineisDeTempos; erro?: string }) {
  const [aberto, setAberto] = useState<NumeroAberto<PaineisDeTempos> | null>(null);
  const f = p.filtro;
  const intervalo = textoDoIntervalo(p.de, p.ate);
  const comparacao = maiuscula(p.comparacao);

  const doPrazo = (bloco: Prazo, q: PaineisDeTempos) => (bloco === "cozinha" ? q.cozinha : q.entregas);
  const abrirPrazo = (bloco: Prazo, titulo: string, situacao: SituacaoDoPrazo, campo: CampoDoPrazo) =>
    setAberto({
      alvo: bloco === "cozinha" ? "rodadas" : "entregas",
      titulo,
      situacao,
      esperadoDe: (q) => {
        const b = doPrazo(bloco, q);
        const n: NumeroComparado | undefined = b?.[campo];
        // A lista com todas as atrasadas (todas ou só as atrasadas) confere também o atraso médio (B1 da revisão do PR 742).
        const media = situacao === "todas" || situacao === "atrasadas" ? { atrasoMedioS: { atual: b?.atrasoMedioS.atual ?? null, anterior: b?.atrasoMedioS.anterior ?? null } } : {};
        return { medida: campo === "atrasoMedioS" ? "mediaS" : "eventos", atual: n?.atual ?? null, anterior: n?.anterior ?? null, ...media };
      },
    });

  const numerosDoPrazo = (bloco: Prazo) => {
    const b = doPrazo(bloco, p)!;
    const nomes = bloco === "cozinha" ? { total: "Rodadas", um: "rodada", varios: "rodadas" } : { total: "Entregas", um: "entrega", varios: "entregas" };
    const qtd = (v: number) => `${numero(v)} ${v === 1 ? nomes.um : nomes.varios}`;
    const antes = (n: NumeroComparado, texto: (v: number) => string) => `${comparacao}: ${texto(n.anterior)}.`;
    return (
      <NumerosDoPainel rotulo={bloco === "cozinha" ? "Prometido x realizado da cozinha" : "Prometido x realizado da entrega"}>
        <NumeroDoPainel id={`${bloco}-total`} rotulo={nomes.total} icone="recibo" valor={numero(b.total.atual)} apoio={antes(b.total, qtd)} aoAbrir={() => abrirPrazo(bloco, nomes.total, "todas", "total")} />
        <NumeroDoPainel id={`${bloco}-no-prazo`} rotulo="No prazo" icone="relogio" valor={numero(b.noPrazo.atual)} apoio={antes(b.noPrazo, qtd)} aoAbrir={() => abrirPrazo(bloco, `${nomes.total}: no prazo`, "no_prazo", "noPrazo")} />
        <NumeroDoPainel id={`${bloco}-atrasadas`} rotulo="Atrasadas" icone="sino" valor={numero(b.atrasadas.atual)} apoio={antes(b.atrasadas, qtd)} aoAbrir={() => abrirPrazo(bloco, `${nomes.total}: atrasadas`, "atrasadas", "atrasadas")} />
        <NumeroDoPainel
          id={`${bloco}-atraso-medio`}
          rotulo="Atraso médio"
          icone="relogio"
          valor={textoDeSegundos(b.atrasoMedioS.atual)}
          apoio={`${antes(b.atrasoMedioS, textoDeSegundos)} Só das atrasadas.`}
          aoAbrir={() => abrirPrazo(bloco, `${nomes.total}: atraso médio`, "atrasadas", "atrasoMedioS")}
        />
        {bloco === "cozinha" && p.cozinha && (
          <NumeroDoPainel
            id="cozinha-pendentes"
            rotulo="Ainda na produção"
            icone="chama"
            valor={numero(p.cozinha.pendentes)}
            aoAbrir={() => setAberto({ alvo: "rodadas", titulo: "Rodadas: ainda na produção", situacao: "pendentes", esperadoDe: (q) => ({ medida: "eventos", atual: q.cozinha?.pendentes ?? null, anterior: null }) })}
          />
        )}
      </NumerosDoPainel>
    );
  };

  const barrasDoPreparo = (rotulo: string, grupos: PreparoDoPainel[], campo: "produtoId" | "estacaoId" | "turnoId", de: (q: PaineisDeTempos) => PreparoDoPainel[] | undefined) => (
    <BarrasDoPainel
      rotulo={rotulo}
      cor="neutra"
      linhas={grupos.map((g) => ({
        chave: String(g.chave ?? "fora"),
        nome: g.nome,
        valor: g.mediaS,
        texto: textoDeSegundos(g.mediaS),
        apoio: `${numero(g.amostras)} ${g.amostras === 1 ? "medida" : "medidas"}${g.cadastroS ? `, cadastro ${textoDeSegundos(g.cadastroS)}` : ""}.`,
        aoAbrir:
          g.chave === null
            ? undefined
            : () =>
                setAberto({
                  alvo: "preparos",
                  titulo: `Tempo de preparo: ${g.nome}`,
                  [campo]: g.chave!,
                  esperadoDe: (q) => ({ medida: "mediaS", atual: de(q)?.find((x) => x.chave === g.chave)?.mediaS ?? null, anterior: null }),
                }),
      }))}
    />
  );

  return (
    <div className="hor-tela pn" data-testid="paineis-tempos" data-periodo={f.periodo} data-canal={f.canal ?? ""}>
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Painéis</h1>
          <span className="pn__intervalo" data-testid="intervalo">
            {intervalo}
          </span>
          {(f.canal || p.vista.soSalao) && (
            <span className="pn__selos">
              {f.canal && <SeloDeSituacao situacao="info">{NOME_DO_CANAL_DOS_PAINEIS[f.canal]}</SeloDeSituacao>}
              {p.vista.soSalao && <SeloDeSituacao situacao="info">Só o salão</SeloDeSituacao>}
            </span>
          )}
          <p className="hor-tela__intro">O prometido e o realizado da cozinha e da entrega e o tempo real de preparo. Toque num número para ver a lista que o forma.</p>
        </div>
      </div>

      <AbasDosPaineis atual="tempos" filtro={f} />
      <div className="pn__filtros">
        <PeriodosDoPainel
          atual={f.periodo}
          opcoes={p.vista.periodos
            .filter((x) => x !== "personalizado")
            .map((x) => ({ id: x, texto: NOME_DO_PERIODO_DO_RELATORIO[x], href: enderecoDosTempos({ periodo: x, ...(f.canal ? { canal: f.canal } : {}) }) }))}
        />
      </div>
      <div className="pn__filtros">
        <PeriodosDoPainel
          rotulo="Canal"
          atual={f.canal ?? "todos"}
          opcoes={[
            { id: "todos", texto: p.vista.soSalao ? "Todo o salão" : "Todos os canais", href: enderecoDosTempos({ ...f, canal: undefined }) },
            ...p.vista.canais.map((c) => ({ id: c, texto: NOME_DO_CANAL_DOS_PAINEIS[c], href: enderecoDosTempos({ ...f, canal: c }) })),
          ]}
        />
      </div>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}

      {!p.cozinha ? (
        <p className="hor-vazio">Os tempos são listas de pedidos: seu cargo não vê os pedidos, então esta aba fica vazia.</p>
      ) : (
        <>
          <BlocoDoPainel id="cozinha" titulo="Cozinha: prometido x realizado">
            <p className="pn__nota pn__nota--bloco">Cada rodada enviada no período: o prometido é a previsão gravada no envio; o realizado, quando o último item ficou pronto.</p>
            {numerosDoPrazo("cozinha")}
          </BlocoDoPainel>
          {p.entregas && (
            <BlocoDoPainel id="entregas" titulo="Entrega: prometido x realizado">
              <p className="pn__nota pn__nota--bloco">
                Pedidos da loja online entregues no período. O prometido é o da cozinha mais o prazo a mais da casa e o tempo do bairro (como o cliente viu). Nas
                atrasadas, em média: {textoDeSegundos(p.entregas.cozinhaMedioS)} na cozinha e {textoDeSegundos(p.entregas.ruaMedioS)} na rua.
              </p>
              {numerosDoPrazo("entregas")}
              {p.entregas.semPrevisao > 0 && (
                <p className="pn__nota" data-testid="entregas-sem-previsao">
                  {numero(p.entregas.semPrevisao)} {p.entregas.semPrevisao === 1 ? "entrega sem previsão gravada, fora da conta" : "entregas sem previsão gravada, fora da conta"}.
                </p>
              )}
            </BlocoDoPainel>
          )}
          {p.preparo && (
            <BlocoDoPainel id="preparo" titulo="Tempo real de preparo">
              <button
                type="button"
                className="pn-celula pn-celula--total"
                aria-haspopup="dialog"
                data-testid="numero-preparo"
                onClick={() => setAberto({ alvo: "preparos", titulo: "Tempo de preparo", esperadoDe: (q) => ({ medida: "mediaS", atual: q.preparo?.mediaS ?? null, anterior: null }) })}
              >
                <strong>{textoDeSegundos(p.preparo.mediaS)}</strong>
                <span>
                  Média de {numero(p.preparo.amostras)} {p.preparo.amostras === 1 ? "medida" : "medidas"}, do &quot;Em preparo&quot; ao &quot;Pronto&quot; (itens de 1 unidade).
                </span>
              </button>
              {p.preparo.amostras === 0 ? (
                <p className="hor-vazio">Nenhum preparo medido neste período.</p>
              ) : (
                <div className="pn__meio">
                  <div>
                    <h3 className="pn-bloco__subtitulo">Por produto</h3>
                    {barrasDoPreparo("Tempo de preparo por produto", p.preparo.porProduto, "produtoId", (q) => q.preparo?.porProduto)}
                  </div>
                  <div>
                    <h3 className="pn-bloco__subtitulo">Por estação</h3>
                    {barrasDoPreparo("Tempo de preparo por estação", p.preparo.porEstacao, "estacaoId", (q) => q.preparo?.porEstacao)}
                    <h3 className="pn-bloco__subtitulo">Por turno</h3>
                    {barrasDoPreparo("Tempo de preparo por turno", p.preparo.porTurno, "turnoId", (q) => q.preparo?.porTurno)}
                  </div>
                </div>
              )}
            </BlocoDoPainel>
          )}
        </>
      )}

      {aberto && (
        <GavetaDaOrigem filtro={f} numero={aberto} esperado={aberto.esperadoDe(p)} instante={p.agora} comparacao={p.comparacao} fuso={p.fuso} dinheiro={false} aoFechar={() => setAberto(null)} />
      )}
    </div>
  );
}
