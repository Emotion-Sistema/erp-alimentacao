"use client";

/**
 * Painéis (E33, decisão 0081): modelo Painel (decisão 0042, parte 10). Só monta o que o servidor mandou (`paineisDeVendas`);
 * a troca de período e de canal é um link (o servidor confere a permissão de novo e recalcula). Todo número abre a lista que
 * o forma, numa gaveta (`GavetaDaOrigem`), com a mesma permissão do número.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  DATA_MINIMA_DO_RELATORIO,
  DIAS_MAXIMOS_DO_RELATORIO,
  NOME_DO_PERIODO_DO_RELATORIO,
  diaLongo,
  textoDecimos,
  textoDoIntervalo,
  variacaoEmDecimos,
} from "@erp/dominio/relatorio-vendas";
import { NOME_DO_CANAL_DOS_PAINEIS, enderecoDosPaineis, textoDaHora, type AlvoDaOrigem, type PaineisDeVendas } from "@erp/dominio/paineis";
import type { NumeroComparado } from "@erp/dominio/painel";
import { Campo } from "../../Campo";
import { JanelaModal } from "../../pecas/JanelaModal";
import { BarrasDoPainel, BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel, TopoDaGaveta, type Variacao } from "../../painel/Painel";
import { GavetaDaOrigem, type NumeroAberto, type NumeroEsperado } from "./GavetaDaOrigem";
import { BlocosDaEquipe } from "./BlocosDaEquipe";
import { AbasDosPaineis } from "./TelaDosTempos";

type Metrica = "vendas" | "pedidos" | "ticket";
const NOME_DA_METRICA: Record<Metrica, string> = { vendas: "Vendas", pedidos: "Pedidos", ticket: "Tíquete médio" };

const numero = (n: number) => n.toLocaleString("pt-BR");

function variacao(n: NumeroComparado): Variacao {
  const d = variacaoEmDecimos(n);
  if (d === null) return { texto: n.atual === 0 ? "sem movimento, como o período anterior" : "sem venda no período anterior", bom: null };
  return { texto: textoDecimos(d, true), bom: d >= 0 };
}

/**
 * O número do painel (deste cálculo) que a lista aberta tem de somar: a gaveta compara e, se diferir, atualiza o painel. Depois
 * de atualizar, o número sai do painel novo (a hora ou o produto que sumiu do painel fica sem conferência).
 */
function esperadoDoNumero(p: PaineisDeVendas, a: Pick<NumeroAberto, "alvo" | "hora" | "produtoId">): NumeroEsperado {
  const de = (medida: NumeroEsperado["medida"], n: { atual: number | null; anterior: number } | null | undefined): NumeroEsperado => ({ medida, atual: n?.atual ?? null, anterior: n?.anterior ?? null });
  switch (a.alvo) {
    case "vendas":
      return de("centavos", p.vendasCentavos);
    case "pedidos":
      return de("pedidos", p.pedidos);
    case "ticket":
      return de("ticket", p.ticketCentavos);
    case "hora": {
      const h = p.porHora.find((x) => x.hora === a.hora);
      return de(p.porHoraEm, h ? { atual: h.atual ?? 0, anterior: h.anterior } : { atual: 0, anterior: 0 });
    }
    case "produto": {
      const m = p.maisVendidos?.find((x) => x.produtoId === a.produtoId);
      return de("quantidade", m ? { atual: m.quantidade, anterior: m.anterior } : null);
    }
    default:
      return { medida: "centavos", atual: null, anterior: null };
  }
}

export function TelaDosPaineis({ p, erro }: { p: PaineisDeVendas; erro?: string }) {
  const router = useRouter();
  const [aberto, setAberto] = useState<NumeroAberto | null>(null);
  const [personalizado, setPersonalizado] = useState(false);
  const [de, setDe] = useState(p.de);
  const [ate, setAte] = useState(p.ate);
  const [erroDoPeriodo, setErroDoPeriodo] = useState("");

  const f = p.filtro;
  const intervalo = textoDoIntervalo(p.de, p.ate);
  const emReais = p.porHoraEm === "centavos";
  const valorDaHora = (v: number) => (emReais ? reais(v) : `${numero(v)} ${v === 1 ? "pedido" : "pedidos"}`);
  const metricas = (["vendas", "pedidos", "ticket"] as const).filter((m) => (m === "vendas" ? p.vendasCentavos : m === "pedidos" ? p.pedidos : p.ticketCentavos) !== null);
  const numeroDe = (m: Metrica) => (m === "vendas" ? p.vendasCentavos : m === "pedidos" ? p.pedidos : p.ticketCentavos)!;
  const valorDe = (m: Metrica, v: number) => (m === "pedidos" ? numero(v) : reais(v));

  const abrir = (alvo: AlvoDaOrigem, titulo: string, extra: { hora?: number; produtoId?: number } = {}) =>
    setAberto({ alvo, titulo, ...extra, esperadoDe: (q) => esperadoDoNumero(q, { alvo, ...extra }) });

  const verPersonalizado = () => {
    if (!de || !ate) return setErroDoPeriodo("Escolha a data inicial e a final.");
    if (de < DATA_MINIMA_DO_RELATORIO) return setErroDoPeriodo(`A data inicial não pode ser antes de ${diaLongo(DATA_MINIMA_DO_RELATORIO)}.`);
    if (de > ate) return setErroDoPeriodo("A data inicial vem antes da final.");
    if (ate > p.hoje) return setErroDoPeriodo("A data final não pode passar de hoje.");
    setErroDoPeriodo("");
    setPersonalizado(false);
    router.push(enderecoDosPaineis({ ...f, periodo: "personalizado", de, ate }));
  };

  // Trocar o período mantém os outros filtros (canal, atendente, categoria).
  const doFiltro = { ...(f.canal ? { canal: f.canal } : {}), ...(f.atendenteId ? { atendenteId: f.atendenteId } : {}), ...(f.categoriaId ? { categoriaId: f.categoriaId } : {}) };
  const tituloDaHora = emReais ? "Vendas por hora do dia" : "Pedidos por hora do dia";

  return (
    <div className="hor-tela pn" data-testid="paineis" data-periodo={f.periodo} data-canal={f.canal ?? ""}>
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Painéis</h1>
          <span className="pn__intervalo" data-testid="intervalo">
            {intervalo}
          </span>
          {(f.canal || p.vista.soSalao || f.atendenteId || f.categoriaId) && (
            <span className="pn__selos">
              {f.canal && <SeloDeSituacao situacao="info">{NOME_DO_CANAL_DOS_PAINEIS[f.canal]}</SeloDeSituacao>}
              {f.atendenteId && <SeloDeSituacao situacao="info">{p.nomesDoFiltro.atendente ?? "Atendente"}</SeloDeSituacao>}
              {f.categoriaId && <SeloDeSituacao situacao="info">{p.nomesDoFiltro.categoria ?? "Categoria"}</SeloDeSituacao>}
              {p.vista.soSalao && <SeloDeSituacao situacao="info">Só o salão</SeloDeSituacao>}
            </span>
          )}
          <p className="hor-tela__intro">Os números da loja no período, comparados com o período anterior. Toque em qualquer número para ver a lista que o forma.</p>
        </div>
        <div className="pn__botoes">
          {/* Com a janela do período aberta, o botão forte é o dela (um só laranja por tela). */}
          <Botao variante={personalizado || aberto ? "secundario" : "primario"} onClick={() => window.print()}>
            Imprimir
          </Botao>
        </div>
      </div>

      <AbasDosPaineis atual="vendas" filtro={f} />
      <div className="pn__filtros">
        <PeriodosDoPainel
          atual={f.periodo}
          opcoes={p.vista.periodos.map((x) =>
            x === "personalizado"
              ? { id: x, texto: NOME_DO_PERIODO_DO_RELATORIO[x], icone: "calendario" as const, aoEscolher: () => setPersonalizado(true) }
              : { id: x, texto: NOME_DO_PERIODO_DO_RELATORIO[x], href: enderecoDosPaineis({ periodo: x, ...doFiltro }) },
          )}
        />
      </div>
      <div className="pn__filtros">
        <PeriodosDoPainel
          rotulo="Canal"
          atual={f.canal ?? "todos"}
          opcoes={[
            { id: "todos", texto: p.vista.soSalao ? "Todo o salão" : "Todos os canais", href: enderecoDosPaineis({ ...f, canal: undefined }) },
            ...p.vista.canais.map((c) => ({ id: c, texto: NOME_DO_CANAL_DOS_PAINEIS[c], href: enderecoDosPaineis({ ...f, canal: c }) })),
          ]}
        />
      </div>
      {p.opcoes.categorias.length > 0 && (
        <div className="pn__filtros">
          <PeriodosDoPainel
            rotulo="Categoria"
            atual={f.categoriaId ? String(f.categoriaId) : "todas"}
            opcoes={[
              { id: "todas", texto: "Todas as categorias", href: enderecoDosPaineis({ ...f, categoriaId: undefined }) },
              ...p.opcoes.categorias.map((c) => ({ id: String(c.id), texto: c.nome, href: enderecoDosPaineis({ ...f, categoriaId: c.id }) })),
            ]}
          />
        </div>
      )}
      {p.opcoes.atendentes && p.opcoes.atendentes.length > 0 && (
        <div className="pn__filtros">
          <PeriodosDoPainel
            rotulo="Atendente"
            atual={f.atendenteId ? String(f.atendenteId) : "todos"}
            opcoes={[
              { id: "todos", texto: "Toda a equipe", href: enderecoDosPaineis({ ...f, atendenteId: undefined }) },
              ...p.opcoes.atendentes.map((a) => ({ id: String(a.id), texto: a.nome, href: enderecoDosPaineis({ ...f, atendenteId: a.id }) })),
            ]}
          />
        </div>
      )}
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}

      <NumerosDoPainel rotulo="Números do período">
        {metricas.map((m) => (
          <NumeroDoPainel
            key={m}
            id={m}
            rotulo={NOME_DA_METRICA[m]}
            icone={m === "vendas" ? "dinheiro" : m === "pedidos" ? "recibo" : "moeda"}
            valor={valorDe(m, numeroDe(m).atual)}
            variacao={variacao(numeroDe(m))}
            comparacao={`vs. ${p.comparacao}`}
            aoAbrir={() => abrir(m, NOME_DA_METRICA[m])}
          />
        ))}
      </NumerosDoPainel>
      <p className="pn__nota">
        {p.vista.dinheiro
          ? "Vendas: o valor dos itens enviados para a produção, já sem os cancelados, antes de descontos e sem a taxa de serviço."
          : "Pedidos do salão que tiveram itens enviados para a produção (pedido cancelado não conta). Seu cargo vê as quantidades, sem os valores em dinheiro."}
      </p>

      <div className={p.maisVendidos ? "pn__meio" : "pn__meio pn__meio--um"}>
        <BlocoDoPainel id="por-hora" titulo={tituloDaHora}>
          {p.porHora.length === 0 ? (
            <p className="hor-vazio">Sem vendas neste período.</p>
          ) : (
            <BarrasDoPainel
              rotulo={`${tituloDaHora}, somado nos dias do período`}
              linhas={p.porHora.map((h) => ({
                chave: String(h.hora),
                nome: textoDaHora(h.hora),
                valor: h.atual ?? 0,
                texto: h.atual === null ? "ainda não chegou" : valorDaHora(h.atual),
                apoio: `${p.comparacao.charAt(0).toUpperCase()}${p.comparacao.slice(1)}: ${valorDaHora(h.anterior)}.`,
                aoAbrir: () => abrir("hora", `Às ${textoDaHora(h.hora)}`, { hora: h.hora }),
              }))}
            />
          )}
        </BlocoDoPainel>
        {p.maisVendidos && (
          <BlocoDoPainel id="mais-vendidos" titulo="Mais vendidos">
            {p.maisVendidos.length === 0 ? (
              <p className="hor-vazio">Nenhum produto vendido neste período.</p>
            ) : (
              <BarrasDoPainel
                rotulo="Mais vendidos, em unidades"
                linhas={p.maisVendidos.map((m) => ({
                  chave: String(m.produtoId),
                  nome: m.nome,
                  valor: m.quantidade,
                  texto: `${numero(m.quantidade)} un`,
                  apoio: `${m.valorCentavos !== null ? `Vendas: ${reais(m.valorCentavos)}. ` : ""}${p.comparacao.charAt(0).toUpperCase()}${p.comparacao.slice(1)}: ${numero(m.anterior)} un.`,
                  aoAbrir: () => abrir("produto", m.nome, { produtoId: m.produtoId }),
                }))}
              />
            )}
          </BlocoDoPainel>
        )}
      </div>

      <BlocosDaEquipe p={p} abrir={setAberto} />

      {aberto && (
        <GavetaDaOrigem
          filtro={f}
          numero={aberto}
          esperado={aberto.esperadoDe(p)}
          instante={p.agora}
          comparacao={p.comparacao}
          fuso={p.fuso}
          dinheiro={p.vista.dinheiro}
          aoFechar={() => setAberto(null)}
        />
      )}

      {personalizado && (
        <JanelaModal
          titulo="Período personalizado"
          tituloVisivel={<TopoDaGaveta olho="Painéis" titulo="Período personalizado" />}
          sujo={false}
          aoMexer={() => undefined}
          aoFechar={() => setPersonalizado(false)}
          className="lp-gaveta pn-gaveta"
          data-testid="janela-personalizado"
          rodape={<Botao onClick={verPersonalizado}>Ver o período</Botao>}
        >
          <div className="pn-detalhe">
            <p>Escolha o primeiro e o último dia (até {DIAS_MAXIMOS_DO_RELATORIO} dias). A comparação é com os mesmos tantos dias logo antes.</p>
            <Campo rotulo="Data inicial" explicacao="O primeiro dia do período." exemplo="01/11/2026" type="date" value={de} max={p.hoje} onChange={(e) => setDe(e.target.value)} />
            <Campo rotulo="Data final" explicacao="O último dia do período (no máximo hoje)." exemplo="30/11/2026" type="date" value={ate} max={p.hoje} onChange={(e) => setAte(e.target.value)} />
            {erroDoPeriodo && <Aviso tipo="perigo">{erroDoPeriodo}</Aviso>}
          </div>
        </JanelaModal>
      )}
    </div>
  );
}
