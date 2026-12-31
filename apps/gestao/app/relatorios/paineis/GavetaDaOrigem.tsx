"use client";

/**
 * A gaveta "de onde vem este número" dos Painéis (E33, decisão 0081): a lista que forma o número, lida da rota
 * `/api/paineis/origem` com o mesmo filtro do painel e o MESMO instante em que o painel foi calculado (`instante`, o `agora`
 * do painel): com a loja vendendo, a lista continua sendo a do número que está na tela. O servidor confere a permissão do
 * número e manda só o que o cargo vê: quem vê os pedidos recebe os pedidos (cada um abre no Histórico); quem vê só o
 * dinheiro (o financeiro), a soma por dia.
 *
 * A tela não afirma que a soma bate sem conferir: compara a soma que chegou com o número do painel. Se o servidor recusar o
 * instante (outro dia: "desatualizado") ou a soma diferir, atualiza o painel (`router.refresh`), avisa, volta à página 1 e lê
 * a lista de novo com o instante novo. No máximo `ATUALIZACOES_POR_ABERTURA` vezes por abertura da gaveta (cada atualização
 * traz um instante novo; com a loja vendendo sem parar, isso não pode virar um laço): depois para e pede para fechar e abrir.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { ticketMedio } from "@erp/dominio/painel";
import { diaLongo, textoDoIntervalo } from "@erp/dominio/relatorio-vendas";
import { enderecoDaOrigem, textoDeDecimos, textoDeQ4, textoDeSegundos, type AreaDoEstoqueDoPainel, type AlvoDaOrigem, type FiltroDosPaineis, type ListaDeOrigem, type PaineisDeVendas, type SerieDaOrigem, type SituacaoDoPrazo } from "@erp/dominio/paineis";
import { chamar } from "../../chamar";
import { JanelaModal } from "../../pecas/JanelaModal";
import { LinhaDoDetalhe, PeriodosDoPainel, TopoDaGaveta } from "../../painel/Painel";

/** O número do painel que a lista tem de somar, em cada período, e em que medida. Nulo: o painel não tem esse número. */
/** `mediaS`: a média em segundos da lista (Tempos: a soma dos segundos ÷ quantos). */
export type NumeroEsperado = {
  /** `segundos` e `decimos`: a venda perdida (o tempo sem venda e a estimativa em décimos de unidade). */
  /** `q4`: o estoque (quantidades em décimos de milésimo, como o estoque guarda). */
  medida: "centavos" | "pedidos" | "quantidade" | "ticket" | "eventos" | "mediaS" | "segundos" | "decimos" | "q4";
  atual: number | null;
  anterior: number | null;
  /**
   * Tempos (B1 da revisão do PR 742): o atraso médio do painel (só das atrasadas), conferido junto com o número. Só nas listas
   * que trazem todas as atrasadas do número (todas as rodadas ou entregas, ou só as atrasadas).
   */
  atrasoMedioS?: { atual: number | null; anterior: number | null };
};

/**
 * O número aberto: o alvo da origem, o recorte (hora, produto, dia, motivo, pessoa), o filtro a mais da linha da tabela (canal
 * ou atendente) e onde o número está no painel (`esperadoDe`, lido do painel atual a cada desenho: depois de atualizar, vale o novo).
 */
export type NumeroAberto<P = PaineisDeVendas> = {
  alvo: AlvoDaOrigem;
  titulo: string;
  hora?: number;
  produtoId?: number;
  diaDaSemana?: number;
  motivo?: string;
  pessoaId?: number;
  situacao?: SituacaoDoPrazo;
  estacaoId?: number;
  turnoId?: number;
  /** Venda perdida: os períodos que começaram neste dia. */
  dia?: string;
  /** Estoque: a área, o item e (nos itens) só os que acabam logo. */
  area?: AreaDoEstoqueDoPainel;
  itemId?: number;
  acabando?: boolean;
  /** Salão: o código da mesa; `fechadas`: só as já fechadas (o tempo médio). */
  mesa?: string;
  fechadas?: boolean;
  filtroExtra?: Partial<FiltroDosPaineis>;
  /** O painel de onde o número veio (Vendas ou Tempos). */
  esperadoDe(p: P): NumeroEsperado;
};

export const AVISO_DO_PAINEL_ATUALIZADO = "O painel foi atualizado.";
export const AVISO_DOS_NUMEROS_MUDARAM = "Os números mudaram enquanto você olhava. Feche e abra de novo.";
/** Quantas vezes a gaveta atualiza o painel numa abertura, no máximo. */
export const ATUALIZACOES_POR_ABERTURA = 2;

const numero = (n: number) => n.toLocaleString("pt-BR");

/** O que a lista soma, em palavras: "R$ 139,20 em 5 pedidos". */
function textoDaSoma(o: ListaDeOrigem): string {
  const partes: string[] = [];
  if (o.soma.centavos !== null) partes.push(reais(o.soma.centavos));
  if (o.alvo === "produto" && o.soma.quantidade !== null) partes.push(`${numero(o.soma.quantidade)} ${o.soma.quantidade === 1 ? "unidade" : "unidades"}`);
  if (o.forma === "cancelamentos") {
    const ev = o.soma.eventos ?? 0;
    return [...partes, `${numero(o.soma.quantidade ?? 0)} ${o.soma.quantidade === 1 ? "unidade" : "unidades"}`].join(" em ") + `, ${numero(ev)} ${ev === 1 ? "cancelamento" : "cancelamentos"}`;
  }
  if (o.forma === "descontos") return `${numero(o.soma.eventos ?? 0)} ${o.soma.eventos === 1 ? "desconto" : "descontos"}`;
  if (o.forma === "rodadas" || o.forma === "entregas") {
    const ev = o.soma.eventos ?? 0;
    const atrasadas = o.soma.atrasadas ?? 0;
    const nome = o.forma === "rodadas" ? (ev === 1 ? "rodada" : "rodadas") : ev === 1 ? "entrega" : "entregas";
    // O atraso médio é sempre só das atrasadas (B1 da revisão do PR 742): com outras na lista, o texto diz de quantas.
    if (atrasadas === 0) return `${numero(ev)} ${nome}, nenhuma atrasada`;
    const media = textoDeSegundos(atrasoMedioDaLista(o) ?? 0);
    return atrasadas === ev
      ? `${numero(ev)} ${nome}, atraso médio ${media}`
      : `${numero(ev)} ${nome}, atraso médio ${media} (só ${atrasadas === 1 ? "da 1 atrasada" : `das ${numero(atrasadas)} atrasadas`})`;
  }
  if (o.forma === "ocupacoes") {
    // O tempo médio é só das já fechadas (B1 da revisão do PR 767): com abertas na lista, o texto diz de quantas.
    const ev = o.soma.eventos ?? 0;
    const fechadas = o.soma.fechadas ?? 0;
    const nome = `${numero(ev)} ${ev === 1 ? "ocupação" : "ocupações"}`;
    if (fechadas === 0) return `${nome}, nenhuma fechada ainda`;
    const media = textoDeSegundos(Math.round((o.soma.segundos ?? 0) / fechadas));
    return fechadas === ev ? `${nome}, tempo médio ${media}` : `${nome}, tempo médio ${media} (só ${fechadas === 1 ? "da 1 fechada" : `das ${numero(fechadas)} fechadas`})`;
  }
  if (o.forma === "estoqueItens") return `${numero(o.soma.eventos ?? 0)} ${o.soma.eventos === 1 ? "item" : "itens"}`;
  if (o.forma === "estoqueMovimentos" && o.emContagem) return "Em contagem";
  if (o.forma === "estoqueMovimentos") {
    const ev = o.soma.eventos ?? 0;
    const mov = `${numero(ev)} ${ev === 1 ? "movimento" : "movimentos"}`;
    return o.alvo === "estoqueSobra"
      ? `Produzido ${textoDeQ4(o.soma.q4 ?? 0)}, sobra ${textoDeQ4(o.soma.sobraQ4 ?? 0)} (${mov})`
      : `Consumo ${textoDeQ4(o.soma.q4 ?? 0)} (${mov})`;
  }
  if (o.forma === "semVenda") {
    const ev = o.soma.eventos ?? 0;
    const d = o.soma.decimos ?? 0;
    const estimativa = [o.soma.decimos !== null && o.soma.decimos !== undefined ? `${textoDeDecimos(d)} ${d === 10 ? "unidade" : "unidades"}` : null, o.soma.centavos !== null ? reais(o.soma.centavos) : null]
      .filter(Boolean)
      .join(", ");
    return `${numero(ev)} ${ev === 1 ? "vez" : "vezes"}, ${textoDeSegundos(o.soma.segundos ?? 0)} sem venda${estimativa ? `; estimativa ${estimativa}` : ""}`;
  }
  if (o.forma === "preparos") {
    const ev = o.soma.eventos ?? 0;
    return `${numero(ev)} ${ev === 1 ? "medida" : "medidas"}, média ${textoDeSegundos(ev ? Math.round((o.soma.segundos ?? 0) / ev) : 0)}`;
  }
  if (o.soma.pedidos !== null) partes.push(`${numero(o.soma.pedidos)} ${o.soma.pedidos === 1 ? "pedido" : "pedidos"}`);
  return partes.join(" em ");
}

/** O atraso médio da lista de rodadas ou entregas: a soma dos atrasos ÷ as atrasadas (zero sem atrasada), como o painel. */
export function atrasoMedioDaLista(o: ListaDeOrigem): number | null {
  if (o.soma.atrasadas === undefined || o.soma.atrasadas === null) return null;
  return o.soma.atrasadas > 0 ? Math.round((o.soma.segundos ?? 0) / o.soma.atrasadas) : 0;
}

/** A soma da lista na medida do número do painel. */
export function somaNaMedida(o: ListaDeOrigem, medida: NumeroEsperado["medida"]): number | null {
  if (medida === "centavos") return o.soma.centavos;
  if (medida === "pedidos") return o.soma.pedidos;
  if (medida === "quantidade") return o.soma.quantidade;
  if (medida === "eventos") return o.soma.eventos;
  if (medida === "segundos") return o.soma.segundos ?? null;
  if (medida === "decimos") return o.soma.decimos ?? null;
  if (medida === "q4") return o.soma.q4 ?? null;
  if (medida === "mediaS") {
    if (o.forma === "rodadas" || o.forma === "entregas") return atrasoMedioDaLista(o);
    if (o.forma === "ocupacoes") return o.soma.fechadas ? Math.round((o.soma.segundos ?? 0) / o.soma.fechadas) : 0;
    return o.soma.eventos === null ? null : o.soma.eventos > 0 ? Math.round((o.soma.segundos ?? 0) / o.soma.eventos) : 0;
  }
  return o.soma.centavos !== null && o.soma.pedidos !== null ? ticketMedio(o.soma.centavos, o.soma.pedidos) : null;
}

type Estado = { erro: string; o: ListaDeOrigem | null; chave: string };

export function GavetaDaOrigem({
  filtro,
  numero: aberto,
  esperado,
  instante,
  comparacao,
  fuso,
  dinheiro,
  aoFechar,
}: {
  filtro: FiltroDosPaineis;
  numero: NumeroAberto<never>;
  esperado: NumeroEsperado;
  /** O `agora` do painel. */
  instante: string;
  comparacao: string;
  fuso: string;
  dinheiro: boolean;
  aoFechar: () => void;
}) {
  const router = useRouter();
  const [serie, setSerie] = useState<SerieDaOrigem>("atual");
  const [pagina, setPagina] = useState(1);
  const [avisoAtualizado, setAvisoAtualizado] = useState(false);
  const [parado, setParado] = useState(false);
  const atualizadoPara = useRef<string | null>(null);
  const atualizacoes = useRef(0);
  const endereco = enderecoDaOrigem(
    { ...filtro, ...aberto.filtroExtra },
    {
      alvo: aberto.alvo,
      serie,
      hora: aberto.hora,
      produtoId: aberto.produtoId,
      diaDaSemana: aberto.diaDaSemana,
      motivo: aberto.motivo,
      pessoaId: aberto.pessoaId,
      situacao: aberto.situacao,
      estacaoId: aberto.estacaoId,
      turnoId: aberto.turnoId,
      dia: aberto.dia,
      area: aberto.area,
      itemId: aberto.itemId,
      acabando: aberto.acabando,
      mesa: aberto.mesa,
      fechadas: aberto.fechadas,
      pagina,
      instante,
    },
  );
  const [estado, setEstado] = useState<Estado>({ erro: "", o: null, chave: "" });

  // Atualiza o painel uma vez por instante (o painel novo traz outro instante, e a lista é lida de novo com ele, da página 1),
  // no máximo ATUALIZACOES_POR_ABERTURA vezes; depois para.
  const atualizar = useRef(() => undefined as void);
  atualizar.current = () => {
    if (atualizadoPara.current === instante) return;
    if (atualizacoes.current >= ATUALIZACOES_POR_ABERTURA) return setParado(true);
    atualizacoes.current += 1;
    atualizadoPara.current = instante;
    setAvisoAtualizado(true);
    setPagina(1);
    router.refresh();
  };

  useEffect(() => {
    if (parado) return;
    let vale = true;
    void chamar<ListaDeOrigem>(endereco).then((r) => {
      if (!vale) return;
      if (r.status === 409 && (r.dados as { erro?: string } | null)?.erro === "desatualizado") return atualizar.current();
      setEstado(r.ok && r.dados ? { erro: "", o: r.dados, chave: endereco } : { erro: r.mensagem, o: null, chave: endereco });
    });
    return () => {
      // Troca de período ou de página: a resposta que chegar atrasada é descartada.
      vale = false;
    };
  }, [endereco, parado]);

  // Só vale a resposta do endereço de agora: enquanto a nova não chega, "carregando" (nunca a lista velha).
  const atual = estado.chave === endereco ? estado : null;
  const o = atual?.o ?? null;
  const esperadoDaSerie = esperado[serie];
  const somaDaLista = o ? somaNaMedida(o, esperado.medida) : null;
  // A média do atraso também é conferida (B1 da revisão do PR 742): a lista de todas as rodadas tem de dar o mesmo atraso médio.
  const mediaEsperada = esperado.atrasoMedioS ? esperado.atrasoMedioS[serie] : null;
  const mediaDaLista = o && esperado.atrasoMedioS ? atrasoMedioDaLista(o) : null;
  const mediaBate = mediaEsperada === null || mediaDaLista === null || mediaDaLista === mediaEsperada;
  const bate = !o || ((esperadoDaSerie === null || somaDaLista === null || somaDaLista === esperadoDaSerie) && mediaBate);
  // Só afirma que a lista soma o número quando conferiu (L3 da revisão do PR 730): sem o número do painel para comparar (a
  // comparação de uma linha de tabela, por exemplo), não diz nada sobre a soma.
  const conferido = !!o && esperadoDaSerie !== null && somaDaLista !== null && somaDaLista === esperadoDaSerie && mediaBate;
  useEffect(() => {
    if (!bate) atualizar.current();
  }, [bate, instante]);

  const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: fuso, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const trocarSerie = (s: SerieDaOrigem) => {
    setSerie(s);
    setPagina(1);
  };

  return (
    <JanelaModal
      titulo={`De onde vem: ${aberto.titulo}`}
      tituloVisivel={<TopoDaGaveta olho="Painéis: de onde vem este número" titulo={aberto.titulo} />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="origem"
    >
      <div className="pn-detalhe pn-origem">
        <PeriodosDoPainel
          rotulo="Qual período"
          atual={serie}
          opcoes={[
            { id: "atual", texto: "Este período", aoEscolher: () => trocarSerie("atual") },
            { id: "anterior", texto: `Comparação (${comparacao})`, aoEscolher: () => trocarSerie("anterior") },
          ]}
        />
        {parado ? (
          <Aviso tipo="atencao" data-testid="origem-parou">
            {AVISO_DOS_NUMEROS_MUDARAM}
          </Aviso>
        ) : (
          avisoAtualizado && (
            <Aviso tipo="info" data-testid="origem-atualizado">
              {AVISO_DO_PAINEL_ATUALIZADO}
            </Aviso>
          )
        )}
        {atual?.erro && <Aviso tipo="perigo">{atual.erro}</Aviso>}
        {!o && !atual?.erro && !parado && (
          <p className="hor-vazio" data-testid="origem-carregando">
            Carregando a lista…
          </p>
        )}
        {o && (
          <>
            <div>
              <p className="pn-detalhe__valor" data-testid="origem-soma">
                {textoDaSoma(o)}
              </p>
              <p data-testid="origem-intervalo">
                {textoDoIntervalo(o.de, o.ate)}
                {o.ateAs ? `, até ${o.ateAs}` : ""}
              </p>
            </div>
            <p data-testid="origem-confere">
              {!bate
                ? parado
                  ? "A soma desta lista é diferente do número do painel."
                  : "A soma desta lista é diferente do número do painel: o painel está sendo atualizado."
                : `${
                    o.forma === "dias"
                      ? "A soma por dia (seu cargo vê o valor sem a lista dos pedidos)."
                      : o.forma === "estoqueItens" || o.forma === "estoqueMovimentos"
                        ? "As quantidades na unidade do estoque do item (g, ml ou un.)."
                        : o.forma === "semVenda"
                        ? "Cada linha é um período sem venda do produto, com os canais juntos (sem venda na loja e no delivery na mesma hora conta uma vez), cortado no período e na hora do painel."
                        : "Toque num pedido para ver a linha do tempo dele."
                  }${
                    conferido ? " A lista inteira soma o número do painel." : ""
                  }`}
            </p>
            {o.alvo === "ticket" && o.soma.centavos !== null && o.soma.pedidos ? (
              <div className="pn-detalhe__parte">
                <h3>Como é calculado</h3>
                <LinhaDoDetalhe nome="Vendas ÷ pedidos" valor={`${reais(o.soma.centavos)} ÷ ${numero(o.soma.pedidos)}`} />
              </div>
            ) : null}
            {o.emContagem ? (
              <p className="hor-vazio" data-testid="origem-em-contagem">
                O item está em contagem: os movimentos voltam quando a contagem fechar.
              </p>
            ) : o.linhas.length === 0 ? (
              <p className="hor-vazio">Nada neste período.</p>
            ) : (
              <div className="pn-tabela__rolagem">
                <table className="pn-tabela pn-tabela--cartoes" data-testid="origem-lista">
                  <thead>
                    {o.forma === "pedidos" ? (
                      <tr>
                        <th scope="col">Pedido</th>
                        <th scope="col">Quando</th>
                        <th scope="col">Canal</th>
                        <th scope="col">Unidades</th>
                        {dinheiro && <th scope="col">Valor</th>}
                      </tr>
                    ) : o.forma === "cancelamentos" ? (
                      <tr>
                        <th scope="col">Pedido</th>
                        <th scope="col">Quando</th>
                        <th scope="col">Motivo</th>
                        <th scope="col">Unidades</th>
                        {dinheiro && <th scope="col">Valor</th>}
                      </tr>
                    ) : o.forma === "descontos" ? (
                      <tr>
                        <th scope="col">Pedido</th>
                        <th scope="col">Quando</th>
                        <th scope="col">Tipo</th>
                        <th scope="col">Motivo</th>
                      </tr>
                    ) : o.forma === "rodadas" ? (
                      <tr>
                        <th scope="col">Pedido</th>
                        <th scope="col">Enviada</th>
                        <th scope="col">Prometido</th>
                        <th scope="col">Pronta</th>
                        <th scope="col">Atraso</th>
                      </tr>
                    ) : o.forma === "entregas" ? (
                      <tr>
                        <th scope="col">Pedido</th>
                        <th scope="col">Prometido</th>
                        <th scope="col">Entregue</th>
                        <th scope="col">Atraso</th>
                        <th scope="col">Na cozinha</th>
                        <th scope="col">Na rua</th>
                      </tr>
                    ) : o.forma === "ocupacoes" ? (
                      <tr>
                        <th scope="col">Pedido</th>
                        <th scope="col">Mesa</th>
                        <th scope="col">Aberta</th>
                        <th scope="col">Fechada</th>
                        <th scope="col">Tempo</th>
                      </tr>
                    ) : o.forma === "estoqueItens" ? (
                      <tr>
                        <th scope="col">Item</th>
                        <th scope="col">Área</th>
                        <th scope="col">Consumo</th>
                        <th scope="col">Estoque médio</th>
                        <th scope="col">Giro</th>
                        {/* O período anterior não tem "agora" (L3 da revisão do PR 761). */}
                        {o.serie === "atual" && <th scope="col">Livre agora</th>}
                        {o.serie === "atual" && <th scope="col">Dias de estoque</th>}
                      </tr>
                    ) : o.forma === "estoqueMovimentos" ? (
                      <tr>
                        <th scope="col">Quando</th>
                        <th scope="col">O quê</th>
                        <th scope="col">Quantidade</th>
                      </tr>
                    ) : o.forma === "semVenda" ? (
                      <tr>
                        <th scope="col">Produto</th>
                        <th scope="col">Canal</th>
                        <th scope="col">Motivo</th>
                        <th scope="col">De</th>
                        <th scope="col">Até</th>
                        <th scope="col">Tempo</th>
                        <th scope="col">Estimativa</th>
                      </tr>
                    ) : o.forma === "preparos" ? (
                      <tr>
                        <th scope="col">Pedido</th>
                        <th scope="col">Produto</th>
                        <th scope="col">Estação</th>
                        <th scope="col">Pronto</th>
                        <th scope="col">Tempo</th>
                      </tr>
                    ) : (
                      <tr>
                        <th scope="col">Dia</th>
                        <th scope="col">Valor</th>
                      </tr>
                    )}
                  </thead>
                  <tbody>
                    {o.linhas.map((l, k) =>
                      l.tipo === "pedido" ? (
                        <tr key={l.pedidoId} data-pedido={l.pedidoId}>
                          <th scope="row">
                            <Link className="pn-origem__pedido" href={`/historico?pedido=${l.pedidoId}`}>
                              Pedido {l.pedidoId}
                            </Link>
                          </th>
                          <td data-rotulo="Quando">{quando(l.quando)}</td>
                          <td data-rotulo="Canal">{l.nomeDoCanal}</td>
                          <td data-rotulo="Unidades">{numero(l.quantidade)}</td>
                          {dinheiro && <td data-rotulo="Valor">{l.valorCentavos === null ? "" : reais(l.valorCentavos)}</td>}
                        </tr>
                      ) : l.tipo === "cancelamento" ? (
                        <tr key={`c${k}-${l.pedidoId}`} data-pedido={l.pedidoId}>
                          <th scope="row">
                            <Link className="pn-origem__pedido" href={`/historico?pedido=${l.pedidoId}`}>
                              Pedido {l.pedidoId}
                            </Link>
                          </th>
                          <td data-rotulo="Quando">{quando(l.quando)}</td>
                          <td data-rotulo="Motivo">
                            {l.motivo}
                            {l.texto ? `: ${l.texto}` : ""}
                            {l.pessoa ? ` (por ${l.pessoa})` : ""}
                          </td>
                          <td data-rotulo="Unidades">{numero(l.quantidade)}</td>
                          {dinheiro && <td data-rotulo="Valor">{l.valorCentavos === null ? "" : reais(l.valorCentavos)}</td>}
                        </tr>
                      ) : l.tipo === "desconto" ? (
                        <tr key={`d${k}-${l.pedidoId}`} data-pedido={l.pedidoId}>
                          <th scope="row">
                            <Link className="pn-origem__pedido" href={`/historico?pedido=${l.pedidoId}`}>
                              Pedido {l.pedidoId}
                            </Link>
                          </th>
                          <td data-rotulo="Quando">{quando(l.quando)}</td>
                          <td data-rotulo="Tipo">{l.tipoDoDesconto}</td>
                          <td data-rotulo="Motivo">
                            {l.motivo}
                            {l.pessoa ? ` (autorizou ${l.pessoa})` : ""}
                          </td>
                        </tr>
                      ) : l.tipo === "rodada" ? (
                        <tr key={`r${k}-${l.pedidoId}`} data-pedido={l.pedidoId}>
                          <th scope="row">
                            <Link className="pn-origem__pedido" href={`/historico?pedido=${l.pedidoId}`}>
                              Pedido {l.pedidoId}
                            </Link>
                          </th>
                          <td data-rotulo="Enviada">{quando(l.enviadaEm)}</td>
                          <td data-rotulo="Prometido">{quando(l.prometidoPara)}</td>
                          <td data-rotulo="Pronta">{l.prontaEm ? quando(l.prontaEm) : "ainda na produção"}</td>
                          <td data-rotulo="Atraso">{l.atrasoS === null ? "" : l.atrasoS > 0 ? textoDeSegundos(l.atrasoS) : "no prazo"}</td>
                        </tr>
                      ) : l.tipo === "entrega" ? (
                        <tr key={`e${k}-${l.pedidoId}`} data-pedido={l.pedidoId}>
                          <th scope="row">
                            <Link className="pn-origem__pedido" href={`/historico?pedido=${l.pedidoId}`}>
                              Pedido {l.pedidoId}
                            </Link>
                          </th>
                          <td data-rotulo="Prometido">{quando(l.prometidoPara)}</td>
                          <td data-rotulo="Entregue">{quando(l.entregueEm)}</td>
                          <td data-rotulo="Atraso">{l.atrasoS > 0 ? textoDeSegundos(l.atrasoS) : "no prazo"}</td>
                          <td data-rotulo="Na cozinha">{l.cozinhaS > 0 ? textoDeSegundos(l.cozinhaS) : "no prazo"}</td>
                          <td data-rotulo="Na rua">{l.ruaS > 0 ? textoDeSegundos(l.ruaS) : "no tempo do bairro"}</td>
                        </tr>
                      ) : l.tipo === "ocupacao" ? (
                        <tr key={`o${k}-${l.pedidoId}`} data-pedido={l.pedidoId}>
                          <th scope="row">
                            <Link className="pn-origem__pedido" href={`/historico?pedido=${l.pedidoId}`}>
                              Pedido {l.pedidoId}
                            </Link>
                          </th>
                          <td data-rotulo="Mesa">{l.mesa}</td>
                          <td data-rotulo="Aberta">{quando(l.abertaEm)}</td>
                          <td data-rotulo="Fechada">{l.fechadaEm === null ? (o.serie === "anterior" ? "aberta até essa hora" : "ainda aberta") : quando(l.fechadaEm)}</td>
                          <td data-rotulo="Tempo">{l.segundos === null ? "" : textoDeSegundos(l.segundos)}</td>
                        </tr>
                      ) : l.tipo === "item_do_estoque" ? (
                        <tr key={`i${k}-${l.itemId}-${l.area}`} data-item={l.itemId}>
                          <th scope="row">{l.nome}</th>
                          <td data-rotulo="Área">{l.nomeDaArea}</td>
                          <td data-rotulo="Consumo">
                            {textoDeQ4(l.consumoQ4)} {l.unidade}
                          </td>
                          <td data-rotulo="Estoque médio">{l.emContagem ? "em contagem" : l.medioQ4 === null ? "" : `${textoDeQ4(l.medioQ4)} ${l.unidade}`}</td>
                          <td data-rotulo="Giro">{l.emContagem ? "em contagem" : (l.giro ?? "sem estoque médio")}</td>
                          {o.serie === "atual" && <td data-rotulo="Livre agora">{l.emContagem ? "em contagem" : l.hojeQ4 === null ? "" : `${textoDeQ4(l.hojeQ4)} ${l.unidade}`}</td>}
                          {o.serie === "atual" && <td data-rotulo="Dias de estoque">{l.emContagem ? "em contagem" : (l.dias ?? "")}</td>}
                        </tr>
                      ) : l.tipo === "movimento_do_estoque" ? (
                        <tr key={`m${k}-${l.movimentoId}`} data-movimento={l.movimentoId}>
                          <th scope="row">{quando(l.quando)}</th>
                          <td data-rotulo="O quê">{l.oQue}</td>
                          <td data-rotulo="Quantidade">{textoDeQ4(l.q4)}</td>
                        </tr>
                      ) : l.tipo === "sem_venda" ? (
                        <tr key={`s${k}-${l.produtoId}`} data-produto={l.produtoId}>
                          <th scope="row">{l.produto}</th>
                          <td data-rotulo="Canal">{l.nomeDoCanal}</td>
                          <td data-rotulo="Motivo">{l.motivo}</td>
                          <td data-rotulo="De">{quando(l.inicio)}</td>
                          <td data-rotulo="Até">{l.fim ? quando(l.fim) : "ainda sem venda"}</td>
                          <td data-rotulo="Tempo">{textoDeSegundos(l.segundos)}</td>
                          <td data-rotulo="Estimativa">
                            {l.semBase
                              ? "sem base"
                              : [l.decimos !== null ? `${textoDeDecimos(l.decimos)} un.` : null, l.centavos !== null ? reais(l.centavos) : null].filter(Boolean).join(", ")}
                          </td>
                        </tr>
                      ) : l.tipo === "preparo" ? (
                        <tr key={`p${k}-${l.pedidoId}`} data-pedido={l.pedidoId}>
                          <th scope="row">
                            <Link className="pn-origem__pedido" href={`/historico?pedido=${l.pedidoId}`}>
                              Pedido {l.pedidoId}
                            </Link>
                          </th>
                          <td data-rotulo="Produto">{l.produto}</td>
                          <td data-rotulo="Estação">{l.estacao}</td>
                          <td data-rotulo="Pronto">{quando(l.prontoEm)}</td>
                          <td data-rotulo="Tempo">{textoDeSegundos(l.segundos)}</td>
                        </tr>
                      ) : (
                        <tr key={l.dia} data-dia={l.dia}>
                          <th scope="row">{diaLongo(l.dia)}</th>
                          <td data-rotulo="Valor">{reais(l.valorCentavos)}</td>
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
                <Botao variante="secundario" disabled={o.pagina <= 1} onClick={() => setPagina(o.pagina - 1)}>
                  Anterior
                </Botao>{" "}
                <Botao variante="secundario" disabled={o.pagina >= o.paginas} onClick={() => setPagina(o.pagina + 1)}>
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
