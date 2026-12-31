"use client";

/**
 * Faturamento (E21 parte 1; RC-15; decisão 0044), no modelo Painel (decisão 0042): tudo vem SOZINHO dos fechamentos de
 * caixa conferidos e, sem caixa, do que a loja online e o totem receberam pelo provedor (o dia do online e o dia do totem;
 * E30 PR 10, a T6a): nada é digitado aqui. Números do período (faturamento, recebido nos caixas, online e no totem, conta dos
 * funcionários, contas pagas e diferença), por forma de pagamento e bandeira, por canal, por dia, por fechamento e por dia
 * sem caixa. Todo número abre a origem na gaveta: os pagamentos, com o pedido e o fechamento (ou o canal) de cada um (RC-15:
 * "todo número abre a origem").
 * Os fechamentos do período que ainda esperam a conferência do gerente aparecem à parte, com o caminho para conferir.
 * O servidor confere faturamento.ver em cada leitura.
 */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { NOME_DA_FORMA, reais } from "@erp/dominio/caixa";
import {
  NOME_DO_CANAL_DO_LANCAMENTO,
  NOME_DO_CANAL_SEM_CAIXA,
  NOME_DO_TIPO_DE_LINHA,
  type CanalSemCaixa,
  type DiaSemCaixaEsperando,
  type Faturamento as DadosDoFaturamento,
  type FormaDoFaturamento,
  type OrigemDoFaturamento,
} from "@erp/dominio/financeiro";
import { diaCurto, diaLongo } from "@erp/dominio/relatorio-vendas";
import { DIAS_PARA_LANCAR, textoDoPeso, type DiaDaSorveteria, type ResultadoDaSorveteria } from "@erp/dominio/sorveteria";
import { chamar } from "../../chamar";
import { BotaoExemplos, Campo } from "../../Campo";
import { diaEHoraNaLoja, hojeNaLoja } from "../../formatar";
import { JanelaModal } from "../../pecas/JanelaModal";
import { EstadoDaLista } from "../../lista-padrao";
import { BarrasDoPainel, BlocoDoPainel, LinhaDoDetalhe, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel, TopoDaGaveta } from "../../painel/Painel";

type Grupo = "faturamento" | "conta" | "fatura" | "quitacoes" | "diferenca" | "recebido" | "caixas" | "online" | "totem";
/** O que a gaveta abre: um número (grupo) e, se for o caso, só um dia, uma forma, um canal, um fechamento ou um dia sem caixa. */
type Detalhe = { titulo: string; grupo: Grupo; dia?: string; forma?: string; bandeira?: string; canal?: string; sessaoId?: number; semCaixa?: CanalSemCaixa; valor: number };
/** Os números que só aparecem quando há valor no período. */
const SO_COM_VALOR: readonly Grupo[] = ["fatura", "online", "totem"];
/** "1 dia do totem" / "2 dias da loja online e do totem". */
const diasEsperando = (xs: readonly DiaSemCaixaEsperando[]) => {
  const canais = [...new Set(xs.map((x) => x.canal))].map((c) => (c === "totem" ? "do totem" : "da loja online")).join(" e ");
  return `${xs.length === 1 ? "1 dia" : `${xs.length} dias`} ${canais}`;
};

const somarDias = (dia: string, n: number) => {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const inicioDoMes = (dia: string) => `${dia.slice(0, 7)}-01`;
const fimDoMesAnterior = (dia: string) => somarDias(inicioDoMes(dia), -1);
const intervalo = (de: string, ate: string) => (de === ate ? diaLongo(de) : de.slice(0, 4) === ate.slice(0, 4) ? `${diaCurto(de)} a ${diaLongo(ate)}` : `${diaLongo(de)} a ${diaLongo(ate)}`);
const nomeDaForma = (f: Pick<FormaDoFaturamento, "forma" | "bandeira">) => `${NOME_DA_FORMA[f.forma]}${f.bandeira ? ` ${f.bandeira}` : ""}`;

type Periodo = "mes" | "passado" | "7dias" | "outro";

const NUMEROS: { id: Grupo; rotulo: string; icone: "recibo" | "dinheiro" | "pessoas" | "moeda" | "cofre" | "cracha"; explicacao: string; valor: (d: DadosDoFaturamento) => number }[] = [
  {
    id: "faturamento",
    rotulo: "Faturamento",
    icone: "recibo",
    explicacao:
      "Tudo o que foi vendido e recebido nos caixas, na loja online e no totem, menos os estornos e as devoluções, em todas as formas de pagamento (inclusive a conta do funcionário).",
    valor: (d) => d.totais.faturamentoCentavos,
  },
  {
    // Revisão do PR 780 (L4): o total do que entrou, com os caixas, a loja online e o totem.
    id: "recebido",
    rotulo: "Recebido no total",
    icone: "dinheiro",
    explicacao: "Tudo o que entrou de fato no período: o recebido nos caixas, o recebido na loja online e o recebido no totem.",
    valor: (d) => d.totais.recebidoCentavos,
  },
  {
    id: "caixas",
    rotulo: "Recebido nos caixas",
    icone: "dinheiro",
    explicacao:
      "O que entrou de fato nos caixas: o que eles venderam sem a conta do funcionário (e sem a fatura das empresas), mais o que os funcionários pagaram da conta e a diferença do dinheiro contado.",
    valor: (d) => d.totais.nosCaixasCentavos,
  },
  {
    // Sem caixa (E30 PR 10): só aparece quando a loja online recebeu algo no período.
    id: "online",
    rotulo: "Recebido na loja online",
    icone: "moeda",
    explicacao: "O que a loja online recebeu pelo provedor (Pix e cartão), sem passar por nenhum caixa, menos as devoluções confirmadas. A parte do convênio vai na fatura das empresas.",
    valor: (d) => d.totais.onlineCentavos,
  },
  {
    id: "totem",
    rotulo: "Recebido no totem",
    icone: "moeda",
    explicacao: "O que o totem recebeu pelo provedor (Pix e cartão na maquininha), sem passar por nenhum caixa, menos as devoluções confirmadas. Não entra no fechamento do operador.",
    valor: (d) => d.totais.totemCentavos,
  },
  {
    id: "conta",
    rotulo: "Na conta dos funcionários",
    icone: "pessoas",
    explicacao: "Compras de funcionários para pagar depois. Entram no faturamento, mas o dinheiro ainda não veio: ficam em Contas a receber.",
    valor: (d) => d.totais.naContaCentavos,
  },
  {
    // Convênio de almoço (decisão 0047): só aparece quando há venda na fatura das empresas no período.
    id: "fatura",
    rotulo: "Na fatura das empresas",
    icone: "cracha",
    explicacao: "Vendas do convênio pagas pela empresa no fim do mês. Entram no faturamento, mas o dinheiro vem quando a empresa paga a fatura (Faturas das empresas).",
    valor: (d) => d.totais.naFaturaCentavos,
  },
  {
    id: "quitacoes",
    rotulo: "Contas pagas",
    icone: "moeda",
    explicacao: "O que os funcionários pagaram da conta deles no caixa.",
    valor: (d) => d.totais.quitacoesCentavos,
  },
  {
    id: "diferenca",
    rotulo: "Diferença dos caixas",
    icone: "cofre",
    explicacao: "Sobra (positivo) ou falta (negativo) do dinheiro contado no fechamento, comparado com o esperado.",
    valor: (d) => d.totais.diferencaCentavos,
  },
];

export function Faturamento({ podeVerPedidos }: { podeVerPedidos: boolean }) {
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [de, setDe] = useState(() => inicioDoMes(hojeNaLoja()));
  const [ate, setAte] = useState(hojeNaLoja);
  const [dados, setDados] = useState<DadosDoFaturamento | null>(null);
  const [erro, setErro] = useState("");
  const [detalhe, setDetalhe] = useState<Detalhe | null>(null);
  const [outro, setOutro] = useState(false);
  const [diaDaSorveteria, setDiaDaSorveteria] = useState<DiaDaSorveteria | null>(null);

  const carregar = useCallback(async (d: string, a: string, vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<DadosDoFaturamento>(`/api/financeiro/faturamento?de=${encodeURIComponent(d)}&ate=${encodeURIComponent(a)}`);
    if (!vivo()) return;
    if (r.ok && r.dados) setDados(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    setDados(null);
    void carregar(de, ate, () => vivo);
    return () => {
      vivo = false;
    };
  }, [de, ate, carregar]);

  const escolher = (p: Periodo, d: string, a: string) => {
    setPeriodo(p);
    setDe(d);
    setAte(a);
  };
  const vazio = dados && dados.fechamentos.length === 0 && dados.diasSemCaixa.length === 0;
  const paraConferir = dados?.esperando.filter((x) => x.situacao === "para_conferir") ?? [];
  const lancando = dados?.esperando.filter((x) => x.situacao === "lancando") ?? [];
  const semCaixaHoje = dados?.semCaixaEsperando.filter((x) => x.situacao === "dia_aberto") ?? [];
  const semCaixaEntrando = dados?.semCaixaEsperando.filter((x) => x.situacao === "lancando") ?? [];

  return (
    <div className="hor-tela pn fat" data-testid="faturamento">
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Faturamento</h1>
          <span className="pn__intervalo" data-testid="intervalo">
            {intervalo(de, ate)}
          </span>
          <p className="hor-tela__intro">
            Vem sozinho dos fechamentos de caixa conferidos e do que a loja online e o totem receberam: nada é digitado aqui. Toque num número para ver de onde
            ele vem. A sorveteria 60 Sabores aparece à parte, copiada do sistema da franquia.
          </p>
        </div>
      </div>
      <div className="pn__filtros">
        <PeriodosDoPainel
          atual={periodo}
          opcoes={[
            { id: "mes", texto: "Este mês", aoEscolher: () => escolher("mes", inicioDoMes(hojeNaLoja()), hojeNaLoja()) },
            { id: "passado", texto: "Mês passado", aoEscolher: () => escolher("passado", inicioDoMes(fimDoMesAnterior(hojeNaLoja())), fimDoMesAnterior(hojeNaLoja())) },
            { id: "7dias", texto: "7 dias", aoEscolher: () => escolher("7dias", somarDias(hojeNaLoja(), -6), hojeNaLoja()) },
            { id: "outro", texto: "Outro período", icone: "calendario", aoEscolher: () => setOutro(true) },
          ]}
        />
      </div>

      {(!dados || erro) && (
        <EstadoDaLista carregando={!dados && !erro} erro={erro} vazio={null} textoCarregando="Carregando o faturamento..." aoTentarDeNovo={() => void carregar(de, ate)}>
          {null}
        </EstadoDaLista>
      )}

      {dados && (paraConferir.length > 0 || lancando.length > 0 || dados.caixasAbertos > 0 || dados.semCaixaEsperando.length > 0) && (
        <div className="fat-avisos" data-testid="esperando">
          {paraConferir.length > 0 && (
            <Aviso tipo="atencao">
              <span>
                {paraConferir.length === 1 ? "1 fechamento deste período espera" : `${paraConferir.length} fechamentos deste período esperam`} a conferência do gerente e
                ainda não {paraConferir.length === 1 ? "entrou" : "entraram"} no faturamento ({paraConferir.map((x) => `${x.terminal}, ${x.operador}, ${diaEHoraNaLoja(x.fechadaEm)}`).join("; ")}).{" "}
                <Link href="/fechamentos-do-caixa">Ver em Fechamentos do caixa</Link>
              </span>
            </Aviso>
          )}
          {lancando.length > 0 && (
            <Aviso tipo="info">
              {lancando.length === 1 ? "1 fechamento acabou de ser conferido e entra" : `${lancando.length} fechamentos acabaram de ser conferidos e entram`} em instantes.
            </Aviso>
          )}
          {dados.caixasAbertos > 0 && (
            <Aviso tipo="info">
              {dados.caixasAbertos === 1 ? "1 caixa está aberto" : `${dados.caixasAbertos} caixas estão abertos`} agora: o movimento entra depois do fechamento conferido.
            </Aviso>
          )}
          {semCaixaHoje.length > 0 && (
            <Aviso tipo="info">
              <span data-testid="sem-caixa-hoje">
                O que {[...new Set(semCaixaHoje.map((x) => (x.canal === "totem" ? "o totem" : "a loja online")))].join(" e ")}{" "}
                {new Set(semCaixaHoje.map((x) => x.canal)).size > 1 ? "receberam" : "recebeu"} hoje entra no faturamento sozinho, depois que o dia termina.
              </span>
            </Aviso>
          )}
          {semCaixaEntrando.length > 0 && (
            <Aviso tipo="info">
              <span data-testid="sem-caixa-entrando">
                {diasEsperando(semCaixaEntrando)} {semCaixaEntrando.length === 1 ? "está entrando" : "estão entrando"} no faturamento. O sistema lança sozinho, uma vez só: não
                lance nada à mão.
              </span>
            </Aviso>
          )}
        </div>
      )}

      {dados && (
        <NumerosDoPainel rotulo="Números do período">
          {NUMEROS.filter((x) => !SO_COM_VALOR.includes(x.id) || x.valor(dados) !== 0).map((x) => (
            <NumeroDoPainel
              key={x.id}
              id={x.id}
              rotulo={x.rotulo}
              icone={x.icone}
              valor={reais(x.valor(dados))}
              aoAbrir={vazio ? undefined : () => setDetalhe({ titulo: x.rotulo, grupo: x.id, valor: x.valor(dados) })}
            />
          ))}
        </NumerosDoPainel>
      )}

      {dados && (
        <p className="pn__nota fat-nota" data-testid="nota-recebido">
          &ldquo;Recebido nos caixas&rdquo; agora conta só os caixas. O que a loja online e o totem receberam aparece à parte, e o &ldquo;Recebido no total&rdquo; soma
          os três.
        </p>
      )}

      {vazio && (
        <p className="hor-vazio" data-testid="vazio">
          Nada entrou no faturamento neste período. Ele aparece aqui sozinho quando um caixa fecha e o fechamento fica conferido, e quando termina um dia com vendas
          na loja online ou no totem.
        </p>
      )}

      {dados && !vazio && (
        <>
          <div className="pn__meio">
            <BlocoDoPainel id="por-forma" titulo="Por forma de pagamento" testid="por-forma">
              <ul className="fat-lista">
                {dados.porForma.map((f) => (
                  <li key={`${f.forma}|${f.bandeira ?? ""}`}>
                    <button
                      type="button"
                      className="fat-linha"
                      onClick={() => setDetalhe({ titulo: nomeDaForma(f), grupo: "faturamento", forma: f.forma, bandeira: f.bandeira ?? "", valor: f.centavos })}
                    >
                      <span className="fat-linha__nome">{nomeDaForma(f)}</span>
                      <span className="fat-linha__apoio">{f.quantidade === 1 ? "1 pagamento" : `${f.quantidade} pagamentos`}</span>
                      <strong className="fat-linha__valor">{reais(f.centavos)}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            </BlocoDoPainel>
            <BlocoDoPainel id="por-canal" titulo="Por canal" testid="por-canal">
              <BarrasDoPainel
                rotulo="Faturamento por canal"
                linhas={dados.porCanal.map((c) => ({ chave: c.canal, nome: NOME_DO_CANAL_DO_LANCAMENTO[c.canal], valor: Math.max(0, c.centavos), texto: reais(c.centavos) }))}
              />
              <ul className="fat-lista fat-lista--discreta">
                {dados.porCanal.map((c) => (
                  <li key={c.canal}>
                    <button type="button" className="fat-linha" onClick={() => setDetalhe({ titulo: NOME_DO_CANAL_DO_LANCAMENTO[c.canal], grupo: "faturamento", canal: c.canal, valor: c.centavos })}>
                      <span className="fat-linha__nome">Ver {NOME_DO_CANAL_DO_LANCAMENTO[c.canal]}</span>
                      <span className="fat-linha__apoio">{c.quantidade === 1 ? "1 pagamento" : `${c.quantidade} pagamentos`}</span>
                      <strong className="fat-linha__valor">{reais(c.centavos)}</strong>
                    </button>
                  </li>
                ))}
              </ul>
            </BlocoDoPainel>
          </div>

          <BlocoDoPainel id="por-dia" titulo="Por dia">
            <div className="pn-tabela__rolagem">
              <table className="pn-tabela pn-tabela--cartoes" data-testid="por-dia">
                <thead>
                  <tr>
                    <th scope="col">Dia</th>
                    <th scope="col">Faturamento</th>
                    <th scope="col">Contas pagas</th>
                    <th scope="col">Diferença</th>
                    <th scope="col">Recebido</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.porDia.map((d) => (
                    <tr key={d.dia}>
                      <th scope="row">
                        <button type="button" className="fat-abrir" onClick={() => setDetalhe({ titulo: `Dia ${diaLongo(d.dia)}`, grupo: "recebido", dia: d.dia, valor: d.recebidoCentavos })}>
                          {diaLongo(d.dia)}
                        </button>
                      </th>
                      <td data-rotulo="Faturamento">{reais(d.faturamentoCentavos)}</td>
                      <td data-rotulo="Contas pagas">{reais(d.quitacoesCentavos)}</td>
                      <td data-rotulo="Diferença">{reais(d.diferencaCentavos)}</td>
                      <td data-rotulo="Recebido">{reais(d.recebidoCentavos)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Total</th>
                    <td data-rotulo="Faturamento">{reais(dados.totais.faturamentoCentavos)}</td>
                    <td data-rotulo="Contas pagas">{reais(dados.totais.quitacoesCentavos)}</td>
                    <td data-rotulo="Diferença">{reais(dados.totais.diferencaCentavos)}</td>
                    <td data-rotulo="Recebido">{reais(dados.totais.recebidoCentavos)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </BlocoDoPainel>

          <BlocoDoPainel id="fechamentos" titulo="Fechamentos que entraram">
            <div className="pn-tabela__rolagem">
              <table className="pn-tabela pn-tabela--cartoes" data-testid="fechamentos">
                <thead>
                  <tr>
                    <th scope="col">Fechamento</th>
                    <th scope="col">Conferido</th>
                    <th scope="col">Faturamento</th>
                    <th scope="col">Diferença</th>
                    <th scope="col">Recebido</th>
                  </tr>
                </thead>
                <tbody>
                  {dados.fechamentos.map((f) => (
                    <tr key={f.sessaoId}>
                      <th scope="row">
                        <button
                          type="button"
                          className="fat-abrir"
                          onClick={() => setDetalhe({ titulo: `${f.terminal}, ${f.operador}`, grupo: "recebido", sessaoId: f.sessaoId, valor: f.totalCentavos })}
                        >
                          {f.terminal}, {f.operador}
                        </button>
                        <span className="fat-apoio">Fechou {diaEHoraNaLoja(f.fechadaEm)}</span>
                      </th>
                      <td data-rotulo="Conferido">
                        <SeloDeSituacao situacao="ok">{f.conferidoPeloGerente ? "Pelo gerente" : "Pelo sistema"}</SeloDeSituacao>
                        {f.compensacoes > 0 && <span className="fat-apoio">{f.compensacoes === 1 ? "1 correção" : `${f.compensacoes} correções`}</span>}
                      </td>
                      <td data-rotulo="Faturamento">{reais(f.faturamentoCentavos)}</td>
                      <td data-rotulo="Diferença">{reais(f.diferencaCentavos)}</td>
                      <td data-rotulo="Recebido">{reais(f.totalCentavos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </BlocoDoPainel>

          {dados.diasSemCaixa.length > 0 && (
            <BlocoDoPainel id="sem-caixa" titulo="Loja online e totem (sem caixa)">
              <p className="fat-apoio fat-sem-caixa__intro">
                O que a loja online e o totem receberam pelo provedor, por dia, sem passar por nenhum caixa (o totem não entra no fechamento do operador). Cada dia entra
                sozinho depois que termina; o que chega depois entra como correção.
              </p>
              <div className="pn-tabela__rolagem">
                <table className="pn-tabela pn-tabela--cartoes" data-testid="dias-sem-caixa">
                  <thead>
                    <tr>
                      <th scope="col">Dia</th>
                      <th scope="col">Pagamentos</th>
                      <th scope="col">Faturamento</th>
                      <th scope="col">Devoluções</th>
                      <th scope="col">Recebido</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dados.diasSemCaixa.map((x) => (
                      <tr key={`${x.dia}|${x.canal}`}>
                        <th scope="row">
                          <button
                            type="button"
                            className="fat-abrir"
                            onClick={() =>
                              setDetalhe({ titulo: `${NOME_DO_CANAL_SEM_CAIXA[x.canal]}, ${diaLongo(x.dia)}`, grupo: "faturamento", dia: x.dia, semCaixa: x.canal, valor: x.faturamentoCentavos })
                            }
                          >
                            {NOME_DO_CANAL_SEM_CAIXA[x.canal]}, {diaLongo(x.dia)}
                          </button>
                          {x.naFaturaCentavos !== 0 && <span className="fat-apoio">Na fatura das empresas: {reais(x.naFaturaCentavos)}</span>}
                        </th>
                        <td data-rotulo="Pagamentos">
                          {x.pagamentos}
                          {x.devolucoes > 0 && <span className="fat-apoio">{x.devolucoes === 1 ? "1 devolução" : `${x.devolucoes} devoluções`}</span>}
                          {x.compensacoes > 0 && <span className="fat-apoio">{x.compensacoes === 1 ? "1 correção" : `${x.compensacoes} correções`}</span>}
                        </td>
                        <td data-rotulo="Faturamento">{reais(x.faturamentoCentavos)}</td>
                        <td data-rotulo="Devoluções">{reais(x.devolucoesCentavos)}</td>
                        <td data-rotulo="Recebido">{reais(x.recebidoCentavos)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </BlocoDoPainel>
          )}
        </>
      )}

      {dados && <BlocoDaSorveteria s={dados.sorveteria} aoAbrir={setDiaDaSorveteria} />}

      {dados && (
        <p className="pn__nota fat-nota" data-testid="ver-relatorio-de-vendas">
          Os itens mais vendidos e as vendas por hora estão no <Link href="/relatorios/vendas">Relatório de vendas</Link>.
        </p>
      )}

      {diaDaSorveteria && <GavetaDaSorveteria d={diaDaSorveteria} aoFechar={() => setDiaDaSorveteria(null)} />}
      {detalhe && <GavetaDaOrigem de={de} ate={ate} detalhe={detalhe} podeVerPedidos={podeVerPedidos} aoFechar={() => setDetalhe(null)} />}
      {outro && (
        <GavetaDoPeriodo
          de={de}
          ate={ate}
          aoFechar={() => setOutro(false)}
          aoEscolher={(d, a) => {
            setOutro(false);
            escolher("outro", d, a);
          }}
        />
      )}
    </div>
  );
}

/** A origem de um número: os pagamentos (e estornos, contas pagas, diferenças) com o pedido e o fechamento. */
function GavetaDaOrigem({ de, ate, detalhe, podeVerPedidos, aoFechar }: { de: string; ate: string; detalhe: Detalhe; podeVerPedidos: boolean; aoFechar: () => void }) {
  const [o, setO] = useState<OrigemDoFaturamento | null>(null);
  const [erro, setErro] = useState("");
  const ler = useCallback(async () => {
    setErro("");
    const q = new URLSearchParams({ de, ate, grupo: detalhe.grupo });
    if (detalhe.dia) q.set("dia", detalhe.dia);
    if (detalhe.forma) q.set("forma", detalhe.forma);
    if (detalhe.bandeira !== undefined) q.set("bandeira", detalhe.bandeira);
    if (detalhe.canal) q.set("canal", detalhe.canal);
    if (detalhe.sessaoId) q.set("sessao", String(detalhe.sessaoId));
    if (detalhe.semCaixa) q.set("semCaixa", detalhe.semCaixa);
    const r = await chamar<OrigemDoFaturamento>(`/api/financeiro/faturamento/origem?${q.toString()}`);
    if (r.ok && r.dados) setO(r.dados);
    else setErro(r.mensagem);
  }, [de, ate, detalhe]);
  useEffect(() => {
    void ler();
  }, [ler]);
  const explicacao = NUMEROS.find((n) => n.id === detalhe.grupo && !detalhe.dia && !detalhe.forma && !detalhe.canal && !detalhe.sessaoId && !detalhe.semCaixa)?.explicacao;

  return (
    <JanelaModal
      titulo={detalhe.titulo}
      tituloVisivel={<TopoDaGaveta olho={`Faturamento, ${intervalo(de, ate)}`} titulo={detalhe.titulo} />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="origem"
    >
      <div className="pn-detalhe">
        <p className="pn-detalhe__valor" data-testid="valor-da-origem">
          {reais(detalhe.valor)}
        </p>
        {explicacao && <p>{explicacao}</p>}
        {detalhe.sessaoId && (
          <p>
            <Link href={`/fechamentos-do-caixa?sessao=${detalhe.sessaoId}`}>Abrir o relatório deste fechamento</Link>
          </p>
        )}
        {!o && !erro && <p className="hor-vazio">Carregando a origem...</p>}
        {erro && (
          <div className="lp-estado">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={() => void ler()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {o && (
          <div className="pn-detalhe__parte">
            <h3>De onde vem</h3>
            {o.itens.length === 0 && <p className="hor-vazio">Nada neste número.</p>}
            <ul className="fat-origem" data-testid="itens-da-origem">
              {o.itens.map((i, k) => (
                <li key={k}>
                  <LinhaDoDetalhe
                    nome={
                      <span className="fat-origem__nome">
                        <span>
                          {NOME_DO_TIPO_DE_LINHA[i.tipo]}
                          {i.pedidoId !== null && (
                            <>
                              {", "}
                              {podeVerPedidos ? <Link href={`/historico?pedido=${i.pedidoId}`}>pedido {i.pedidoId}</Link> : `pedido ${i.pedidoId}`}
                            </>
                          )}
                          {i.funcionario ? `, ${i.funcionario}` : ""}
                        </span>
                        <span className="fat-apoio">
                          {diaEHoraNaLoja(i.em)}. {NOME_DA_FORMA[i.forma]}
                          {i.bandeira ? ` ${i.bandeira}` : ""}
                          {i.canal ? `. ${NOME_DO_CANAL_DO_LANCAMENTO[i.canal]}` : ""}.{" "}
                          {i.sessaoId !== null ? <Link href={`/fechamentos-do-caixa?sessao=${i.sessaoId}`}>{i.terminal}</Link> : `${i.terminal} (sem caixa)`}
                        </span>
                      </span>
                    }
                    valor={reais(i.valorCentavos)}
                  />
                </li>
              ))}
            </ul>
            {o.cortado && <p className="fat-apoio">Mostrando os {o.itens.length} primeiros. O total é de todos.</p>}
            <LinhaDoDetalhe nome="Total" valor={reais(o.totalCentavos)} forte />
          </div>
        )}
      </div>
    </JanelaModal>
  );
}

/**
 * A sorveteria 60 Sabores como linha própria (RC-11, RC-15; decisão 0046): não entra nos números da casa acima. Cada dia
 * diz a origem e a data ("origem: sistema da franquia (lançado à mão por Ana em 08/12)") e abre as versões na gaveta.
 */
function BlocoDaSorveteria({ s, aoAbrir }: { s: ResultadoDaSorveteria; aoAbrir: (d: DiaDaSorveteria) => void }) {
  return (
    <BlocoDoPainel id="sorveteria" titulo="Sorveteria 60 Sabores (linha própria)" testid="sorveteria">
      <p className="fat-apoio fat-sorveteria__intro">
        O fechamento do dia copiado do sistema da franquia. Fica fora do faturamento e do recebido nos caixas acima (que são da casa).
      </p>
      {s.faltam.length > 0 && (
        <Aviso tipo="atencao">
          <span data-testid="sorveteria-faltam">
            Falta lançar o fechamento da sorveteria de {s.faltam.length === 1 ? "1 dia" : `${s.faltam.length} dias`} deste período, entre os últimos{" "}
            {DIAS_PARA_LANCAR} dias (os que ainda dá para lançar): {s.faltam.slice(0, 7).map(diaCurto).join(", ")}
            {s.faltam.length > 7 ? "..." : ""}. <Link href="/estoque/sorvete/dia">Lançar</Link>
          </span>
        </Aviso>
      )}
      {s.dias.length === 0 ? (
        <p className="hor-vazio" data-testid="sorveteria-vazio">
          Nenhum fechamento da sorveteria lançado neste período. O supervisor ou a gerência lançam em <Link href="/estoque/sorvete/dia">Fechamento da sorveteria</Link>.
        </p>
      ) : (
        <>
          <dl className="fat-sorveteria__numeros" data-testid="sorveteria-numeros">
            <div>
              <dt>Vendido</dt>
              <dd data-testid="sorveteria-total">{reais(s.totalCentavos)}</dd>
            </div>
            <div>
              <dt>Atendimentos</dt>
              <dd>{s.atendimentos}</dd>
            </div>
            <div>
              <dt>Tíquete médio</dt>
              <dd>{reais(s.ticketMedioCentavos)}</dd>
            </div>
            {s.pesoGramas !== null && (
              <div>
                <dt>Peso</dt>
                <dd>{textoDoPeso(s.pesoGramas)}</dd>
              </div>
            )}
          </dl>
          <ul className="fat-lista fat-lista--discreta" data-testid="sorveteria-por-forma">
            {s.porForma.map((f) => (
              <li key={f.forma} className="fat-linha fat-linha--fixa">
                <span className="fat-linha__nome">{NOME_DA_FORMA[f.forma]}</span>
                <strong className="fat-linha__valor">{reais(f.centavos)}</strong>
              </li>
            ))}
          </ul>
          <div className="pn-tabela__rolagem">
            <table className="pn-tabela pn-tabela--cartoes" data-testid="sorveteria-por-dia">
              <thead>
                <tr>
                  <th scope="col">Dia</th>
                  <th scope="col">Vendido</th>
                  <th scope="col">Atendimentos</th>
                  <th scope="col">Origem</th>
                </tr>
              </thead>
              <tbody>
                {s.dias.map((d) => (
                  <tr key={d.dia}>
                    <th scope="row">
                      <button type="button" className="fat-abrir" onClick={() => aoAbrir(d)}>
                        {diaLongo(d.dia)}
                      </button>
                    </th>
                    <td data-rotulo="Vendido">{reais(d.totalCentavos)}</td>
                    <td data-rotulo="Atendimentos">{d.atendimentos}</td>
                    <td data-rotulo="Origem">
                      <span className="fat-apoio">{d.origem}</span>
                      {d.correcoes > 0 && <span className="fat-apoio">{d.correcoes === 1 ? "1 correção" : `${d.correcoes} correções`}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </BlocoDoPainel>
  );
}

/** As versões de um dia da sorveteria (a origem do número): quem lançou, quando, de onde e, na correção, o motivo. */
function GavetaDaSorveteria({ d, aoFechar }: { d: DiaDaSorveteria; aoFechar: () => void }) {
  return (
    <JanelaModal
      titulo={`Sorveteria, ${diaLongo(d.dia)}`}
      tituloVisivel={<TopoDaGaveta olho="Sorveteria 60 Sabores" titulo={diaLongo(d.dia)} />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="origem-sorveteria"
    >
      <div className="pn-detalhe">
        <p className="pn-detalhe__valor" data-testid="valor-da-sorveteria">
          {reais(d.totalCentavos)}
        </p>
        <p>{d.origem.charAt(0).toUpperCase() + d.origem.slice(1)}.</p>
        <div className="pn-detalhe__parte">
          <h3>Por forma de pagamento</h3>
          {d.porForma.map((f) => (
            <LinhaDoDetalhe key={f.forma} nome={NOME_DA_FORMA[f.forma]} valor={reais(f.centavos)} />
          ))}
          <LinhaDoDetalhe nome="Total" valor={reais(d.totalCentavos)} forte />
        </div>
        <div className="pn-detalhe__parte">
          <h3>{d.versoes.length === 1 ? "Lançamento" : "Lançamento e correções"}</h3>
          <ul className="fat-origem" data-testid="versoes-da-sorveteria">
            {d.versoes.map((v) => (
              <li key={v.versao}>
                <LinhaDoDetalhe
                  nome={
                    <span className="fat-origem__nome">
                      <span>
                        Versão {v.versao}
                        {v.versao === 1 ? " (original)" : " (correção)"}
                      </span>
                      <span className="fat-apoio">
                        {v.origem.charAt(0).toUpperCase() + v.origem.slice(1)}, às {v.emTexto.slice(-5)}.
                        {v.valores ? ` ${v.valores.atendimentos} atendimentos.` : ""}
                        {v.motivo ? ` Motivo: ${v.motivo}` : ""}
                      </span>
                    </span>
                  }
                  valor={v.valores ? reais(v.valores.totalCentavos) : ""}
                />
              </li>
            ))}
          </ul>
          <p className="fat-apoio">Nada é apagado: a correção grava uma versão nova e, no financeiro, entra só a diferença.</p>
        </div>
      </div>
    </JanelaModal>
  );
}

function GavetaDoPeriodo({ de, ate, aoFechar, aoEscolher }: { de: string; ate: string; aoFechar: () => void; aoEscolher: (de: string, ate: string) => void }) {
  const [d, setD] = useState(de);
  const [a, setA] = useState(ate);
  const [erro, setErro] = useState("");
  const ver = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{4}-\d{2}-\d{2}$/.test(a)) return setErro("Escolha a data inicial e a final.");
    if (d > a) return setErro("A data inicial vem antes da final.");
    if (a > hojeNaLoja()) return setErro("A data final é no máximo hoje.");
    aoEscolher(d, a);
  };
  return (
    <JanelaModal
      titulo="Outro período"
      tituloVisivel={<TopoDaGaveta olho="Faturamento" titulo="Outro período" />}
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      className="lp-gaveta pn-gaveta"
      data-testid="janela-periodo"
      rodape={<Botao onClick={ver}>Ver o período</Botao>}
    >
      <div className="pn-detalhe">
        <BotaoExemplos />
        <Campo rotulo="De" explicacao="O primeiro dia do período." exemplo="2026-12-01" type="date" value={d} max={hojeNaLoja()} onChange={(e) => setD(e.target.value)} />
        <Campo rotulo="Até" explicacao="O último dia do período (no máximo hoje; até 366 dias)." exemplo="2026-12-31" type="date" value={a} max={hojeNaLoja()} onChange={(e) => setA(e.target.value)} />
        {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      </div>
    </JanelaModal>
  );
}
