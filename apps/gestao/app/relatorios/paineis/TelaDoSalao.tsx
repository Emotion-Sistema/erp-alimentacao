"use client";

/**
 * Painéis, aba Salão (E33, PR 7; decisão 0081 seção 9): o tempo médio da mesa ocupada, o giro por horário e as mesas mais
 * usadas. Só monta o que o servidor mandou (`paineisDoSalao`); trocar o período é um link. Os números abrem a lista das
 * ocupações (a mesma gaveta das outras abas), no instante do painel.
 */
import { useState } from "react";
import { Aviso } from "@erp/interface";
import { NOME_DO_PERIODO_DO_RELATORIO, textoDoIntervalo } from "@erp/dominio/relatorio-vendas";
import { enderecoDoSalao, textoDaHora, textoDeSegundos, type PaineisDoSalao } from "@erp/dominio/paineis";
import { BarrasDoPainel, BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel } from "../../painel/Painel";
import { GavetaDaOrigem, type NumeroAberto } from "./GavetaDaOrigem";
import { AbasDosPaineis } from "./TelaDosTempos";

const numero = (n: number) => n.toLocaleString("pt-BR");
const maiuscula = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** O tempo médio; sem nenhuma mesa fechada, "Ainda sem fechar" (não "0 s"; L1 da 2ª revisão do PR 767). */
const tempoMedio = (s: number, fechadas: number | undefined) => (fechadas ? textoDeSegundos(s) : "Ainda sem fechar");
const vezes = (n: number) => `${numero(n)} ${n === 1 ? "ocupação" : "ocupações"}`;

export function TelaDoSalao({ p, erro }: { p: PaineisDoSalao; erro?: string }) {
  const [aberto, setAberto] = useState<NumeroAberto<PaineisDoSalao> | null>(null);
  const f = p.filtro;
  const comparacao = maiuscula(p.comparacao);

  return (
    <div className="hor-tela pn" data-testid="paineis-salao" data-periodo={f.periodo}>
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Painéis</h1>
          <span className="pn__intervalo" data-testid="intervalo">
            {textoDoIntervalo(p.de, p.ate)}
          </span>
          <p className="hor-tela__intro">Quanto tempo as mesas ficam ocupadas, em que horário o salão gira e as mesas mais usadas. Toque num número para ver as mesas que o formam.</p>
        </div>
      </div>

      <AbasDosPaineis atual="salao" filtro={f} />
      <div className="pn__filtros">
        <PeriodosDoPainel
          atual={f.periodo}
          opcoes={p.vista.periodos.filter((x) => x !== "personalizado").map((x) => ({ id: x, texto: NOME_DO_PERIODO_DO_RELATORIO[x], href: enderecoDoSalao({ periodo: x }) }))}
        />
      </div>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}

      {!p.ocupacoes || !p.mediaS || !p.porHora || !p.porMesa ? (
        <p className="hor-vazio">O salão são listas de pedidos de mesa: seu cargo não vê os pedidos, então esta aba fica vazia.</p>
      ) : (
        <>
          <BlocoDoPainel id="salao" titulo="Mesas ocupadas">
            <p className="pn__nota pn__nota--bloco" data-testid="conta-do-salao">
              Cada ocupação é um pedido de mesa, do &quot;abrir&quot; até fechar (o pedido fecha quando está Pago e Entregue). Contam as mesas abertas no período, mesmo as
              que ainda não fecharam; o pedido cancelado não conta. O tempo médio usa só as mesas já fechadas. A comparação vai até a mesma hora. Giro: as ocupações que
              começaram naquela hora ÷ {numero(p.mesas)} mesas ÷ os dias do período.
              {f.periodo === "7dias" || f.periodo === "mes" || f.periodo === "personalizado"
                ? " Em 7 dias e no Mês, o giro divide por todos os dias do período, inclusive os dias com a loja fechada."
                : ""}
            </p>
            <NumerosDoPainel rotulo="Salão">
              <NumeroDoPainel
                id="salao-ocupacoes"
                rotulo="Ocupações"
                icone="mesa"
                valor={numero(p.ocupacoes.atual)}
                apoio={`${comparacao}: ${vezes(p.ocupacoes.anterior)}.${p.emAndamento ? ` ${numero(p.emAndamento)} ainda sem fechar, ${p.emAndamento === 1 ? "aberta" : "abertas"} neste período.` : ""}`}
                aoAbrir={() => setAberto({ alvo: "ocupacoes", titulo: "Mesas ocupadas", esperadoDe: (q) => ({ medida: "eventos", atual: q.ocupacoes?.atual ?? null, anterior: q.ocupacoes?.anterior ?? null }) })}
              />
              <NumeroDoPainel
                id="salao-tempo-medio"
                rotulo="Tempo médio da mesa"
                icone="relogio"
                valor={tempoMedio(p.mediaS.atual, p.fechadas?.atual)}
                apoio={`${comparacao}: ${tempoMedio(p.mediaS.anterior, p.fechadas?.anterior)}.`}
                aoAbrir={() => setAberto({ alvo: "ocupacoes", titulo: "Tempo médio da mesa (mesas fechadas)", fechadas: true, esperadoDe: (q) => ({ medida: "mediaS", atual: q.mediaS?.atual ?? null, anterior: q.mediaS?.anterior ?? null }) })}
              />
            </NumerosDoPainel>
          </BlocoDoPainel>
          {p.ocupacoes.atual === 0 ? (
            <p className="hor-vazio">Nenhuma mesa aberta neste período.</p>
          ) : (
            <div className="pn__meio">
              <BlocoDoPainel id="salao-horas" titulo="Giro por horário">
                <BarrasDoPainel
                  rotulo="Ocupações por hora de abertura"
                  cor="neutra"
                  linhas={p.porHora.map((h) => ({
                    chave: String(h.hora),
                    nome: textoDaHora(h.hora),
                    valor: h.ocupacoes,
                    texto: vezes(h.ocupacoes),
                    apoio: `Giro ${h.giro}.`,
                    aoAbrir: () =>
                      setAberto({
                        alvo: "ocupacoes",
                        titulo: `Mesas ocupadas: ${textoDaHora(h.hora)}`,
                        hora: h.hora,
                        esperadoDe: (q) => ({ medida: "eventos", atual: q.porHora?.find((x) => x.hora === h.hora)?.ocupacoes ?? null, anterior: null }),
                      }),
                  }))}
                />
              </BlocoDoPainel>
              <BlocoDoPainel id="salao-mesas" titulo="Mesas mais usadas">
                <BarrasDoPainel
                  rotulo="Ocupações por mesa"
                  cor="neutra"
                  linhas={p.porMesa.map((m) => ({
                    chave: m.mesa,
                    nome: m.nome,
                    valor: m.ocupacoes,
                    texto: vezes(m.ocupacoes),
                    apoio: m.mediaS === null ? "Ainda sem fechar." : `Tempo médio ${textoDeSegundos(m.mediaS)}.`,
                    aoAbrir: () =>
                      setAberto({
                        alvo: "ocupacoes",
                        titulo: `Mesas ocupadas: ${m.nome}`,
                        mesa: m.mesa,
                        esperadoDe: (q) => ({ medida: "eventos", atual: q.porMesa?.find((x) => x.mesa === m.mesa)?.ocupacoes ?? null, anterior: null }),
                      }),
                  }))}
                />
              </BlocoDoPainel>
            </div>
          )}
        </>
      )}

      {aberto && (
        <GavetaDaOrigem filtro={f} numero={aberto} esperado={aberto.esperadoDe(p)} instante={p.agora} comparacao={p.comparacao} fuso={p.fuso} dinheiro={false} aoFechar={() => setAberto(null)} />
      )}
    </div>
  );
}
