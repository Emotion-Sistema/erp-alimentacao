"use client";

/**
 * Faturas das empresas (E21 parte 4, S9, decisão 0047) na LISTA PADRÃO com gaveta (decisão 0042): uma linha por empresa
 * com convênio pago pela empresa, no mês escolhido (chip Mês; padrão: este mês).
 * - O consumo vem sozinho do caixa (pagamentos na "fatura da empresa" menos os estornos do mês).
 * - Visões: A receber (para fechar, a receber e paga em parte), Pagas e Todas.
 * - A linha abre o extrato: por pessoa, por pedido e as quitações. Quem gerencia o financeiro fecha o mês (só depois do
 *   último dia; fechar de novo não duplica), registra o pagamento da empresa (em partes, nunca mais do que falta) e estorna
 *   a quitação lançada errada. Nada se apaga.
 */
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import {
  FORMAS_DA_QUITACAO_DA_FATURA,
  NOME_DA_FORMA_DA_QUITACAO,
  NOME_DA_SITUACAO_DA_FATURA,
  type ExtratoDaFatura,
  type FaturaNaLista,
  type FaturasDoMes,
  type FormaDaQuitacaoDaFatura,
  type SituacaoDaFatura,
} from "@erp/dominio/convenios";
import { nomeDoMes } from "@erp/dominio/financeiro";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { novaChave } from "../../atendimento/acoes-do-pedido";
import { AjudaRecolhida, Campo, Selecao } from "../../Campo";
import { JanelaModal, usarPedirFechar } from "../../cadastros/JanelaModal";
import { chamar } from "../../chamar";
import { formatarDataHora } from "../../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  ChipDeFiltro,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  TabelaPadrao,
  TopoDaLista,
  usarCelular,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../../lista-padrao";
import { NumeroDoPainel, NumerosDoPainel } from "../../painel/Painel";

const ID_DA_LISTA = "faturas";
const VISOES = ["receber", "pagas", "todas"] as const;
type VisaoDasFaturas = (typeof VISOES)[number];
const NOME_DA_VISAO: Record<VisaoDasFaturas, string> = { receber: "A receber", pagas: "Pagas", todas: "Todas" };
const PADRAO: PreferenciasDaLista<VisaoDasFaturas> = { visao: "todas", escondidas: ["pessoas"], ordem: null };
const validar = validadorDePreferencias(VISOES, PADRAO);
const ARECEBER: SituacaoDaFatura[] = ["para_fechar", "a_receber", "paga_em_parte"];
const naVisao = (f: FaturaNaLista, v: VisaoDasFaturas) => v === "todas" || (v === "receber" ? ARECEBER.includes(f.situacao) : f.situacao === "paga");
const SELO: Record<SituacaoDaFatura, "ok" | "atencao" | "urgente" | "info" | "inativo"> = {
  aberta: "info",
  para_fechar: "atencao",
  a_receber: "atencao",
  paga_em_parte: "atencao",
  paga: "ok",
  sem_valor: "inativo",
};
const hoje = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const mesAtual = () => hoje().slice(0, 7);
function somarMeses(mes: string, n: number): string {
  const [a, m] = mes.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7);
}
const MESES = () => Array.from({ length: 11 }, (_, i) => somarMeses(mesAtual(), -(i + 1)));
const dataCurta = (d: string) => d.split("-").reverse().join("/");

function Selo({ s }: { s: SituacaoDaFatura }) {
  return <SeloDeSituacao situacao={SELO[s]}>{NOME_DA_SITUACAO_DA_FATURA[s]}</SeloDeSituacao>;
}

export function Faturas({ usuarioId }: { usuarioId: number }) {
  const [mes, setMes] = useState("");
  const [dados, setDados] = useState<FaturasDoMes | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [aberta, setAberta] = useState<FaturaNaLista | null>(null);
  const [prefs, setPrefs] = usarPreferenciaDaLista(`faturas.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;

  const carregar = useCallback(async (m: string, vivo: () => boolean = () => true) => {
    setErro("");
    const r = await chamar<FaturasDoMes>(`/api/financeiro/faturas${m ? `?mes=${encodeURIComponent(m)}` : ""}`);
    if (!vivo()) return;
    if (r.ok && r.dados) setDados(r.dados);
    else setErro(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(mes, () => vivo);
    return () => {
      vivo = false;
    };
  }, [mes, carregar]);

  const todas = dados?.faturas ?? [];
  const filtradas = todas.filter((f) => achaNaBusca(busca, f.empresa));
  const naAba = filtradas.filter((f) => naVisao(f, visao));
  const abrir = (f: FaturaNaLista) => setAberta(f);
  const rotuloDe = (f: FaturaNaLista) => `Ver a fatura de ${f.empresa}`;

  const todasAsColunas: ColunaDaLista<FaturaNaLista>[] = [
    { id: "empresa", titulo: "Empresa", fixa: true, celula: (f) => <NomeQueAbre nome={f.empresa} rotulo={rotuloDe(f)} aoAbrir={() => abrir(f)} detalhe={<Selo s={f.situacao} />} />, ordenar: (f) => f.empresa },
    { id: "consumo", titulo: "Consumo do mês", alinhar: "fim", celula: (f) => <span className="lp-numero">{reais(f.consumoCentavos)}</span>, ordenar: (f) => f.consumoCentavos },
    { id: "pedidos", titulo: "Pedidos", alinhar: "fim", celula: (f) => <span className="lp-numero">{f.pedidos}</span>, ordenar: (f) => f.pedidos },
    { id: "pessoas", titulo: "Pessoas", alinhar: "fim", escondidaPorPadrao: true, celula: (f) => <span className="lp-numero">{f.pessoas}</span>, ordenar: (f) => f.pessoas },
    { id: "recebido", titulo: "Recebido", alinhar: "fim", celula: (f) => <span className="lp-numero">{reais(f.quitadoCentavos)}</span>, ordenar: (f) => f.quitadoCentavos },
    { id: "falta", titulo: "Falta receber", alinhar: "fim", celula: (f) => <strong className="lp-numero">{reais(f.emAbertoCentavos)}</strong>, ordenar: (f) => f.emAbertoCentavos },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const linhas = ordenarLinhas(naAba, todasAsColunas, prefs.ordem);
  const soma = (fn: (f: FaturaNaLista) => number) => todas.reduce((t, f) => t + fn(f), 0);
  const nomeDoMesEscolhido = dados ? nomeDoMes(dados.mes) : "";

  const vazio = !dados
    ? null
    : todas.length === 0
      ? "Nenhuma empresa com convênio pago pela empresa. Quando um convênio de Convênios de empresas tiver \"a empresa paga\", a fatura dele aparece aqui sozinha."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : `Nenhuma fatura em "${NOME_DA_VISAO[visao]}". Toque em Todas para ver as outras.`
        : null;

  return (
    <div className="hor-tela lp-tela" data-testid="faturas">
      <TopoDaLista
        titulo="Faturas das empresas"
        intro="O que cada empresa conveniada deve no mês: vem sozinho do caixa (pagamentos na fatura da empresa). Feche o mês depois do último dia e registre o pagamento da empresa."
      />
      {dados && todas.length > 0 && (
        <NumerosDoPainel rotulo="Resumo das faturas">
          <NumeroDoPainel id="consumo" rotulo={`Consumo em ${nomeDoMesEscolhido}${dados.mesAberto ? ", até agora" : ""}`} icone="calendario" valor={reais(soma((f) => f.consumoCentavos))} apoio={`${soma((f) => f.pedidos)} pedidos`} />
          <NumeroDoPainel id="a-receber" rotulo="Falta receber" icone="moeda" valor={reais(soma((f) => f.emAbertoCentavos))} apoio={`recebido ${reais(soma((f) => f.quitadoCentavos))}`} />
          <NumeroDoPainel id="para-fechar" rotulo="Para fechar" icone="recibo" valor={String(todas.filter((f) => f.situacao === "para_fechar").length)} apoio={dados.mesAberto ? "o mês fecha depois do último dia" : "faturas do mês ainda abertas"} />
        </NumerosDoPainel>
      )}
      <BarraDaLista
        direita={
          !celular &&
          todas.length > 0 && (
            <BotaoColunas
              colunas={todasAsColunas.map((c) => ({ id: c.id, titulo: c.titulo, visivel: c.fixa || !escondidas.has(c.id), fixa: c.fixa }))}
              aoMudar={(id, visivel) => setPrefs({ ...prefs, escondidas: visivel ? prefs.escondidas.filter((x) => x !== id) : [...prefs.escondidas, id] })}
            />
          )
        }
      >
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar empresa" exemplo="Buscar, ex.: Construtora" />
        <ChipDeFiltro rotulo="Mês" todosTexto={`Este mês (${nomeDoMes(mesAtual())})`} opcoes={MESES().map((m) => ({ valor: m, texto: nomeDoMes(m) }))} valor={mes} aoMudar={setMes} />
      </BarraDaLista>
      {dados && todas.length > 0 && (
        <AbasDeVisoes
          rotulo="Visões das faturas"
          controla={ID_DA_LISTA}
          atual={visao}
          aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDasFaturas })}
          visoes={VISOES.map((v) => ({ id: v, nome: NOME_DA_VISAO[v], contagem: filtradas.filter((f) => naVisao(f, v)).length }))}
        />
      )}
      <EstadoDaLista id={ID_DA_LISTA} carregando={!dados && !erro} erro={dados ? "" : erro} textoCarregando="Carregando as faturas…" aoTentarDeNovo={() => void carregar(mes)} vazio={vazio}>
        {celular ? (
          <CartoesDaLista
            rotulo="Faturas das empresas"
            id={ID_DA_LISTA}
            linhas={linhas}
            chave={(f) => f.convenioId}
            propsDaLinha={(f) => ({ "data-testid": `fatura-${f.convenioId}` })}
            cartao={(f) => (
              <CartaoQueAbre titulo={f.empresa} rotulo={rotuloDe(f)} aoAbrir={() => abrir(f)}>
                <span>
                  Consumo: <strong>{reais(f.consumoCentavos)}</strong> ({f.pedidos} pedidos)
                </span>
                <span className="lp-suave">
                  Recebido {reais(f.quitadoCentavos)}; falta {reais(f.emAbertoCentavos)}
                </span>
                <Selo s={f.situacao} />
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Faturas das empresas"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={linhas}
              chave={(f) => f.convenioId}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberta?.convenioId ?? null}
              propsDaLinha={(f) => ({ "data-testid": `fatura-${f.convenioId}` })}
            />
          </div>
        )}
      </EstadoDaLista>
      {aberta && <GavetaDaFatura fatura={aberta} aoFechar={() => setAberta(null)} aoMudar={() => void carregar(mes)} />}
    </div>
  );
}

function Fechar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Fechar
    </Botao>
  );
}

function GavetaDaFatura({ fatura, aoFechar, aoMudar }: { fatura: FaturaNaLista; aoFechar: () => void; aoMudar: () => void }) {
  const [e, setE] = useState<ExtratoDaFatura | null>(null);
  const [erro, setErro] = useState("");
  const [erroAcao, setErroAcao] = useState("");
  const [aviso, setAviso] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [forma, setForma] = useState<FormaDaQuitacaoDaFatura>("pix");
  const [valor, setValor] = useState("");
  const [recebidoEm, setRecebidoEm] = useState(hoje());
  const [observacao, setObservacao] = useState("");
  const [chave, setChave] = useState(() => novaChave("fatura-quitar"));
  const [estornando, setEstornando] = useState<number | null>(null);
  const [motivo, setMotivo] = useState("");
  const [pagina, setPagina] = useState(1);
  const idDoForm = useId();

  const ler = useCallback(async () => {
    setErro("");
    const r = await chamar<ExtratoDaFatura>(`/api/financeiro/faturas/extrato?convenio=${fatura.convenioId}&mes=${fatura.mes}&pagina=${pagina}`);
    if (r.ok && r.dados) {
      setE(r.dados);
      setValor(r.dados.emAbertoCentavos > 0 ? reais(r.dados.emAbertoCentavos).replace("R$ ", "") : "");
    } else setErro(r.mensagem);
  }, [fatura.convenioId, fatura.mes, pagina]);
  useEffect(() => {
    void ler();
  }, [ler]);

  async function enviar(url: string, corpo: unknown, texto: string) {
    setErroAcao("");
    setAviso("");
    setOcupado(true);
    const r = await chamar<ExtratoDaFatura>(url, "POST", corpo);
    setOcupado(false);
    if (!r.ok || !r.dados) {
      setErroAcao(r.mensagem);
      return false;
    }
    setE(r.dados);
    setValor(r.dados.emAbertoCentavos > 0 ? reais(r.dados.emAbertoCentavos).replace("R$ ", "") : "");
    setAviso(texto);
    aoMudar();
    return true;
  }

  async function quitar(ev: FormEvent) {
    ev.preventDefault();
    if (!e?.faturaId) return;
    const v = centavosDoTexto(valor);
    if (!v) return setErroAcao("Digite o valor recebido em reais, como 1.250,00.");
    const r = await enviar("/api/financeiro/faturas/quitar", { faturaId: e.faturaId, forma, valorCentavos: v, recebidoEm, observacao: observacao.trim() || null, chave }, `Pagamento de ${reais(v)} registrado.`);
    if (r) {
      setChave(novaChave("fatura-quitar"));
      setObservacao("");
    }
  }

  const podeFechar = !!e && e.podeGerenciar && e.situacao === "para_fechar";
  const podeQuitar = !!e && e.podeGerenciar && (e.situacao === "a_receber" || e.situacao === "paga_em_parte");

  return (
    <JanelaModal
      titulo={`Fatura de ${fatura.empresa}, ${nomeDoMes(fatura.mes)}`}
      className="lp-gaveta"
      sujo={false}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-fatura"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Fatura de {nomeDoMes(fatura.mes)}</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{fatura.empresa}</span>
            <span className="cad-gaveta__sub">
              <Selo s={e?.situacao ?? fatura.situacao} />
            </span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erroAcao && <Aviso tipo="perigo">{erroAcao}</Aviso>}
          </div>
          <Fechar />
          {podeFechar && (
            <Botao
              disabled={ocupado}
              onClick={() => void enviar("/api/financeiro/faturas/fechar", { convenioId: fatura.convenioId, mes: fatura.mes }, `Fatura de ${nomeDoMes(fatura.mes)} fechada.`)}
              data-testid="fechar-fatura"
            >
              {ocupado ? "Fechando..." : "Fechar o mês"}
            </Botao>
          )}
          {podeQuitar && (
            <Botao type="submit" form={idDoForm} disabled={ocupado} data-testid="registrar-pagamento">
              {ocupado ? "Registrando..." : "Registrar o pagamento"}
            </Botao>
          )}
        </>
      }
    >
      <div className="pn-detalhe">
        {aviso && (
          <Aviso tipo="sucesso">
            <span role="status">{aviso}</span>
          </Aviso>
        )}
        {!e && !erro && <p className="hor-vazio">Carregando a fatura…</p>}
        {erro && (
          <div className="lp-estado">
            <Aviso tipo="perigo">{erro}</Aviso>
            <Botao variante="secundario" onClick={() => void ler()}>
              Tentar de novo
            </Botao>
          </div>
        )}
        {e && (
          <>
            <div className="pn-linhas" data-testid="numeros-da-fatura">
              <div className="pn-detalhe__linha">
                <span>Consumo do mês ({e.pedidos} pedidos)</span>
                <strong data-testid="consumo-da-fatura">{reais(e.consumoCentavos)}</strong>
              </div>
              {e.totalCentavos !== null && (
                <div className="pn-detalhe__linha">
                  <span>Fechada{e.fechadaEm ? ` em ${formatarDataHora(e.fechadaEm)}${e.fechadaPor ? `, ${e.fechadaPor}` : ""}` : ""}</span>
                  <span>{reais(e.totalCentavos)}</span>
                </div>
              )}
              <div className="pn-detalhe__linha">
                <span>Recebido</span>
                <span>{reais(e.quitadoCentavos)}</span>
              </div>
              <div className="pn-detalhe__linha pn-detalhe__linha--forte">
                <span>Falta receber</span>
                <strong data-testid="falta-da-fatura">{reais(e.emAbertoCentavos)}</strong>
              </div>
            </div>
            {e.situacao === "aberta" && <p>O mês ainda não terminou: a fatura fecha depois do último dia. O consumo vai entrando sozinho.</p>}
            {podeQuitar && (
              <form id={idDoForm} className="hor-form cv-form" onSubmit={(ev) => void quitar(ev)} data-testid="quitar-fatura" noValidate>
                <AjudaRecolhida>
                  <div className="cv-dupla">
                    <Selecao
                      rotulo="Como a empresa pagou"
                      explicacao="A forma do pagamento que caiu na conta da loja."
                      exemplo="Pix ou transferência."
                      opcoes={FORMAS_DA_QUITACAO_DA_FATURA.map((x) => ({ valor: x, texto: NOME_DA_FORMA_DA_QUITACAO[x] }))}
                      value={forma}
                      onChange={(ev) => setForma(ev.target.value as FormaDaQuitacaoDaFatura)}
                    />
                    <Campo rotulo="Valor recebido (R$)" explicacao="Inteiro ou parte; nunca mais do que falta." exemplo="1.250,00" inputMode="decimal" value={valor} onChange={(ev) => setValor(ev.target.value)} data-testid="valor-quitacao" />
                  </div>
                  <div className="cv-dupla">
                    <Campo rotulo="Recebido em" explicacao="O dia em que o dinheiro entrou." exemplo="05/01/2027" type="date" max={hoje()} value={recebidoEm} onChange={(ev) => setRecebidoEm(ev.target.value)} />
                    <Campo rotulo="Observação (opcional)" explicacao="O número do comprovante ou do boleto." exemplo="TED 123456" maxLength={200} value={observacao} onChange={(ev) => setObservacao(ev.target.value)} />
                  </div>
                </AjudaRecolhida>
              </form>
            )}
            {e.porPessoa.length > 0 && (
              <section className="pn-detalhe__parte" aria-labelledby="fat-pessoas">
                <h3 id="fat-pessoas">Por pessoa</h3>
                <div className="pn-linhas" data-testid="por-pessoa">
                  {e.porPessoa.map((p) => (
                    <div key={p.pessoaId} className="pn-detalhe__linha">
                      <span>
                        {p.nome} ({p.pedidos} {p.pedidos === 1 ? "pedido" : "pedidos"})
                      </span>
                      <span>{reais(p.totalCentavos)}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
            <section className="pn-detalhe__parte" aria-labelledby="fat-pedidos">
              <h3 id="fat-pedidos">Por pedido</h3>
              {e.paginas > 1 && (
                <div className="cv-acoes" data-testid="paginas-da-fatura">
                  <span>
                    Página {e.pagina} de {e.paginas} ({e.totalDeLinhas} movimentos; os totais acima somam todos)
                  </span>
                  <Botao variante="secundario" disabled={e.pagina <= 1} onClick={() => setPagina(e.pagina - 1)}>
                    Anterior
                  </Botao>
                  <Botao variante="secundario" disabled={e.pagina >= e.paginas} onClick={() => setPagina(e.pagina + 1)}>
                    Próxima
                  </Botao>
                </div>
              )}
              {e.linhas.length === 0 ? (
                <p>Nada na fatura neste mês.</p>
              ) : (
                <ul className="pn-lista" data-testid="pedidos-da-fatura">
                  {e.linhas.map((l, i) => (
                    <li key={`${l.tipo}-${l.pedidoId}-${i}`} className="pn-lista__item">
                      <span className="pn-lista__cabeca">
                        <span>
                          {formatarDataHora(l.em)}: pedido {l.pedidoId}, {l.pessoa} {l.tipo === "estorno" && <SeloDeSituacao situacao="inativo">Estornado</SeloDeSituacao>}
                        </span>
                        <span className="pn-lista__valor">{reais(l.valorCentavos)}</span>
                      </span>
                      <span className="pn-lista__texto">
                        {l.itens.join(", ")}
                        {l.descontoCentavos > 0 ? `; desconto do convênio ${reais(l.descontoCentavos)}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            {e.quitacoes.length > 0 && (
              <section className="pn-detalhe__parte" aria-labelledby="fat-quitacoes">
                <h3 id="fat-quitacoes">Pagamentos da empresa</h3>
                <ul className="pn-lista" data-testid="quitacoes-da-fatura">
                  {e.quitacoes.map((q) => (
                    <li key={q.id} className="pn-lista__item">
                      <span className="pn-lista__cabeca">
                        <span>
                          {NOME_DA_FORMA_DA_QUITACAO[q.forma]}, recebido em {dataCurta(q.recebidoEm)} {q.estorno && <SeloDeSituacao situacao="inativo">Estornado</SeloDeSituacao>}
                        </span>
                        <span className="pn-lista__valor">{reais(q.valorCentavos)}</span>
                      </span>
                      <span className="pn-lista__texto">
                        Lançado por {q.por} em {formatarDataHora(q.em)}
                        {q.observacao ? `; ${q.observacao}` : ""}
                        {q.estorno ? `. Estornado por ${q.estorno.por} (${q.estorno.motivo})` : ""}
                      </span>
                      {!q.estorno && e.podeGerenciar && (
                        <span className="cv-acoes">
                          {estornando === q.id ? (
                            <>
                              <Campo rotulo="Motivo do estorno" explicacao="Por que este pagamento foi lançado errado." exemplo="Lançado em dobro." maxLength={200} value={motivo} onChange={(ev) => setMotivo(ev.target.value)} data-testid="motivo-estorno" />
                              <Botao
                                variante="secundario"
                                disabled={ocupado}
                                onClick={() =>
                                  void enviar("/api/financeiro/faturas/estornar", { quitacaoId: q.id, motivo }, "Pagamento estornado: o valor voltou a faltar.").then((ok) => {
                                    if (ok) {
                                      setEstornando(null);
                                      setMotivo("");
                                    }
                                  })
                                }
                                data-testid="confirmar-estorno"
                              >
                                Confirmar o estorno
                              </Botao>
                            </>
                          ) : (
                            <Botao variante="secundario" aria-label={`Estornar o pagamento de ${reais(q.valorCentavos)}`} onClick={() => (setEstornando(q.id), setMotivo(""))}>
                              Estornar
                            </Botao>
                          )}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </JanelaModal>
  );
}
