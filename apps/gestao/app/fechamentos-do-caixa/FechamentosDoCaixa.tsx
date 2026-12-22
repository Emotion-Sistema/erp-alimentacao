"use client";

/**
 * Fechamentos do caixa (E18 parte 1; RC-13 §5; decisão 0039) na LISTA PADRÃO com a gaveta (decisão 0042, parte 7;
 * imagem aprovada `fechamentos-v1` em cerebro/frentes/layout-gestao/).
 * - Abas "Para conferir (N)" (a inicial) e "Todos". Colunas: terminal, operador, data, esperado, contado, diferença
 *   (selo com a palavra) e situação. Tudo vem pronto do servidor (GET /api/caixa/fechamentos, `caixa.fechamentos_ver`):
 *   a tela não faz conta de dinheiro.
 * - A linha abre a gaveta com o relatório (GET /api/caixa/fechamentos/relatorio, a leitura fica na auditoria) e, para
 *   quem pode conferir (`caixa.conferir`, nunca quem fechou: o servidor diz em `podeConferir` e recusa de novo), a
 *   justificativa e "Conferir o fechamento" (POST /api/caixa/fechamentos/conferir).
 * - Embaixo, "Caixas abertos agora" com a contagem surpresa (E18 parte 4) e o resumo do dia.
 * - Sangria cega (decisão 0069): enquanto algum envelope do caixa espera a recontagem no Cofre, o servidor não manda
 *   esperado, contado nem diferença (vêm `null`); a tela escreve "Depois da recontagem" e não oferece "Conferir".
 * O caixa não vê esta tela (a casca e a API conferem `caixa.fechamentos_ver`).
 */
import { useCallback, useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { MOTIVO_DO_CAIXA_CEGO, NOME_DA_FORMA, reais, type FechamentoNaLista, type RelatorioDoFechamento, type TotalPorForma } from "@erp/dominio/caixa";
import { JanelaModal, usarPedirFechar } from "../cadastros/JanelaModal";
import { chamar } from "../chamar";
import { AjudaRecolhida, AreaDeTexto } from "../Campo";
import {
  AbasDeVisoes,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartoesDaLista,
  EstadoDaLista,
  ordenarLinhas,
  TabelaPadrao,
  usarCelular,
  usarPreferenciaDaLista,
  type ColunaDaLista,
  type Ordem,
} from "../lista-padrao";
import { CaixasAbertos } from "./CaixasAbertos";
import { DEPOIS_DA_RECONTAGEM, diaDe, horaDe, quandoDe, reaisOu, Selo, seloDaDiferenca, seloDaRecontagem, seloDoFechamento, somarOu } from "./comum";
import { ResumoDoDia } from "./ResumoDoDia";

type Visao = "para_conferir" | "todos";
const ID_DA_LISTA = "lista-de-fechamentos";

/** Colunas e ordem ficam neste aparelho, por pessoa. A aba não: a tela sempre abre em "Para conferir". */
type Preferencias = { escondidas: string[]; ordem: Ordem };
const PADRAO: Preferencias = { escondidas: ["aberto"], ordem: null };
function validarPreferencias(v: unknown): Preferencias | null {
  if (!v || typeof v !== "object") return null;
  const x = v as Partial<Preferencias>;
  const escondidas = Array.isArray(x.escondidas) ? x.escondidas.filter((c): c is string => typeof c === "string").slice(0, 20) : PADRAO.escondidas;
  const o = x.ordem as Ordem;
  const ordem = o && typeof o.coluna === "string" && (o.sentido === "asc" || o.sentido === "desc") ? { coluna: o.coluna, sentido: o.sentido } : null;
  return { escondidas, ordem };
}

const semAcento = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const rotuloDaLinha = (f: FechamentoNaLista) => `Ver o fechamento do ${f.terminal}, ${f.operador}`;

export function FechamentosDoCaixa({ podeConferir = false, usuarioId }: { podeConferir?: boolean; usuarioId: number }) {
  const [visao, setVisao] = useState<Visao>("para_conferir");
  const [paraConferir, setParaConferir] = useState<FechamentoNaLista[] | null>(null);
  const [todos, setTodos] = useState<FechamentoNaLista[] | null>(null);
  const [erro, setErro] = useState("");
  const [busca, setBusca] = useState("");
  const [aberto, setAberto] = useState<FechamentoNaLista | null>(null);
  const [ok, setOk] = useState("");
  const [prefs, setPrefs] = usarPreferenciaDaLista<Preferencias>(`fechamentos.${usuarioId}`, PADRAO, validarPreferencias);
  const celular = usarCelular();

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    const [a, b] = await Promise.all([chamar<FechamentoNaLista[]>("/api/caixa/fechamentos?situacao=para_conferir"), chamar<FechamentoNaLista[]>("/api/caixa/fechamentos?situacao=todos")]);
    if (!vivo()) return;
    if (a.ok && a.dados && b.ok && b.dados) {
      setParaConferir(a.dados);
      setTodos(b.dados);
      setErro("");
    } else setErro(!a.ok ? a.mensagem : b.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);
  // `?sessao=N` (vindo do Faturamento, E21: "todo número abre a origem"): abre o relatório daquele fechamento, mesmo
  // fora dos 100 mais novos da lista. O servidor confere a permissão e a loja de novo.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("sessao");
    if (!id || !/^[0-9]{1,10}$/.test(id)) return;
    let vivo = true;
    void chamar<RelatorioDoFechamento>(`/api/caixa/fechamentos/relatorio?id=${id}`).then((x) => {
      if (vivo && x.ok && x.dados) setAberto(x.dados);
      else if (vivo && !x.ok) setErro(x.mensagem);
    });
    return () => {
      vivo = false;
    };
  }, []);

  const termo = semAcento(busca.trim());
  const filtrar = (l: FechamentoNaLista[]) => (termo ? l.filter((f) => semAcento(`${f.terminal} ${f.operador}`).includes(termo)) : l);
  const daVisao = (visao === "para_conferir" ? paraConferir : todos) ?? [];
  const linhas = filtrar(daVisao);
  const abrir = (f: FechamentoNaLista) => (setOk(""), setAberto(f));

  const numero = (v: number | null) => (v === null ? <span className="fc-suave">{DEPOIS_DA_RECONTAGEM}</span> : <span className="fc-numero">{reais(v)}</span>);
  const todasAsColunas: ColunaDaLista<FechamentoNaLista>[] = [
    {
      id: "terminal",
      titulo: "Terminal",
      fixa: true,
      celula: (f) => (
        <button type="button" className="fc-abrir" aria-label={rotuloDaLinha(f)} onClick={() => abrir(f)}>
          {f.terminal}
        </button>
      ),
      ordenar: (f) => f.terminal,
    },
    { id: "operador", titulo: "Operador", celula: (f) => f.operador, ordenar: (f) => f.operador },
    {
      id: "data",
      titulo: "Data",
      celula: (f) => (
        <span className="fc-data">
          {diaDe(f.fechadaEm)}
          <span className="fc-suave">{horaDe(f.fechadaEm)}</span>
        </span>
      ),
      ordenar: (f) => f.fechadaEm,
    },
    { id: "aberto", titulo: "Aberto em", escondidaPorPadrao: true, celula: (f) => <span className="fc-suave">{quandoDe(f.abertaEm)}</span>, ordenar: (f) => f.abertaEm },
    { id: "esperado", titulo: "Esperado", alinhar: "fim", celula: (f) => numero(f.esperadoCentavos), ordenar: (f) => f.esperadoCentavos },
    { id: "contado", titulo: "Contado", alinhar: "fim", celula: (f) => numero(f.contadoCentavos), ordenar: (f) => f.contadoCentavos },
    { id: "diferenca", titulo: "Diferença", fixa: true, celula: (f) => <Selo s={seloDaDiferenca(f.diferencaCentavos)} />, ordenar: (f) => f.diferencaCentavos },
    { id: "situacao", titulo: "Situação", celula: (f) => <Selo s={seloDoFechamento(f.situacao)} />, ordenar: (f) => ({ esperando_recontagem: 0, para_conferir: 1, conferido_pelo_gerente: 2, conferido: 3 })[f.situacao] },
  ];
  const escondidas = new Set(prefs.escondidas);
  const colunas = todasAsColunas.filter((c) => c.fixa || !escondidas.has(c.id));
  const ordenadas = ordenarLinhas(linhas, todasAsColunas, prefs.ordem);
  const carregando = paraConferir === null || todos === null;
  const vazio = carregando
    ? null
    : ordenadas.length > 0
      ? null
      : termo
        ? "Nenhum fechamento com esse terminal ou operador."
        : visao === "para_conferir"
          ? "Nenhum fechamento esperando você. Os que têm envelope para recontar ou passaram da tolerância aparecem aqui."
          : "Nenhum caixa foi fechado ainda.";

  return (
    <div className="lp-tela fc-tela">
      {ok && (
        <Aviso tipo="sucesso">
          <span role="status">{ok}</span>
        </Aviso>
      )}
      <AbasDeVisoes
        rotulo="Mostrar"
        controla={ID_DA_LISTA}
        atual={visao}
        aoEscolher={(v) => (setOk(""), setVisao(v as Visao))}
        visoes={[
          { id: "para_conferir", nome: "Para conferir", contagem: paraConferir ? filtrar(paraConferir).length : undefined },
          { id: "todos", nome: "Todos" },
        ]}
      />
      <BarraDaLista
        direita={
          !celular && (
            <BotaoColunas
              colunas={todasAsColunas.map((c) => ({ id: c.id, titulo: c.titulo, visivel: c.fixa || !escondidas.has(c.id), fixa: c.fixa }))}
              aoMudar={(id, visivel) => setPrefs({ ...prefs, escondidas: visivel ? prefs.escondidas.filter((x) => x !== id) : [...prefs.escondidas, id] })}
            />
          )
        }
      >
        <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar fechamento" exemplo="Buscar por terminal ou operador" />
      </BarraDaLista>
      <EstadoDaLista
        carregando={carregando}
        erro={erro}
        textoCarregando="Carregando os fechamentos…"
        aoTentarDeNovo={() => void carregar()}
        vazio={vazio}
        acao={
          termo && (
            <Botao variante="secundario" onClick={() => setBusca("")}>
              Limpar a busca
            </Botao>
          )
        }
      >
        {celular ? (
          <CartoesDaLista
            rotulo="Fechamentos"
            id={ID_DA_LISTA}
            linhas={ordenadas}
            chave={(f) => f.sessaoId}
            propsDaLinha={(f) => ({ "data-testid": `fechamento-${f.sessaoId}` })}
            cartao={(f) => (
              <button type="button" className="fc-cartao" aria-label={rotuloDaLinha(f)} onClick={() => abrir(f)}>
                <span className="fc-cartao__cabeca">
                  <strong>{f.terminal}</strong>
                  <Selo s={seloDaDiferenca(f.diferencaCentavos)} />
                </span>
                <span className="fc-suave">
                  {f.operador}, {quandoDe(f.fechadaEm)}
                </span>
                <span className="fc-cartao__numeros">
                  {f.esperadoCentavos === null || f.contadoCentavos === null ? (
                    <span>Números {DEPOIS_DA_RECONTAGEM.toLocaleLowerCase("pt-BR")}</span>
                  ) : (
                    <>
                      <span>Esperado {reais(f.esperadoCentavos)}</span>
                      <span>Contado {reais(f.contadoCentavos)}</span>
                    </>
                  )}
                </span>
                <Selo s={seloDoFechamento(f.situacao)} />
              </button>
            )}
          />
        ) : (
          <div className="lp-lista" data-testid="fechamentos">
            <TabelaPadrao
              rotulo="Fechamentos"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={ordenadas}
              chave={(f) => f.sessaoId}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={abrir}
              linhaAberta={aberto?.sessaoId ?? null}
              propsDaLinha={(f) => ({ "data-testid": `fechamento-${f.sessaoId}` })}
            />
          </div>
        )}
      </EstadoDaLista>
      <CaixasAbertos podeContar={podeConferir} />
      <ResumoDoDia />
      {aberto && (
        <GavetaDoFechamento
          linha={aberto}
          aoFechar={() => setAberto(null)}
          aoConferir={() => {
            setAberto(null);
            setOk("Fechamento conferido. A justificativa ficou registrada.");
            void carregar();
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- gaveta do relatório

function Bloco({ titulo, apoio, testid, children }: { titulo: string; apoio?: string; testid?: string; children: ReactNode }) {
  return (
    <section className="fc-bloco" data-testid={testid}>
      <header className="fc-bloco__cabeca">
        <h3>{titulo}</h3>
        {apoio && <span className="fc-suave">{apoio}</span>}
      </header>
      {children}
    </section>
  );
}

/** Uma linha do relatório: o que é (e o apoio embaixo, suave) e o valor à direita. */
function Linha({ rotulo, apoio, valor, selo, testid }: { rotulo: ReactNode; apoio?: ReactNode; valor?: ReactNode; selo?: ReactNode; testid?: string }) {
  return (
    <li className="fc-linha" data-testid={testid}>
      <span className="fc-linha__texto">
        <span>{rotulo}</span>
        {apoio && <span className="fc-suave">{apoio}</span>}
        {selo}
      </span>
      {valor !== undefined && <span className="fc-numero">{valor}</span>}
    </li>
  );
}

function Totais({ linhas, total }: { linhas: TotalPorForma[]; total?: boolean }) {
  return (
    <>
      <ul className="fc-linhas">
        {linhas.map((l) => (
          <Linha key={`${l.forma}-${l.bandeira ?? ""}`} rotulo={`${NOME_DA_FORMA[l.forma]}${l.bandeira ? ` ${l.bandeira}` : ""} (${l.quantidade})`} valor={reaisOu(l.centavos)} />
        ))}
      </ul>
      {total && linhas.length > 1 && (
        <p className="fc-total">
          <span>Total recebido</span>
          <strong className="fc-numero" data-testid="total-recebido">
            {reaisOu(somarOu(linhas.map((l) => l.centavos)))}
          </strong>
        </p>
      )}
    </>
  );
}

function BotaoCancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

function GavetaDoFechamento({ linha, aoFechar, aoConferir }: { linha: FechamentoNaLista; aoFechar: () => void; aoConferir: () => void }) {
  const sessaoId = linha.sessaoId;
  const [r, setR] = useState<RelatorioDoFechamento | null>(null);
  const [erro, setErro] = useState("");
  const [sujo, setSujo] = useState(false);
  const [justificativa, setJustificativa] = useState("");
  const [gravando, setGravando] = useState(false);
  const idDoForm = useId();

  useEffect(() => {
    void chamar<RelatorioDoFechamento>(`/api/caixa/fechamentos/relatorio?id=${sessaoId}`).then((x) => (x.ok && x.dados ? setR(x.dados) : setErro(x.mensagem)));
  }, [sessaoId]);

  async function conferir(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setGravando(true);
    const x = await chamar<RelatorioDoFechamento>("/api/caixa/fechamentos/conferir", "POST", { sessaoId, justificativa });
    setGravando(false);
    if (!x.ok) return setErro(x.mensagem);
    aoConferir();
  }

  const situacao = seloDoFechamento(r?.situacao ?? linha.situacao);
  const recontagemDe = (numero: string | null) => (numero ? (r?.envelopes.find((e) => e.numero === numero) ?? null) : null);
  const envelopesDoFechamento = r?.envelopes.filter((e) => e.origem === "fechamento") ?? [];
  const autorizou = (quem: string) => `Autorizou: ${quem}`;

  return (
    <JanelaModal
      titulo={`Fechamento do caixa: ${linha.terminal}, ${linha.operador}`}
      className="lp-gaveta fc-gaveta"
      tituloVisivel={
        <>
          <span className="fc-gaveta__olho">Relatório do fechamento</span>
          <span className="fc-gaveta__heroi">
            <span className="fc-gaveta__titulo">{linha.terminal}</span>
            <Selo s={situacao} />
          </span>
          <span className="fc-suave">
            {linha.operador}, fechado em {quandoDe(linha.fechadaEm)}
          </span>
        </>
      }
      rodape={
        r?.podeConferir ? (
          <>
            <div className="lp-gaveta-erro" aria-live="polite">
              {erro && <Aviso tipo="perigo">{erro}</Aviso>}
            </div>
            <BotaoCancelar />
            <Botao type="submit" form={idDoForm} variante="primario" disabled={gravando} data-testid="conferir">
              <Icone nome="ok" />
              {gravando ? "Conferindo..." : "Conferir o fechamento"}
            </Botao>
          </>
        ) : undefined
      }
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-fechamento"
    >
      {!r && !erro && <p className="hor-vazio">Carregando o relatório…</p>}
      {!r && erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {r && (
        <div className="fc-relatorio" data-testid="relatorio">
          <Bloco titulo="Dinheiro na gaveta">
            <ul className="fc-linhas">
              <Linha rotulo="Fundo de troco" apoio={`Aberto em ${quandoDe(r.abertaEm)}`} valor={reaisOu(r.fundoCentavos)} />
              <Linha rotulo="Ficou de troco" apoio="Para o próximo caixa" valor={reaisOu(r.deixadoCentavos)} />
            </ul>
            {r.anteriorCentavos !== null && r.anteriorCentavos !== r.fundoCentavos && (
              <p className="fc-nota">
                O fechamento anterior deixou {reais(r.anteriorCentavos)}. Motivo da diferença na abertura: {r.justificativaDaAbertura}
              </p>
            )}
            {r.esperadoCentavos === null || r.contadoCentavos === null ? (
              <p className="fc-nota" data-testid="gaveta-cega">
                Esperado, contado, diferença e o dinheiro em espécie (fundo, troco, recebido em dinheiro, suprimentos, sangrias e
                estornos) aparecem depois que os envelopes deste caixa forem recontados no Cofre. Até lá só os sócios veem esses números
                (com eles daria para saber o valor dos envelopes), e o fechamento não é conferido.
              </p>
            ) : (
              <div className="fc-apuracao">
                <span className="fc-apuracao__item">
                  <span className="fc-suave">Esperado</span>
                  <strong data-testid="esperado">{reais(r.esperadoCentavos)}</strong>
                </span>
                <span className="fc-apuracao__item">
                  <span className="fc-suave">Contado</span>
                  <strong data-testid="contado">{reais(r.contadoCentavos)}</strong>
                </span>
                <Selo s={seloDaDiferenca(r.diferencaCentavos)} testid="diferenca" />
              </div>
            )}
            <p className="fc-nota">
              O esperado é a conta do sistema no fechamento: fundo, mais suprimentos e o recebido em dinheiro, menos sangrias e estornos em dinheiro,
              mais contas de funcionário quitadas em dinheiro. Tolerância da loja: {reais(r.toleranciaCentavos)}.
            </p>
          </Bloco>

          <Bloco titulo="Recebido por forma" apoio="Antes dos estornos">
            {r.recebido.length === 0 ? <p className="fc-suave">Nada recebido neste caixa.</p> : <Totais linhas={r.recebido} total />}
          </Bloco>

          {r.quitacoes.length > 0 && (
            <Bloco titulo="Contas de funcionário quitadas">
              <Totais linhas={r.quitacoes} />
            </Bloco>
          )}

          {r.movimentos.length > 0 && (
            <Bloco titulo="Sangrias e suprimentos" testid="sangrias">
              <ul className="fc-linhas">
                {r.movimentos.map((m, i) => {
                  // Recontagem cega: enquanto o envelope espera no cofre, o servidor não manda o número nem o valor.
                  if (m.paraRecontar || m.valorCentavos === null)
                    return (
                      <Linha
                        key={i}
                        rotulo="Sangria (envelope no cofre, para recontar)"
                        apoio={`${horaDe(m.em)}. ${m.motivo}. ${autorizou(m.autorizadoPor)}`}
                        selo={<Selo s={seloDaRecontagem(null)} />}
                        testid="sangria-para-recontar"
                      />
                    );
                  const env = recontagemDe(m.envelope);
                  return (
                    <Linha
                      key={i}
                      rotulo={m.tipo === "sangria" ? (m.envelope ? `Sangria, envelope ${m.envelope}` : "Sangria") : "Suprimento"}
                      apoio={`${horaDe(m.em)}. ${m.motivo}. ${autorizou(m.autorizadoPor)}`}
                      valor={`${m.tipo === "sangria" ? "− " : "+ "}${reais(m.valorCentavos)}`}
                      selo={m.envelope && <Selo s={seloDaRecontagem(env?.recontagem ?? null)} testid={`recontagem-${m.envelope}`} />}
                      testid={m.envelope ? `sangria-${m.envelope}` : undefined}
                    />
                  );
                })}
              </ul>
            </Bloco>
          )}

          <Bloco titulo="Envelope do fechamento" testid="envelope-do-fechamento">
            {envelopesDoFechamento.length === 0 ? (
              <p className="fc-suave">Sem envelope: todo o dinheiro contado ficou de troco.</p>
            ) : (
              <ul className="fc-linhas">
                {envelopesDoFechamento.map((e) => (
                  <Linha
                    key={e.numero}
                    rotulo={`Envelope ${e.numero}`}
                    apoio={
                      e.recontagem
                        ? `Recontado por ${e.recontagem.por} em ${quandoDe(e.recontagem.em)}${e.recontagem.observacao ? `. ${e.recontagem.observacao}` : ""}`
                        : "Espera a recontagem no Cofre."
                    }
                    selo={<Selo s={seloDaRecontagem(e.recontagem)} testid={`recontagem-${e.numero}`} />}
                  />
                ))}
              </ul>
            )}
          </Bloco>

          {(r.estornos.length > 0 || r.descontos.length > 0) && (
            <Bloco titulo="Estornos e descontos">
              <ul className="fc-linhas">
                {r.estornos.map((x, i) => (
                  <Linha
                    key={`e${i}`}
                    rotulo={`Estorno ${NOME_DA_FORMA[x.forma]}, comanda ${x.pedidoId}`}
                    apoio={`${horaDe(x.em)}. ${x.motivo}. ${autorizou(x.autorizadoPor)}`}
                    valor={reaisOu(x.centavos)}
                  />
                ))}
                {r.descontos.map((x, i) => (
                  <Linha key={`d${i}`} rotulo={`Desconto, comanda ${x.pedidoId}`} apoio={`${horaDe(x.em)}. ${x.motivo}. ${autorizou(x.autorizadoPor)}`} />
                ))}
              </ul>
            </Bloco>
          )}

          {r.surpresas.length > 0 && (
            <Bloco titulo="Contagens surpresa">
              <ul className="fc-linhas">
                {r.surpresas.map((x, i) => (
                  <Linha
                    key={i}
                    rotulo={`${quandoDe(x.em)}, por ${x.por}`}
                    apoio={x.contadoCentavos === null || x.esperadoCentavos === null ? `Números: ${DEPOIS_DA_RECONTAGEM.toLocaleLowerCase("pt-BR")}` : `Contou ${reais(x.contadoCentavos)}, esperado ${reais(x.esperadoCentavos)}`}
                    selo={<Selo s={seloDaDiferenca(x.diferencaCentavos)} />}
                  />
                ))}
              </ul>
            </Bloco>
          )}

          {r.estornosDeQuitacao.length > 0 && (
            <Bloco titulo="Quitações de funcionário estornadas">
              <ul className="fc-linhas">
                {r.estornosDeQuitacao.map((x, i) => (
                  <Linha key={i} rotulo={`${x.funcionario}, ${x.forma}`} apoio={`${horaDe(x.em)}. ${x.motivo}. ${autorizou(x.autorizadoPor)}`} valor={reaisOu(x.centavos)} />
                ))}
              </ul>
            </Bloco>
          )}

          {r.pendencia && (
            <Bloco titulo="Contas deixadas pendentes" testid="pendencia">
              <p>
                Comanda {r.pendencia.pedidos.join(", ")}. {r.pendencia.motivo}
              </p>
            </Bloco>
          )}

          {r.conferencia && (
            <Bloco titulo="Conferência" testid="conferencia">
              <p>
                {r.conferencia.automatica
                  ? "Conferido pelo sistema: a diferença ficou dentro da tolerância."
                  : `Conferido por ${r.conferencia.por} em ${quandoDe(r.conferencia.em)}. Justificativa: ${r.conferencia.justificativa}`}
              </p>
            </Bloco>
          )}

          {r.podeConferir && r.esperandoRecontagem && (
            <p className="fc-nota" data-testid="socio-antes-do-seguinte">
              {/* Decisão 0069, H12: só o sócio chega aqui com o caixa ainda cego (só o seguinte do terminal segura). */}
              {r.motivoDaEspera ? MOTIVO_DO_CAIXA_CEGO[r.motivoDaEspera] : null} Como sócio, você pode conferir já. A gerência e o
              financeiro veem a conferência depois que o caixa seguinte fechar e tiver os envelopes recontados.
            </p>
          )}
          {r.podeConferir ? (
            <AjudaRecolhida>
              <form id={idDoForm} className="hor-form fc-conferir" onSubmit={(e) => void conferir(e)}>
                <AreaDeTexto
                  rotulo="Justificativa"
                  explicacao="Diga o que explica a diferença e o que foi feito. Fica registrado com o seu nome."
                  exemplo="Troco dado a mais numa venda das 14h; o operador foi orientado."
                  value={justificativa}
                  onChange={(e) => setJustificativa(e.target.value)}
                  maxLength={500}
                  required
                  data-testid="justificativa"
                />
              </form>
            </AjudaRecolhida>
          ) : r.esperandoRecontagem || r.numerosEscondidos ? (
            <p className="fc-nota" data-testid="espera-recontagem">
              {/* O motivo certo vem do servidor (decisão 0069): este caixa, o anterior ou o seguinte do terminal. */}
              {r.motivoDaEspera ? MOTIVO_DO_CAIXA_CEGO[r.motivoDaEspera] : "Primeiro reconte no Cofre os envelopes deste caixa."} Quem fechou,
              fez ou autorizou a sangria, ou já viu o valor, não reconta. Depois o sistema confere sozinho, se a diferença ficar na
              tolerância, ou o fechamento espera a sua conferência.
            </p>
          ) : (
            r.situacao === "para_conferir" && (
              <p className="fc-nota" data-testid="espera-conferencia">
                Este fechamento espera a conferência de um sócio, do administrador ou do gerente (nunca de quem fechou).
              </p>
            )
          )}
          {erro && !r.podeConferir && <Aviso tipo="perigo">{erro}</Aviso>}
        </div>
      )}
    </JanelaModal>
  );
}
