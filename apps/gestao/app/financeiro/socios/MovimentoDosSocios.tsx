"use client";

/**
 * Movimento dos sócios (E30 PR 9b; decisão 0079, H19 com as respostas R6 e R9) na LISTA PADRÃO com gaveta (decisão 0042):
 * - o período em pílulas (este mês, mês passado, este ano, últimos 12 meses, tudo) e, para ele, os totais por sócio e por tipo
 *   (aporte, retirada e pró-labore), sem os estornados, somados pelo servidor;
 * - as visões (todos, aportes, retiradas, pró-labore e estornados), pela regra do domínio (`naVisaoDoMovimento`);
 * - "Lançar movimento" abre a gaveta do formulário; a linha abre a gaveta do movimento (com o Estornar);
 * - o envio que pode ter entrado (um por tipo) aparece aqui, com "Conferir", que abre o formulário naquele tipo;
 * - `?conta=N&dia=AAAA-MM-DD` (o link da gaveta da conta a pagar paga pelo sócio) abre a gaveta do aporte em vigor daquela conta.
 * Só os sócios e o programador (`financeiro.socios`). O servidor confere a permissão em cada leitura e gravação.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  NOME_DA_VISAO_DO_MOVIMENTO_DOS_SOCIOS,
  NOME_DO_MOVIMENTO_DO_SOCIO,
  TIPOS_DE_MOVIMENTO_DO_SOCIO,
  VISOES_DO_MOVIMENTO_DOS_SOCIOS,
  naVisaoDoMovimento,
  totaisPorTipo,
  type MovimentoDoSocio,
  type MovimentoDosSocios as Leitura,
  type TipoDeMovimentoDoSocio,
  type VisaoDoMovimentoDosSocios,
} from "@erp/dominio/socios";
import { chamar } from "../../chamar";
import { hojeNaLoja, horaNaLoja } from "../../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BotaoFlutuante,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  colunasDaLista,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  Paginacao,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPagina,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../../lista-padrao";
import { BlocoDoPainel, PeriodosDoPainel } from "../../painel/Painel";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { alvoDeLancarMovimento, FormularioDoMovimento, type CamposDoMovimento } from "./FormularioDoMovimento";
import { dataCurta, GavetaDoMovimento, porOnde, SeloDoMovimento } from "./GavetaDoMovimento";

const ID_DA_LISTA = "movimento-dos-socios";
const PADRAO: PreferenciasDaLista<VisaoDoMovimentoDosSocios> = { visao: "todos", escondidas: ["por"], ordem: null };
const validar = validadorDePreferencias(VISOES_DO_MOVIMENTO_DOS_SOCIOS, PADRAO);

const PERIODOS = ["mes", "mes_passado", "ano", "doze", "tudo"] as const;
type Periodo = (typeof PERIODOS)[number];
const NOME_DO_PERIODO: Record<Periodo, string> = { mes: "Este mês", mes_passado: "Mês passado", ano: "Este ano", doze: "Últimos 12 meses", tudo: "Tudo" };
/** O primeiro dia que o banco aceita (0220). */
const DESDE_O_INICIO = "2020-01-01";
/** O mês ("AAAA-MM") somado de n meses. */
function somarMeses(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  const t = a * 12 + m - 1 + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
/** O último dia do mês ("AAAA-MM"). */
const ultimoDia = (mes: string) => {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, "0")}`;
};
/** De e até do período, pelo dia da loja. */
export function datasDoPeriodo(p: Periodo, hoje: string): { de: string; ate: string } {
  const mes = hoje.slice(0, 7);
  if (p === "mes") return { de: `${mes}-01`, ate: hoje };
  if (p === "mes_passado") return { de: `${somarMeses(mes, -1)}-01`, ate: ultimoDia(somarMeses(mes, -1)) };
  if (p === "ano") return { de: `${hoje.slice(0, 4)}-01-01`, ate: hoje };
  if (p === "doze") return { de: `${somarMeses(mes, -11)}-01`, ate: hoje };
  return { de: DESDE_O_INICIO, ate: hoje };
}
/** O menor período que tem o dia (o link de outra tela). */
const periodoQueTem = (dia: string, hoje: string): Periodo =>
  (["mes", "ano", "doze"] as const).find((p) => {
    const { de, ate } = datasDoPeriodo(p, hoje);
    return dia >= de && dia <= ate;
  }) ?? "tudo";

export function MovimentoDosSocios({ usuarioId }: { usuarioId: number }) {
  const [dados, setDados] = useState<Leitura | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [periodo, setPeriodo] = useState<Periodo>("mes");
  const [aberto, setAberto] = useState<number | null>(null);
  /** O último movimento aberto como chegou (a gaveta continua com ele se a lista mudar de período). */
  const [ultimoAberto, setUltimoAberto] = useState<MovimentoDoSocio | null>(null);
  const [lancando, setLancando] = useState<{ tipo: TipoDeMovimentoDoSocio | null } | null>(null);
  /** O link de outra tela: a conta a pagar paga pelo sócio, para abrir o aporte dela depois da leitura. */
  const [procurarConta, setProcurarConta] = useState<number | null>(null);
  const [avisoDoLink, setAvisoDoLink] = useState("");
  const [prefs, setPrefs] = usarPreferenciaDaLista(`movimento-dos-socios.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;
  /** Só a leitura mais nova vale (trocar de período depressa não deixa a resposta velha por cima). */
  const leitura = useRef(0);

  const carregar = useCallback(async (p: Periodo) => {
    const n = ++leitura.current;
    setErro("");
    const { de, ate } = datasDoPeriodo(p, hojeNaLoja());
    const r = await chamar<Leitura>(`/api/financeiro/socios?de=${de}&ate=${ate}`);
    if (n !== leitura.current) return;
    if (r.ok && r.dados) setDados(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    // O link da gaveta da conta a pagar paga pelo sócio: `?conta=N&dia=AAAA-MM-DD`.
    const q = new URL(window.location.href).searchParams;
    const conta = Number(q.get("conta"));
    const dia = q.get("dia") ?? "";
    if (Number.isInteger(conta) && conta > 0) {
      setProcurarConta(conta);
      if (/^\d{4}-\d{2}-\d{2}$/.test(dia)) setPeriodo(periodoQueTem(dia, hojeNaLoja()));
    }
  }, []);
  useEffect(() => {
    void carregar(periodo);
    return () => {
      leitura.current++;
    };
  }, [carregar, periodo]);
  const recarregar = () => void carregar(periodo);

  useEffect(() => {
    if (procurarConta === null || !dados) return;
    const achado = dados.movimentos.find((m) => m.contaPagarId === procurarConta && m.estorno === null);
    setProcurarConta(null);
    if (achado) {
      setAberto(achado.id);
      setUltimoAberto(achado);
    } else setAvisoDoLink(`Nenhum aporte em vigor pagou a conta a pagar nº ${procurarConta} (${NOME_DO_PERIODO[periodo].toLowerCase()}).`);
  }, [dados, procurarConta, periodo]);

  function abrir(m: MovimentoDoSocio) {
    setAberto(m.id);
    setUltimoAberto(m);
  }

  const todos = dados?.movimentos ?? [];
  const naBusca = (m: MovimentoDoSocio) => achaNaBusca(busca, m.socio, m.descricao, porOnde(m), NOME_DO_MOVIMENTO_DO_SOCIO[m.tipo]);
  const naAba = todos.filter((m) => naBusca(m) && naVisaoDoMovimento(m, visao));
  const rotuloDe = (m: MovimentoDoSocio) => `Abrir o movimento nº ${m.id}: ${NOME_DO_MOVIMENTO_DO_SOCIO[m.tipo]} de ${m.socio}`;
  const totais = dados?.totais ?? [];
  const porTipo = totaisPorTipo(totais);

  const todasAsColunas: ColunaDaLista<MovimentoDoSocio>[] = [
    {
      id: "movimento",
      titulo: "Movimento",
      fixa: true,
      celula: (m) => (
        <NomeQueAbre
          nome={`${NOME_DO_MOVIMENTO_DO_SOCIO[m.tipo]} de ${m.socio}`}
          rotulo={rotuloDe(m)}
          aoAbrir={() => abrir(m)}
          detalhe={<span className="lp-suave">{m.descricao}</span>}
        />
      ),
      ordenar: (m) => `${m.tipo} ${m.socio}`,
    },
    { id: "dia", titulo: "Dia", celula: (m) => <span className="lp-numero">{dataCurta(m.dia)}</span>, ordenar: (m) => m.dia },
    { id: "por-onde", titulo: "Por onde", celula: (m) => <span>{porOnde(m)}</span>, ordenar: (m) => porOnde(m) },
    { id: "situacao", titulo: "Situação", celula: (m) => <SeloDoMovimento estornado={m.estorno !== null} />, ordenar: (m) => (m.estorno ? 1 : 0) },
    { id: "por", titulo: "Lançado por", escondidaPorPadrao: true, celula: (m) => <span>{m.por}</span>, ordenar: (m) => m.por },
    { id: "valor", titulo: "Valor", alinhar: "fim", celula: (m) => <strong className="lp-numero">{reais(m.valorCentavos)}</strong>, ordenar: (m) => m.valorCentavos },
  ];
  const { colunas, botaoColunas } = colunasDaLista(todasAsColunas, prefs, setPrefs);
  // Padrão: os mais novos primeiro (como o servidor manda).
  const linhas = prefs.ordem ? ordenarLinhas(naAba, todasAsColunas, prefs.ordem) : naAba;
  const { daPagina, paginacao } = usarPagina(linhas, `${visao}|${busca}|${periodo}|${JSON.stringify(prefs.ordem)}`, { inteira: celular });
  // Os envios que podem ter entrado, um por tipo (lidos de novo a cada desenho; somem quando o servidor responde). Só depois da
  // primeira leitura: o desenho do servidor não vê o `sessionStorage` e o do navegador tem de nascer igual a ele.
  const pendentes = lancando || !dados
    ? []
    : TIPOS_DE_MOVIMENTO_DO_SOCIO.flatMap((t) => {
        const p = pendenciasDasContas.ler<CamposDoMovimento>(usuarioId, alvoDeLancarMovimento(t));
        return p ? [{ tipo: t, em: p.em }] : [];
      });
  const lancar = () => setLancando({ tipo: null });
  const { de, ate } = dados ?? datasDoPeriodo(periodo, hojeNaLoja());
  const vazio = !dados
    ? null
    : todos.length === 0
      ? `Nenhum movimento dos sócios de ${dataCurta(de)} a ${dataCurta(ate)}. Toque em Lançar movimento para lançar um aporte, uma retirada ou um pró-labore.`
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : `Nenhum movimento em "${NOME_DA_VISAO_DO_MOVIMENTO_DOS_SOCIOS[visao]}".`
        : null;
  const movimentoAberto = aberto === null ? null : (todos.find((m) => m.id === aberto) ?? (ultimoAberto?.id === aberto ? ultimoAberto : null));

  return (
    <div className="hor-tela lp-tela" data-testid="movimento-dos-socios">
      <TopoDaLista
        titulo="Movimento dos sócios"
        intro="Aporte, retirada e pró-labore de cada sócio, com o dia e a conta por onde o dinheiro passou. Só os sócios veem esta tela."
        acoes={
          !celular && (
            <Botao onClick={lancar} data-testid="lancar-movimento" variante={aberto !== null || lancando ? "secundario" : "primario"}>
              <Icone nome="mais" />
              Lançar movimento
            </Botao>
          )
        }
      />
      <PeriodosDoPainel atual={periodo} opcoes={PERIODOS.map((p) => ({ id: p, texto: NOME_DO_PERIODO[p], aoEscolher: () => setPeriodo(p) }))} />
      {pendentes.map((p) => (
        <Aviso key={p.tipo} tipo="atencao" data-testid={`aviso-pendente-${p.tipo}`}>
          O lançamento de {NOME_DO_MOVIMENTO_DO_SOCIO[p.tipo].toLowerCase()} enviado às {horaNaLoja(new Date(p.em))} pode ter entrado.{" "}
          <Botao variante="secundario" onClick={() => setLancando({ tipo: p.tipo })} data-testid={`conferir-pendente-${p.tipo}`}>
            Conferir
          </Botao>
        </Aviso>
      ))}
      {avisoDoLink && (
        <Aviso tipo="info" data-testid="aviso-do-link">
          {avisoDoLink}
        </Aviso>
      )}
      {dados?.cortada && <Aviso tipo="atencao">A lista mostra os 500 movimentos mais novos do período. Os totais somam todos.</Aviso>}
      {dados && (
        <BlocoDoPainel id="totais-dos-socios" titulo={`Totais de ${dataCurta(de)} a ${dataCurta(ate)} (sem os estornados)`} testid="totais-dos-socios">
          {totais.length === 0 ? (
            <p className="hor-vazio">Nenhum movimento em vigor no período.</p>
          ) : (
            <div className="pn-tabela__rolagem">
              <table className="pn-tabela pn-tabela--cartoes" data-testid="tabela-dos-totais">
                <thead>
                  <tr>
                    <th scope="col">Sócio</th>
                    <th scope="col">Aportes</th>
                    <th scope="col">Retiradas</th>
                    <th scope="col">Pró-labore</th>
                  </tr>
                </thead>
                <tbody>
                  {totais.map((t) => (
                    <tr key={t.socioId} data-testid={`totais-do-socio-${t.socioId}`}>
                      <th scope="row">{t.socio}</th>
                      <td data-rotulo="Aportes">{reais(t.aporteCentavos)}</td>
                      <td data-rotulo="Retiradas">{reais(t.retiradaCentavos)}</td>
                      <td data-rotulo="Pró-labore">{reais(t.proLaboreCentavos)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr data-testid="totais-por-tipo">
                    <th scope="row">Total</th>
                    <td data-rotulo="Aportes">{reais(porTipo.aporte)}</td>
                    <td data-rotulo="Retiradas">{reais(porTipo.retirada)}</td>
                    <td data-rotulo="Pró-labore">{reais(porTipo.pro_labore)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </BlocoDoPainel>
      )}
      {dados && (
        <>
          <BarraDaLista direita={!celular && <BotaoColunas {...botaoColunas} />}>
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar movimento" exemplo="Buscar, ex.: capital de giro" />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões do movimento dos sócios"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDoMovimentoDosSocios })}
            visoes={VISOES_DO_MOVIMENTO_DOS_SOCIOS.map((v) => ({
              id: v,
              nome: NOME_DA_VISAO_DO_MOVIMENTO_DOS_SOCIOS[v],
              contagem: todos.filter((m) => naBusca(m) && naVisaoDoMovimento(m, v)).length,
            }))}
          />
        </>
      )}
      <EstadoDaLista
        id={ID_DA_LISTA}
        carregando={!dados && !erro}
        erro={erro}
        textoCarregando="Carregando o movimento dos sócios…"
        aoTentarDeNovo={recarregar}
        vazio={vazio}
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Movimento dos sócios"
            id={ID_DA_LISTA}
            linhas={daPagina}
            chave={(m) => m.id}
            propsDaLinha={(m) => ({ "data-testid": `movimento-${m.id}` })}
            cartao={(m) => (
              <CartaoQueAbre titulo={`${NOME_DO_MOVIMENTO_DO_SOCIO[m.tipo]} de ${m.socio}`} rotulo={rotuloDe(m)} aoAbrir={() => abrir(m)}>
                <span>
                  <strong>{reais(m.valorCentavos)}</strong> em {dataCurta(m.dia)}
                </span>
                <span className="lp-suave">{porOnde(m)}</span>
                <SeloDoMovimento estornado={m.estorno !== null} />
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Movimento dos sócios"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(m) => m.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberto}
              propsDaLinha={(m) => ({ "data-testid": `movimento-${m.id}` })}
            />
            <Paginacao {...paginacao} nome={["movimento", "movimentos"]} />
          </div>
        )}
      </EstadoDaLista>
      {celular && <BotaoFlutuante rotulo="Lançar movimento" aoClicar={lancar} />}
      {movimentoAberto && <GavetaDoMovimento key={movimentoAberto.id} movimento={movimentoAberto} aoFechar={() => setAberto(null)} aoMudar={recarregar} />}
      {lancando && dados && (
        <FormularioDoMovimento
          usuarioId={usuarioId}
          socios={dados.socios}
          tipoInicial={lancando.tipo}
          aoFechar={() => setLancando(null)}
          aoFalhar={recarregar}
          aoGravar={(m) => {
            setLancando(null);
            recarregar();
            abrir(m);
          }}
        />
      )}
    </div>
  );
}
