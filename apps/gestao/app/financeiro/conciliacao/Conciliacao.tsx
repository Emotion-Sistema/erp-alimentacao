"use client";

/**
 * Conciliação do extrato (E30 PR 15; RC-15; decisão 0079, adendos dos PRs 13 e 14), no visual Balcão (decisão 0042: painel com
 * gavetas). Uma conta de banco por vez, num período (até 93 dias, D139):
 * - os números (linhas sem par, exatos para confirmar, divergências e conciliadas), que levam à aba;
 * - aba **Conciliar**: as duas colunas (o extrato e o sistema) e o saldo que o banco informou no arquivo (a comparação com o
 *   saldo calculado entra com o fluxo de caixa); a linha abre a gaveta (sugestões, conciliar N para 1, desfazer);
 *   "Confirmar os exatos" é o botão forte da tela;
 * - aba **Divergências**: sem par no sistema, sem par no extrato, valor diferente e sem extrato para conferir;
 * - aba **Conciliadas**: as conciliações do período (as desfeitas também; nada se apaga), com "Desfazer" à mão (D136) e o aviso
 *   da taxa que mudou depois (L3 da revisão do PR 802);
 * - aba **Extratos importados** (D99: a tela de importar é esta): importar o OFX ou o CSV, cadastrar o modelo de colunas, a
 *   gaveta da importação (o original para baixar, com o aviso das fórmulas, e o estorno com motivo).
 * Ver com `financeiro.ver`; conciliar, importar e estornar com `financeiro.gerenciar` (o servidor diz em `podeConciliar` e
 * `podeImportar`); o aporte do sócio só para quem tem `financeiro.socios` (`veSocios`; para os outros a conciliação é "restrita").
 * O servidor confere tudo em cada leitura e gravação; a tela só esconde o que a pessoa não pode e nunca decide nada.
 * `?conta=N&aba=...` abre na conta e na aba.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { TIPO_RESTRITO, type LinhaParaConciliar, type VisaoDaConciliacao } from "@erp/dominio/conciliacao";
import type { ImportacaoDoExtrato, ModeloDeExtrato } from "@erp/dominio/extrato";
import { AjudaRecolhida, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { hojeNaLoja, horaNaLoja } from "../../formatar";
import { EstadoDaLista, TopoDaLista, usarCelular } from "../../lista-padrao";
import { BlocoDoPainel, NumeroDoPainel, NumerosDoPainel, PeriodosDoPainel } from "../../painel/Painel";
import { Abas } from "../../pecas/Abas";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { ColunaDoExtrato, ColunaDoSistema } from "./Colunas";
import { alvoDoDesfazer, alvoDoPar, alvoDosExatos, avisoDaTaxaQueMudou, dataCurta, exatosAindaPendentes, maisDias, nomeDoTipo, parEstaConciliado, parNaoEntrou, totalDeDivergencias, valorComSinal } from "./comum";
import { Divergencias } from "./Divergencias";
import { FormularioDeImportar, type ContaDoExtrato } from "./FormularioDeImportar";
import { FormularioDoModelo } from "./FormularioDoModelo";
import { BaixarOriginal, GavetaDaImportacao, SeloDaImportacao } from "./GavetaDaImportacao";
import { GavetaDaLinha, SeloDaConciliacao, type ParGuardado } from "./GavetaDaLinha";
import { GavetaDosExatos } from "./GavetaDosExatos";

type Extratos = { contas: ContaDoExtrato[]; modelos: ModeloDeExtrato[]; importacoes: ImportacaoDoExtrato[]; podeImportar: boolean };
type Aba = "conciliar" | "divergencias" | "conciliadas" | "extratos";
const ABAS: Aba[] = ["conciliar", "divergencias", "conciliadas", "extratos"];
const PERIODOS = ["30", "mes", "mes_passado", "90"] as const;
type Periodo = (typeof PERIODOS)[number];
const NOME_DO_PERIODO: Record<Periodo, string> = { "30": "Últimos 30 dias", mes: "Este mês", mes_passado: "Mês passado", "90": "Últimos 90 dias" };

/** De e até do período, pelo dia da loja (o servidor aceita até 93 dias). */
export function datasDoPeriodo(p: Periodo, hoje: string): { de: string; ate: string } {
  if (p === "30") return { de: maisDias(hoje, -30), ate: hoje };
  if (p === "90") return { de: maisDias(hoje, -90), ate: hoje };
  const [a, m] = hoje.slice(0, 7).split("-").map(Number) as [number, number];
  if (p === "mes") return { de: `${hoje.slice(0, 7)}-01`, ate: hoje };
  const mes = m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
  const fim = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return { de: `${mes}-01`, ate: fim };
}

export function Conciliacao({ usuarioId }: { usuarioId: number }) {
  const [extratos, setExtratos] = useState<Extratos | null>(null);
  const [erroDosExtratos, setErroDosExtratos] = useState("");
  const [contaId, setContaId] = useState<number | null>(null);
  const [periodo, setPeriodo] = useState<Periodo>("30");
  const [v, setV] = useState<VisaoDaConciliacao | null>(null);
  const [erro, setErro] = useState("");
  const [lidoEm, setLidoEm] = useState<Date | null>(null);
  const [aba, setAba] = useState<Aba>("conciliar");
  const [linhaAberta, setLinhaAberta] = useState<{ id: number; desfazer: boolean } | null>(null);
  /** A linha aberta como estava na última leitura (a gaveta continua com ela se a leitura nova não a trouxer). */
  const [ultimaLinha, setUltimaLinha] = useState<LinhaParaConciliar | null>(null);
  const [exatosAbertos, setExatosAbertos] = useState(false);
  const [importando, setImportando] = useState(false);
  const [cadastrandoModelo, setCadastrandoModelo] = useState(false);
  const [importacaoAberta, setImportacaoAberta] = useState<number | null>(null);
  const [, setVersaoDasPendencias] = useState(0);
  const celular = usarCelular();
  /** Só a leitura mais nova vale (trocar de conta ou de período depressa não deixa a resposta velha por cima). */
  const leitura = useRef(0);
  const leituraDosExtratos = useRef(0);

  const lerExtratos = useCallback(async (conta: number | null) => {
    const n = ++leituraDosExtratos.current;
    setErroDosExtratos("");
    const r = await chamar<Extratos>(`/api/financeiro/extratos${conta ? `?contaId=${conta}` : ""}`);
    if (n !== leituraDosExtratos.current) return null;
    if (r.ok && r.dados) {
      setExtratos(r.dados);
      return r.dados;
    }
    setErroDosExtratos(r.mensagem);
    return null;
  }, []);
  const lerVisao = useCallback(async (conta: number, p: Periodo) => {
    const n = ++leitura.current;
    setErro("");
    const { de, ate } = datasDoPeriodo(p, hojeNaLoja());
    const r = await chamar<VisaoDaConciliacao>(`/api/financeiro/conciliacao?contaId=${conta}&de=${de}&ate=${ate}`);
    if (n !== leitura.current) return;
    if (r.ok && r.dados) {
      const nova = r.dados;
      // Os envios que a leitura mostra que já entraram: a pendência sai (o par em vigor; a conciliação desfeita).
      for (const l of nova.linhas) {
        const p = pendenciasDasContas.ler<ParGuardado>(usuarioId, alvoDoPar(l.id));
        if (p && parEstaConciliado(nova, p.campos.par)) pendenciasDasContas.descartar(usuarioId, alvoDoPar(l.id));
      }
      for (const c of nova.conciliacoes) if (c.desfeita) pendenciasDasContas.descartar(usuarioId, alvoDoDesfazer(c.id));
      // O "confirmar os exatos" que pode ter entrado: sai quando nenhum par dele continua livre e exato (L4 da revisão do PR 818).
      const exatos = pendenciasDasContas.ler<{ pares: Record<string, unknown>[] }>(usuarioId, alvoDosExatos(conta));
      if (exatos && !exatosAindaPendentes(nova, exatos.campos.pares ?? [])) pendenciasDasContas.descartar(usuarioId, alvoDosExatos(conta));
      setVersaoDasPendencias((x) => x + 1);
      setV(nova);
      setLidoEm(new Date());
    } else setErro(r.mensagem);
  }, [usuarioId]);

  // A primeira leitura: as contas de banco; a conta do endereço (`?conta=`) ou a primeira ativa.
  useEffect(() => {
    const q = new URL(window.location.href).searchParams;
    const a = q.get("aba") as Aba | null;
    if (a && ABAS.includes(a)) setAba(a);
    void (async () => {
      const e = await lerExtratos(null);
      if (!e) return;
      const doEndereco = Number(q.get("conta"));
      const escolhida = e.contas.find((c) => c.id === doEndereco) ?? e.contas.find((c) => c.ativa) ?? e.contas[0];
      if (escolhida) setContaId(escolhida.id);
    })();
  }, [lerExtratos]);
  useEffect(() => {
    if (contaId === null) return;
    void lerExtratos(contaId);
  }, [contaId, lerExtratos]);
  useEffect(() => {
    if (contaId === null) return;
    void lerVisao(contaId, periodo);
    return () => {
      leitura.current++;
    };
  }, [contaId, periodo, lerVisao]);
  const lerTudo = useCallback(() => {
    if (contaId === null) return void lerExtratos(null);
    void lerExtratos(contaId);
    void lerVisao(contaId, periodo);
  }, [contaId, periodo, lerExtratos, lerVisao]);

  const mudarEndereco = (conta: number | null, a: Aba) => {
    const q = new URLSearchParams();
    if (conta) q.set("conta", String(conta));
    if (a !== "conciliar") q.set("aba", a);
    window.history.replaceState(null, "", `${window.location.pathname}${q.size ? `?${q}` : ""}`);
  };
  const trocarAba = (a: Aba) => {
    setAba(a);
    mudarEndereco(contaId, a);
  };
  const trocarConta = (id: number) => {
    setV(null);
    setContaId(id);
    setLinhaAberta(null);
    mudarEndereco(id, aba);
  };
  const abrirLinha = (id: number, desfazer = false) => {
    setExatosAbertos(false);
    const l = v?.linhas.find((x) => x.id === id) ?? null;
    setUltimaLinha(l);
    setLinhaAberta({ id, desfazer });
  };

  const podeConciliar = v?.podeConciliar ?? false;
  const exatos = v ? v.sugestoes.filter((s) => s.confirmavel && v.linhas.some((l) => l.id === s.linhaId && l.conciliacaoId === null)) : [];
  const algumaGavetaAberta = linhaAberta !== null || exatosAbertos || importando || cadastrandoModelo || importacaoAberta !== null;
  const contas = extratos?.contas ?? [];
  const importacoes = (extratos?.importacoes ?? []).filter((i) => i.contaId === contaId);
  // O saldo que o banco informou: o da importação em vigor com o saldo do dia mais recente (só o que veio no arquivo).
  const comSaldo = importacoes.filter((i) => !i.estorno && i.saldoCentavos !== null).sort((a, b) => (b.saldoDia ?? b.fim).localeCompare(a.saldoDia ?? a.fim) || b.id - a.id)[0];
  const linha = linhaAberta ? (v?.linhas.find((x) => x.id === linhaAberta.id) ?? (ultimaLinha?.id === linhaAberta.id ? ultimaLinha : null)) : null;
  const importacao = importacaoAberta === null ? null : (importacoes.find((i) => i.id === importacaoAberta) ?? null);
  const pendentes = v && !algumaGavetaAberta ? v.linhas.flatMap((l) => {
    const p = pendenciasDasContas.ler<ParGuardado>(usuarioId, alvoDoPar(l.id));
    return p ? [{ linha: l, em: p.em, naoEntrou: parNaoEntrou(v, p.campos.par, lidoEm?.getTime() ?? 0, p.em) }] : [];
  }) : [];
  const exatosPendente = v && !algumaGavetaAberta ? pendenciasDasContas.ler(usuarioId, alvoDosExatos(v.conta.id)) : null;
  const conciliacoes = v ? [...v.conciliacoes].sort((a, b) => Number(!!a.desfeita) - Number(!!b.desfeita) || b.id - a.id) : [];
  const vigentes = conciliacoes.filter((c) => !c.desfeita);
  const semPar = v ? v.linhas.filter((l) => l.conciliacaoId === null).length : 0;
  const { de, ate } = v ?? datasDoPeriodo(periodo, hojeNaLoja());

  const botaoExatos = podeConciliar && !celular && (
    <Botao onClick={() => setExatosAbertos(true)} disabled={!exatos.length} variante={algumaGavetaAberta ? "secundario" : "primario"} data-testid="abrir-exatos">
      <Icone nome="ok" />
      Confirmar os exatos ({exatos.length})
    </Botao>
  );

  return (
    <div className="hor-tela cc-tela" data-testid="conciliacao">
      <TopoDaLista
        titulo="Conciliação do extrato"
        intro="Confira o extrato do banco com o que o sistema registrou: pagamentos, valores a receber do cartão, depósitos do cofre e transferências."
        acoes={
          <>
            {extratos?.podeImportar && !celular && (
              <Botao variante="secundario" onClick={() => setImportando(true)} data-testid="importar-extrato">
                <Icone nome="enviar" />
                Importar extrato
              </Botao>
            )}
            {botaoExatos}
          </>
        }
      />
      {!extratos ? (
        <EstadoDaLista carregando={!erroDosExtratos} erro={erroDosExtratos} vazio={null} textoCarregando="Carregando as contas…" aoTentarDeNovo={lerTudo}>
          {null}
        </EstadoDaLista>
      ) : contas.length === 0 ? (
        <p className="hor-vazio" data-testid="sem-conta-de-banco">
          Nenhuma conta de banco cadastrada. Cadastre a conta em Contas (o extrato e a conciliação são da conta de banco).
        </p>
      ) : (
        <>
          <div className="cc-filtros">
            <AjudaRecolhida>
              <Selecao
                rotulo="Conta"
                explicacao="A conta de banco que você quer conferir. Uma por vez."
                exemplo="Banco da loja"
                opcoes={contas.map((c) => ({ valor: String(c.id), texto: `${c.nome}${c.instituicao ? ` (${c.instituicao})` : ""}${c.ativa ? "" : " (desativada)"}` }))}
                value={contaId === null ? "" : String(contaId)}
                onChange={(e) => trocarConta(Number(e.target.value))}
                data-testid="campo-conta"
              />
            </AjudaRecolhida>
            <PeriodosDoPainel atual={periodo} opcoes={PERIODOS.map((p) => ({ id: p, texto: NOME_DO_PERIODO[p], aoEscolher: () => setPeriodo(p) }))} />
          </div>
          {celular && (podeConciliar || extratos.podeImportar) && (
            <div className="cc-acoes-celular">
              {extratos.podeImportar && (
                <Botao variante="secundario" onClick={() => setImportando(true)}>
                  <Icone nome="enviar" />
                  Importar extrato
                </Botao>
              )}
              {podeConciliar && (
                <Botao onClick={() => setExatosAbertos(true)} disabled={!exatos.length} variante={algumaGavetaAberta ? "secundario" : "primario"} data-testid="abrir-exatos">
                  Confirmar os exatos ({exatos.length})
                </Botao>
              )}
            </div>
          )}
          {v && erro && (
            <Aviso tipo="perigo" data-testid="erro-com-dados-anteriores">
              Não deu para ler de novo: {erro} O que está abaixo é da leitura anterior{lidoEm ? `, das ${horaNaLoja(lidoEm)}` : ""}.{" "}
              <Botao variante="secundario" onClick={lerTudo} data-testid="tentar-de-novo">
                Tentar de novo
              </Botao>
            </Aviso>
          )}
          {!v ? (
            <EstadoDaLista carregando={!erro} erro={erro} vazio={null} textoCarregando="Carregando a conciliação…" aoTentarDeNovo={lerTudo}>
              {null}
            </EstadoDaLista>
          ) : (
            <>
              {v.cortada && <Aviso tipo="atencao">O período tem mais lançamentos do que a tela mostra de uma vez: escolha um período menor.</Aviso>}
              {v.avisoDeSugestoes && (
                <Aviso tipo="atencao" data-testid="aviso-de-sugestoes">
                  {v.avisoDeSugestoes}
                </Aviso>
              )}
              {!v.conta.ativa && <Aviso tipo="info">Esta conta está desativada: dá para conferir o que já foi importado, mas não importar extrato novo.</Aviso>}
              {pendentes.map((p) => (
                <Aviso key={p.linha.id} tipo="atencao" data-testid={`aviso-pendente-linha-${p.linha.id}`}>
                  A conciliação da linha de {dataCurta(p.linha.dia)} ({valorComSinal(p.linha.valorCentavos)}) enviada às {horaNaLoja(new Date(p.em))}{" "}
                  {p.naoEntrou ? "não entrou: a tela lida depois dela não a mostra." : "pode ter entrado."}{" "}
                  <Botao variante="secundario" onClick={() => abrirLinha(p.linha.id)} data-testid={`conferir-pendente-${p.linha.id}`}>
                    Conferir
                  </Botao>
                </Aviso>
              ))}
              {exatosPendente && (
                <Aviso tipo="atencao" data-testid="aviso-pendente-exatos">
                  O &quot;confirmar os exatos&quot; enviado às {horaNaLoja(new Date(exatosPendente.em))} pode ter entrado. Abra de novo para conferir: o que já entrou volta como já
                  conciliado.{" "}
                  <Botao variante="secundario" onClick={() => setExatosAbertos(true)} data-testid="conferir-pendente-exatos">
                    Conferir
                  </Botao>
                </Aviso>
              )}
              <NumerosDoPainel rotulo={`Conciliação de ${dataCurta(de)} a ${dataCurta(ate)}`}>
                <NumeroDoPainel id="sem-par" rotulo="Linhas sem par" icone="lista" valor={String(semPar)} apoio={`de ${v.linhas.length} no extrato`} aoAbrir={() => trocarAba("conciliar")} />
                <NumeroDoPainel id="exatos" rotulo="Exatos para confirmar" icone="escudo" valor={String(exatos.length)} apoio="valor e dia iguais" aoAbrir={() => trocarAba("conciliar")} />
                <NumeroDoPainel id="divergencias" rotulo="Divergências" icone="sino" valor={String(totalDeDivergencias(v))} apoio="sem par, valor diferente ou sem extrato" aoAbrir={() => trocarAba("divergencias")} />
                <NumeroDoPainel id="conciliadas" rotulo="Conciliadas" icone="ferramenta" valor={String(vigentes.length)} apoio="em vigor no período" aoAbrir={() => trocarAba("conciliadas")} />
              </NumerosDoPainel>
              <Abas
                rotulo="Partes da conciliação"
                abas={[
                  { valor: "conciliar", texto: "Conciliar" },
                  { valor: "divergencias", texto: `Divergências (${totalDeDivergencias(v)})` },
                  { valor: "conciliadas", texto: `Conciliadas (${vigentes.length})` },
                  { valor: "extratos", texto: `Extratos importados (${importacoes.length})` },
                ]}
                atual={aba}
                aoTrocar={trocarAba}
              >
                {aba === "conciliar" && (
                  <div className="hor-tela">
                    <BlocoDoPainel id="saldo" titulo="Saldo que o banco informou" testid="saldo-do-banco">
                      {comSaldo ? (
                        <p data-testid="saldo-informado">
                          <strong className="lp-numero">{valorComSinal(comSaldo.saldoCentavos!)}</strong>
                          {comSaldo.saldoDia ? ` em ${dataCurta(comSaldo.saldoDia)}` : ""}, como veio no arquivo do banco (importação nº {comSaldo.id}).
                        </p>
                      ) : (
                        <p className="lp-suave" data-testid="saldo-informado">
                          Nenhum extrato em vigor desta conta trouxe o saldo.
                        </p>
                      )}
                      <p className="lp-suave">A comparação com o saldo calculado pelo sistema entra com o fluxo de caixa: por enquanto, esta tela mostra só o que o banco informou.</p>
                    </BlocoDoPainel>
                    <div className="cc-colunas">
                      <ColunaDoExtrato v={v} aoAbrir={(l) => abrirLinha(l.id)} />
                      <ColunaDoSistema v={v} />
                    </div>
                  </div>
                )}
                {aba === "divergencias" && (
                  <Divergencias
                    v={v}
                    aoAbrirLinha={(id) => abrirLinha(id)}
                    aoDesfazer={(id) => abrirLinha(id, true)}
                    aoImportar={extratos.podeImportar && v.conta.ativa ? () => setImportando(true) : null}
                  />
                )}
                {aba === "conciliadas" && (
                  <div className="hor-tela" data-testid="conciliadas">
                    {conciliacoes.length === 0 ? (
                      <p className="hor-vazio">Nenhuma conciliação de {dataCurta(de)} a {dataCurta(ate)}. Abra uma linha na aba Conciliar para conciliar.</p>
                    ) : (
                      <ul className="cp-lista-simples">
                        {conciliacoes.map((c) => {
                          const ext = c.linhas.find((l) => l.contaId === v.conta.id) ?? c.linhas[0]!;
                          const taxa = avisoDaTaxaQueMudou(v, c);
                          return (
                            <li key={c.id} data-testid={`conciliada-${c.id}`}>
                              <span>
                                <strong>
                                  {dataCurta(ext.dia)}, {ext.descricao}, {valorComSinal(ext.valorCentavos)}
                                </strong>
                                <span className="fat-apoio">
                                  {c.tipo === TIPO_RESTRITO ? (c.aviso ?? "") : `${nomeDoTipo(c.tipo)}${c.diferencaCentavos ? `, diferença ${valorComSinal(c.diferencaCentavos)}` : ""}`}
                                </span>
                                {taxa !== null && (
                                  <span className="fat-apoio" data-testid={`taxa-mudou-${c.id}`}>
                                    {taxa.texto}
                                  </span>
                                )}
                              </span>
                              <span className="cp-acoes">
                                <SeloDaConciliacao c={c} />
                                <Botao variante="secundario" onClick={() => abrirLinha(ext.id)} data-testid={`abrir-conciliada-${c.id}`}>
                                  Abrir
                                </Botao>
                                {podeConciliar && !c.desfeita && c.tipo !== TIPO_RESTRITO && (
                                  <Botao variante="secundario" onClick={() => abrirLinha(ext.id, true)} data-testid={`desfazer-conciliada-${c.id}`}>
                                    <Icone nome="desfazer" />
                                    Desfazer
                                  </Botao>
                                )}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                )}
                {aba === "extratos" && (
                  <div className="hor-tela" data-testid="extratos-importados">
                    {extratos.podeImportar && (
                      <div className="cp-acoes">
                        <Botao variante="secundario" onClick={() => setImportando(true)} disabled={!v.conta.ativa} data-testid="importar-extrato-da-aba">
                          <Icone nome="enviar" />
                          Importar extrato
                        </Botao>
                        <Botao variante="secundario" onClick={() => setCadastrandoModelo(true)} data-testid="cadastrar-modelo">
                          Cadastrar modelo de CSV
                        </Botao>
                      </div>
                    )}
                    <p className="lp-suave">
                      Modelos de colunas do CSV: {extratos.modelos.length ? extratos.modelos.map((m) => m.nome).join(", ") : "nenhum cadastrado (o OFX não precisa)"}.
                    </p>
                    {importacoes.length === 0 ? (
                      <p className="hor-vazio" data-testid="sem-importacao">
                        Nenhum extrato importado nesta conta. Baixe o extrato no site ou no aplicativo do banco (OFX ou CSV) e toque em Importar extrato.
                      </p>
                    ) : (
                      <ul className="cp-lista-simples">
                        {importacoes.map((i) => (
                          <li key={i.id} data-testid={`importacao-${i.id}`}>
                            <span>
                              <strong>
                                {dataCurta(i.inicio)} a {dataCurta(i.fim)}, {i.formato === "ofx" ? "OFX" : `CSV (${i.modelo ?? "-"})`}
                              </strong>
                              <span className="fat-apoio">
                                {i.nome ?? "Arquivo sem nome"}, {i.novas} novo{i.novas === 1 ? "" : "s"}, {i.jaImportadas} já importado{i.jaImportadas === 1 ? "" : "s"}
                                {i.divergentes ? `, ${i.divergentes} divergente${i.divergentes === 1 ? "" : "s"}` : ""}
                              </span>
                            </span>
                            <span className="cp-acoes">
                              <SeloDaImportacao i={i} />
                              <Botao variante="secundario" onClick={() => setImportacaoAberta(i.id)} data-testid={`abrir-importacao-${i.id}`}>
                                Abrir
                              </Botao>
                            </span>
                            <BaixarOriginal i={i} />
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </Abas>
            </>
          )}
        </>
      )}

      {v && linha && (
        <GavetaDaLinha
          key={`${linha.id}-${linhaAberta?.desfazer ? "d" : "v"}`}
          v={v}
          linha={linha}
          usuarioId={usuarioId}
          desfazerPrimeiro={linhaAberta?.desfazer}
          lidoEm={lidoEm?.getTime() ?? 0}
          aoFechar={() => setLinhaAberta(null)}
          aoMudar={lerTudo}
        />
      )}
      {v && exatosAbertos && (
        <GavetaDosExatos v={v} exatos={exatos} usuarioId={usuarioId} aoFechar={() => setExatosAbertos(false)} aoMudar={lerTudo} aoAbrirLinha={(id) => abrirLinha(id)} />
      )}
      {extratos && importando && (
        <FormularioDeImportar
          usuarioId={usuarioId}
          contas={contas}
          modelos={extratos.modelos}
          contaInicial={contaId}
          aoFechar={() => setImportando(false)}
          aoImportar={lerTudo}
          aoFalhar={lerTudo}
          aoCadastrarModelo={() => (setImportando(false), setCadastrandoModelo(true))}
        />
      )}
      {cadastrandoModelo && (
        <FormularioDoModelo
          usuarioId={usuarioId}
          aoFechar={() => setCadastrandoModelo(false)}
          aoFalhar={lerTudo}
          aoGravar={() => {
            setCadastrandoModelo(false);
            lerTudo();
            setImportando(true);
          }}
        />
      )}
      {importacao && (
        <GavetaDaImportacao
          key={importacao.id}
          importacao={importacao}
          usuarioId={usuarioId}
          podeEstornar={extratos?.podeImportar ?? false}
          aoFechar={() => setImportacaoAberta(null)}
          aoMudar={lerTudo}
        />
      )}
    </div>
  );
}
